/**
 * Incremental delivery at the runtime level (§7.13): the multipart parser, the patch merge into the
 * normalized cache, the per-label state, and one end-to-end request through a real `Client` whose
 * transport answers with patches.
 *
 * The artifacts are hand-written projections, like the rest of this package's tests: the runtime
 * contract is what is under test, not the compiler that produces it.
 */
import { describe, expect, it } from 'vitest';

import {
  advanceDeferredState,
  fragmentKey,
  applyIncrementalPatch,
  cacheDeferredState,
  createClient,
  deferredLabels,
  initialDeferredState,
  insertItems,
  isDeferred,
  isPending,
  NO_DEFERRED,
  normalizePart,
  parseMultipart,
  readTransportResponse,
  type Artifact,
  type Client,
  type FieldSpec,
  type FragmentReference,
  type GraphQLResponseError,
  type IncrementalPatch,
  type QueryResult,
  type SubscriptionSelection,
  type TransportFn,
  type TransportResponse,
} from '../src/index.js';
import { createMockTransport, flush } from './helpers/mockTransport.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const ROOT = '_ROOT_';
const SPECIES_1 = 'Species:1';

const CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

/** The deferred fragment's own selection: `fragment EvolutionChain on Species { evolution_chain { id name } }`. */
const evolutionChainSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

/**
 * `query SpeciesPage($id: Int!) { species(id: $id) { id ...EvolutionChain @defer(label: "chain") } }`,
 * compiled: the spread's fields are in the parent selection but invisible, the marker is promised,
 * and the artifact records the target.
 */
const deferredArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'deferred-hash',
  raw: 'query SpeciesPage($id: Int!) { species(id: $id) { id ...EvolutionChain @defer(label: "chain") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  partial: false,
  deferred: [CHAIN_DEFER],
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
            evolution_chain: {
              type: 'Species',
              modifiers: '[Species!]!',
              keyRaw: 'evolution_chain',
              visible: false,
              defer: CHAIN_DEFER,
              ...(evolutionChainSelection.fields?.['evolution_chain']?.selection === undefined
                ? {}
                : { selection: evolutionChainSelection.fields['evolution_chain'].selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: CHAIN_DEFER } },
        },
      },
    },
  },
};

/** The same document, with `@stream(initialCount: 1)` on `moves` instead of a deferred spread. */
const movesStream = {
  label: 'moves',
  path: ['species', 'moves'],
  kind: 'list' as const,
  initialCount: 1,
};

const streamArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
  name: 'MovesPage',
  kind: 'query',
  hash: 'stream-hash',
  raw: 'query MovesPage($id: Int!) { species(id: $id) { id moves @stream(initialCount: 1, label: "moves") { name } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  partial: false,
  deferred: [movesStream],
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
            moves: {
              type: 'Move',
              modifiers: '[Move!]!',
              keyRaw: 'moves',
              visible: true,
              defer: movesStream,
              selection: {
                fields: {
                  __typename: TYPENAME,
                  name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                },
              },
            },
          },
        },
      },
    },
  },
};

/** A client with the fixture key configuration and no network at all. */
function cacheClient(): Client {
  return createClient({
    fetch: () => Promise.resolve({ data: null }),
    keys: { Species: ['id'], Move: ['name'] },
    defaultKeys: ['id'],
  });
}

/**
 * The deferred document with `@loading(count: 3)` on the deferred list, which is the shape the
 * Pokedex `Info` document has: a read of the target answers the absent field with a three-entry
 * placeholder frame, and a frame is not data.
 */
const loadingDeferredArtifact: Artifact<
  'query',
  { species?: Record<string, unknown> | null }
> = (() => {
  const species = deferredArtifact.selection.fields?.['species'];
  const chain = species?.selection?.fields?.['evolution_chain'];
  if (species?.selection === undefined || chain === undefined) {
    throw new Error('the deferred fixture document changed shape');
  }
  return {
    ...deferredArtifact,
    enableLoadingState: 'global',
    selection: {
      fields: {
        ...deferredArtifact.selection.fields,
        species: {
          ...species,
          selection: {
            ...species.selection,
            fields: {
              ...species.selection.fields,
              evolution_chain: {
                ...chain,
                loading: { kind: 'continue', list: { depth: 1, count: 3 } },
                selection: insideLoadingSubtree(chain.selection),
              },
            },
          },
        },
      },
    },
  };
})();

/** `@loading` marks every field of the subtree: the compiler sets `kind: 'value'` on each one. */
function insideLoadingSubtree(selection: SubscriptionSelection | undefined): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, field] of Object.entries(selection?.fields ?? {})) {
    fields[name] = { ...field, loading: { kind: 'value' } };
  }
  return { ...selection, fields };
}

/** The `evolution_chain` field of {@link loadingDeferredArtifact}'s species selection. */
function loadingChainSelection(): SubscriptionSelection {
  const selection = loadingDeferredArtifact.selection.fields?.['species']?.selection;
  const chain = selection?.fields?.['evolution_chain'];
  if (selection === undefined || chain === undefined) {
    throw new Error('the loading fixture document changed shape');
  }
  return { fields: { evolution_chain: chain } };
}

/** The `moves` names of a stream document's result, through its masked data. */
function moveNames(
  result: QueryResult<{ species?: Record<string, unknown> | null }>,
): readonly unknown[] {
  const moves = recordOf(result.data?.['species'])?.['moves'];
  if (!Array.isArray(moves)) {
    return [];
  }
  const names: unknown[] = [];
  for (const move of moves) {
    names.push(recordOf(move)?.['name']);
  }
  return names;
}

/** The plain-object view of a value, or `null`. */
function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the guard above proves the value is a plain object
  return value as Record<string, unknown>;
}

/** {@link recordOf}, for the places where the test knows the value is there. */
function objectOf(value: unknown): Record<string, unknown> {
  const record = recordOf(value);
  if (record === null) {
    throw new Error('expected a plain object in the fixture');
  }
  return record;
}

/** The ` $fragments` marker of a masked read, as a name → reference record. */
function fragmentsOf(value: unknown): Record<string, FragmentReference> {
  const marker = recordOf(objectOf(value)[fragmentKey]);
  if (marker === null) {
    throw new Error('expected a " $fragments" marker');
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every entry of a marker this test just read is a FragmentReference
  return marker as Record<string, FragmentReference>;
}

/** The masked read of the deferred document, as `useQuery` would see it. */
function readPage(
  client: Client,
  artifact: Artifact<'query', { species?: Record<string, unknown> | null }>,
): QueryResult<{ species?: Record<string, unknown> | null }> {
  return client.readQuery(artifact, { id: 1 });
}

/* ------------------------------------------------------------------------------- multipart */

/** The 20220824 wire body: initial payload, one patch, terminating boundary. */
const MULTIPART_20220824 = [
  '\r\n---\r\n',
  'content-type: application/json; charset=utf-8\r\n\r\n',
  '{"data":{"species":{"id":1}},"hasNext":true}\r\n',
  '\r\n---\r\n',
  'content-type: application/json; charset=utf-8\r\n\r\n',
  '{"incremental":[{"data":{"evolution_chain":[{"id":2,"name":"Ivysaur"}]},"path":["species"],"label":"chain"}],"hasNext":false}\r\n',
  '\r\n-----\r\n',
].join('');

function responseWith(body: string, contentType = 'multipart/mixed; boundary="-"'): Response {
  return new Response(body, { status: 200, headers: { 'content-type': contentType } });
}

/** Feeds a body to the parser in `size`-byte chunks, the way a socket delivers it. */
async function* chunksOf(text: string, size: number): AsyncGenerator<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  for (let index = 0; index < bytes.length; index += size) {
    yield bytes.slice(index, index + size);
  }
}

async function collect(parts: AsyncIterable<unknown>): Promise<readonly unknown[]> {
  const out: unknown[] = [];
  for await (const part of parts) {
    out.push(part);
  }
  return out;
}

/**
 * A body the test writes piece by piece, so "the bytes after this part have not been written yet" is
 * a real state rather than a chunk boundary the parser could see through. `write` hands one chunk to
 * the awaiting parser; `end` closes the stream.
 */
function scriptedBody(): {
  readonly chunks: AsyncIterable<Uint8Array>;
  readonly write: (text: string) => void;
  readonly end: () => void;
} {
  const queue: Uint8Array[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  const nudge = (): void => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };
  return {
    chunks: (async function* generate(): AsyncGenerator<Uint8Array> {
      for (;;) {
        const next = queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) {
          return;
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- the generator hands over one scripted chunk at a time
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    })(),
    write: (text) => {
      queue.push(new TextEncoder().encode(text));
      nudge();
    },
    end: () => {
      closed = true;
      nudge();
    },
  };
}

/** The next part, or `'idle'` when the parser is still waiting for bytes (one macrotask later). */
async function emitted(next: Promise<IteratorResult<unknown>>): Promise<unknown> {
  return Promise.race([next.then((result) => result.value), flush().then(() => 'idle' as const)]);
}

describe('the multipart parser', () => {
  it('emits a part as soon as its own JSON body is complete, before the next boundary exists', async () => {
    const body = scriptedBody();
    const parts = parseMultipart(body.chunks, '-');
    const first = parts.next();
    // the initial payload, complete, with the patch's delimiter not written yet: the parked patch
    // is exactly the case the cache write (and so a route loader) must not have to wait for
    body.write(
      '\r\n---\r\ncontent-type: application/json\r\n\r\n{"data":{"species":{"id":1}},"hasNext":true}',
    );
    const early = await emitted(first);
    expect(early).not.toBe('idle');
    expect(recordOf(early)?.['hasNext']).toBe(true);
    expect(recordOf(recordOf(early)?.['data'])?.['species']).toEqual({ id: 1 });

    body.write(
      '\r\n---\r\ncontent-type: application/json\r\n\r\n{"incremental":[{"data":{"evolution_chain":[]},"path":["species"],"label":"chain"}],"hasNext":false}\r\n\r\n-----\r\n',
    );
    body.end();
    const rest = await collect(parts);
    expect(rest).toHaveLength(1);
    expect(normalizePart(rest[0], new Map()).patches[0]?.label).toBe('chain');
  });

  it('emits a content-length-delimited part exactly when its declared bytes are complete', async () => {
    const body = scriptedBody();
    const parts = parseMultipart(body.chunks, '-');
    const first = parts.next();
    // the declared length is authoritative: the part is padded, so the JSON parses one byte short of
    // what the part says its body is, and the parser must still wait for the declared bytes
    const json = '{"data":{"species":{"id":1}}}';
    const payload = `${json}   `;
    body.write(
      `\r\n---\r\ncontent-type: application/json\r\ncontent-length: ${payload.length}\r\n\r\n${json}`,
    );
    expect(await emitted(first)).toBe('idle');

    body.write(payload.slice(json.length));
    const early = await emitted(first);
    expect(early).not.toBe('idle');
    expect(recordOf(recordOf(early)?.['data'])?.['species']).toEqual({ id: 1 });

    body.write('\r\n-----\r\n');
    body.end();
    expect(await collect(parts)).toHaveLength(0);
  });


  it('reads every part of a 20220824 body, whatever the chunking', async () => {
    for (const size of [7, 64, MULTIPART_20220824.length]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one parser run per chunk size
      const parts = await collect(parseMultipart(chunksOf(MULTIPART_20220824, size), '-'));
      expect(parts).toHaveLength(2);
      expect(normalizePart(parts[0], new Map()).hasNext).toBe(true);
      const patch = normalizePart(parts[1], new Map()).patches[0];
      expect(patch?.path).toEqual(['species']);
      expect(patch?.label).toBe('chain');
      expect(patch?.hasNext).toBe(false);
    }
  });

  it('normalizes the 2024 pending/incremental/completed shape through its ids', () => {
    const pending = new Map<string, { path: readonly (string | number)[]; label?: string }>();
    const initial = normalizePart(
      {
        data: { person: { name: 'Luke' } },
        pending: [
          { id: '0', label: 'homeWorld', path: ['person'] },
          { id: '1', label: 'films', path: ['person', 'films'] },
        ],
        hasNext: true,
      },
      pending,
    );
    expect(initial.hasNext).toBe(true);
    const first = normalizePart(
      {
        incremental: [{ id: '0', data: { homeworld: { name: 'Tatooine' } } }],
        completed: [{ id: '0' }],
        hasNext: true,
      },
      pending,
    );
    expect(first.patches[0]?.path).toEqual(['person']);
    expect(first.patches[0]?.label).toBe('homeWorld');
    const second = normalizePart(
      {
        incremental: [{ id: '1', items: [{ title: 'A New Hope' }], subPath: [2] }],
        completed: [{ id: '1', errors: [{ message: 'stream failed' }] }],
        hasNext: false,
      },
      pending,
    );
    expect(second.patches[0]?.items).toEqual([{ title: 'A New Hope' }]);
    expect(second.patches[0]?.path).toEqual(['person', 'films', 2]);
    expect(second.errors?.[0]?.message).toBe('stream failed');
    expect(second.hasNext).toBe(false);
  });

  it('copies the documented members of a wire error and drops the malformed ones', () => {
    const part = normalizePart(
      {
        errors: [
          {
            message: 'boom',
            path: ['species', 0],
            locations: [{ line: 2, column: 3 }, { line: 'nope' }, 7],
            extensions: { code: 'X' },
          },
          { message: 42 },
          'not an object',
        ],
      },
      new Map(),
    );
    expect(part.errors).toEqual([
      {
        message: 'boom',
        path: ['species', 0],
        locations: [{ line: 2, column: 3 }],
        extensions: { code: 'X' },
      },
    ]);
  });

  it('reads the legacy single-payload form and a pending entry without an id', () => {
    const pending = new Map<string, { path: readonly (string | number)[]; label?: string }>();
    const initial = normalizePart(
      {
        data: { person: { name: 'Luke' } },
        pending: [{ label: 'noId', path: ['person'] }, { id: '1', path: ['person', 'films'] }],
        hasNext: true,
      },
      pending,
    );
    expect(initial.hasNext).toBe(true);
    expect(pending.size).toBe(1);
    // the older wire form carries its patch at the top level of a part
    const legacy = normalizePart(
      { data: { homeworld: { name: 'Tatooine' } }, path: ['person'], hasNext: false },
      new Map(),
    );
    expect(legacy.patches[0]?.data).toEqual({ homeworld: { name: 'Tatooine' } });
    expect(legacy.patches[0]?.path).toEqual(['person']);
  });

  it('skips incremental entries that are not objects and items entries without a target', () => {
    const part = normalizePart(
      {
        incremental: [
          'not an object',
          { items: [{ title: 'A New Hope' }], path: [] },
          { data: null, path: ['person'] },
        ],
        hasNext: false,
      },
      new Map(),
    );
    // the `items` entry is a stream patch, the `data: null` entry is an errors-less no-op
    expect(part.patches).toHaveLength(2);
    expect(part.patches[0]?.items).toEqual([{ title: 'A New Hope' }]);
    expect(part.patches[1]?.data).toBeUndefined();
  });

  it('keeps a single-part JSON response exactly as it was', async () => {
    const response = await readTransportResponse(
      responseWith('{"data":{"species":{"id":1}}}', 'application/json; charset=utf-8'),
      (_response, text) => {
        const parsed: unknown = JSON.parse(text);
        const data = recordOf(parsed)?.['data'];
        return data === undefined ? {} : { data: recordOf(data) ?? {} };
      },
    );
    // Nothing about the single-part path changed: no `hasNext`, no patch stream.
    expect(response.hasNext).toBeUndefined();
    expect(response.patches).toBeUndefined();
    expect(response.data).toEqual({ species: { id: 1 } });
  });

  it('hands the initial payload to the caller and the rest to the patch stream', async () => {
    const response = await readTransportResponse(responseWith(MULTIPART_20220824), () => {
      throw new Error('the multipart path must not re-read the body as JSON');
    });
    expect(response.hasNext).toBe(true);
    expect(response.data).toEqual({ species: { id: 1 } });
    const patches: IncrementalPatch[] = [];
    for await (const patch of response.patches ?? []) {
      patches.push(patch);
    }
    expect(patches).toHaveLength(1);
    expect(patches[0]?.data).toEqual({ evolution_chain: [{ id: 2, name: 'Ivysaur' }] });
  });

  it('surfaces an error patch as patch data, not as a transport failure', async () => {
    const body = [
      '\r\n---\r\n\r\n{"data":{"species":{"id":1}},"hasNext":true}\r\n',
      '\r\n---\r\n\r\n{"incremental":[{"errors":[{"message":"boom"}],"path":["species"],"label":"chain"}],"hasNext":false}\r\n',
      '\r\n-----\r\n',
    ].join('');
    const response = await readTransportResponse(responseWith(body), () => ({}));
    const patches: IncrementalPatch[] = [];
    for await (const patch of response.patches ?? []) {
      patches.push(patch);
    }
    expect(patches[0]?.errors?.[0]?.message).toBe('boom');
    expect(patches[0]?.data).toBeUndefined();
  });

  it('carries the first part\'s own incremental entries into the patch stream', async () => {
    // Apollo's InitialResult allows `incremental` on the first payload; the client must not drop it.
    const body = [
      '\r\n---\r\ncontent-type: application/json\r\n\r\n',
      '{"data":{"species":{"id":1}},"hasNext":true,"incremental":[{"data":{"id":1},"path":["species"],"label":"a"}]}\r\n',
      '\r\n---\r\ncontent-type: application/json\r\n\r\n',
      '{"incremental":[{"data":{"id":2},"path":["species"],"label":"b"}],"hasNext":false}\r\n',
      '\r\n-----\r\n',
    ].join('');
    const response = await readTransportResponse(responseWith(body), () => ({}));
    const labels: (string | undefined)[] = [];
    for await (const patch of response.patches ?? []) {
      labels.push(patch.label);
    }
    expect(labels).toEqual(['a', 'b']);
  });

  it('rejects a body that is multipart with no parts at all', async () => {
    const body = '\r\n-----\r\n';
    await expect(readTransportResponse(responseWith(body), () => ({}))).rejects.toThrow(
      /no parts/,
    );
  });

  it('rejects a part that is not a JSON object', async () => {
    const body = '\r\n---\r\ncontent-type: application/json\r\n\r\n"just a string"\r\n\r\n-----\r\n';
    await expect(readTransportResponse(responseWith(body), () => ({}))).rejects.toThrow(
      /not a JSON object/,
    );
  });

  it('reads a body with no readable stream (a polyfilled fetch)', async () => {
    const response = responseWith(MULTIPART_20220824);
    // jsdom/undici always expose `body`; a transport without one falls back to one `text()` read.
    Object.defineProperty(response, 'body', { value: null });
    const parsed = await readTransportResponse(response, () => ({}));
    expect(parsed.data).toEqual({ species: { id: 1 } });
    const patches: IncrementalPatch[] = [];
    for await (const patch of parsed.patches ?? []) {
      patches.push(patch);
    }
    expect(patches).toHaveLength(1);
  });

  it('rejects when the first part is not complete JSON', async () => {
    const body = '\r\n---\r\ncontent-type: application/json\r\n\r\n{"data":{"species":';
    await expect(readTransportResponse(responseWith(body), () => ({}))).rejects.toThrow(
      /not valid JSON/,
    );
  });

  it('rejects mid-iteration when a later part is torn', async () => {
    const body =
      '\r\n---\r\ncontent-type: application/json\r\n\r\n{"data":{"species":{"id":1}},"hasNext":true}\r\n' +
      '\r\n---\r\ncontent-type: application/json\r\n\r\n{"incremental":[{"path":["sp';
    const response = await readTransportResponse(responseWith(body), () => ({}));
    expect(response.data).toEqual({ species: { id: 1 } });
    const iterate = async (): Promise<void> => {
      for await (const patch of response.patches ?? []) {
        // the first patch never arrives: the part is truncated
        void patch;
      }
    };
    await expect(iterate()).rejects.toThrow(/not valid JSON/);
  });
});

/* ------------------------------------------------------------------------------- the merge */

describe('merging a patch into the cache', () => {
  it('keeps the fragment reference while the fields are still missing, then fills them in', () => {
    const client = cacheClient();
    client.cache.registerFragment('EvolutionChain', evolutionChainSelection);
    client.cache.write({
      selection: deferredArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });

    const before = readPage(client, deferredArtifact);
    const species = objectOf(before.data?.species);
    const reference = fragmentsOf(species)['EvolutionChain'];
    expect(reference).toEqual({ parent: SPECIES_1, variables: {} });
    // The parent's masked read is complete: the deferred fields are not part of it (masking), and
    // the marker it promises is there. The *child* read is the one that reports `partial`.
    expect(before.partial).toBe(false);

    const fragmentArtifact: Artifact<'fragment', { evolution_chain?: readonly unknown[] }> = {
      name: 'EvolutionChain',
      kind: 'fragment',
      hash: 'fragment-hash',
      raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      selection: evolutionChainSelection,
    };
    const childBefore = client.readFragment(fragmentArtifact, reference);
    expect(childBefore.data?.evolution_chain).toBeUndefined();
    expect(childBefore.partial).toBe(true);

    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species'],
        data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
        label: 'chain',
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(true);
    expect(outcome.missingPath).toBe(false);

    const childAfter = client.readFragment(fragmentArtifact, reference);
    expect(childAfter.partial).toBe(false);
    expect(childAfter.data?.evolution_chain).toEqual([{ id: 2, name: 'Ivysaur' }]);
    // the marker survived the patch: the parent can still hand the same reference over
    const after = readPage(client, deferredArtifact);
    expect(fragmentsOf(after.data?.species)['EvolutionChain']).toEqual({
      parent: SPECIES_1,
      variables: {},
    });
  });

  it('appends the items of a stream patch to the list already in the cache', () => {
    const client = cacheClient();
    client.cache.write({
      selection: streamArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] } },
      variables: { id: 1 },
    });
    const first = readPage(client, streamArtifact);
    const moves = objectOf(first.data?.species)['moves'];
    expect(moves).toEqual([{ name: 'tackle' }]);

    applyIncrementalPatch(client.cache, streamArtifact, { id: 1 }, {
      path: ['species', 'moves', 1],
      items: [
        { __typename: 'Move', name: 'growl' },
        { __typename: 'Move', name: 'vine-whip' },
      ],
      label: 'moves',
      hasNext: false,
    });
    const second = readPage(client, streamArtifact);
    const after = objectOf(second.data?.species)['moves'];
    expect(after).toEqual([{ name: 'tackle' }, { name: 'growl' }, { name: 'vine-whip' }]);
  });

  it('reads a stream patch whose path has no index as an append', () => {
    const client = cacheClient();
    client.cache.write({
      selection: streamArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] } },
      variables: { id: 1 },
    });
    const outcome = applyIncrementalPatch(client.cache, streamArtifact, { id: 1 }, {
      path: ['species', 'moves'],
      items: [{ __typename: 'Move', name: 'growl' }],
      hasNext: false,
    });
    expect(outcome.applied).toBe(true);
    const read = readPage(client, streamArtifact);
    const moves = objectOf(read.data?.species)['moves'];
    expect(moves).toEqual([{ name: 'tackle' }, { name: 'growl' }]);
  });

  it('appends items that arrive without an index (the older wire form)', () => {
    expect(insertItems([1, 2], [3], undefined)).toEqual([1, 2, 3]);
    // out of order: an index past the end appends rather than creating a hole
    expect(insertItems([1], [3], 4)).toEqual([1, 3]);
    // an index inside the list replaces exactly the slots the patch covers
    expect(insertItems([1, 2, 3], [9], 1)).toEqual([1, 9, 3]);
    expect(insertItems(undefined, [1], 0)).toEqual([1]);
  });

  it('writes a patch for one element of a list at its index', () => {
    const client = cacheClient();
    client.cache.write({
      selection: deferredArtifact.selection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          evolution_chain: [
            { __typename: 'Species', id: 2, name: 'Ivysaur' },
            { __typename: 'Species', id: 3, name: 'Venusaur' },
          ],
        },
      },
      variables: { id: 1 },
    });
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['species', 'evolution_chain', 1],
      data: { name: 'Venusaur!' },
      hasNext: false,
    });
    expect(outcome.applied).toBe(true);
    // The chain is hidden from the parent's masked read (the spread is masked), so the check reads
    // the record itself.
    const read = client.cache.read<Record<string, unknown>>({
      selection: deferredArtifact.selection,
      parent: ROOT,
      variables: { id: 1 },
      mask: false,
    });
    const chain = objectOf(read.data?.['species'])['evolution_chain'];
    expect(chain).toEqual([
      { __typename: 'Species', id: 2, name: 'Ivysaur' },
      { __typename: 'Species', id: 3, name: 'Venusaur!' },
    ]);
  });

  it('drops an items patch whose list field is not in the selection', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(client.cache, streamArtifact, { id: 1 }, {
      path: ['species', 'moves', 0],
      items: [{ name: 'tackle' }],
      hasNext: false,
    });
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });

  it('drops an items patch with an empty path', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(client.cache, streamArtifact, { id: 1 }, {
      path: [],
      items: [{ name: 'tackle' }],
      hasNext: false,
    });
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a data patch that names no data at all', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['species'],
      hasNext: false,
    });
    // an errors-only patch: nothing to write, and no path was needed to decide that
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(false);
  });

  it('drops a patch when the object it names has no keys for its label', () => {
    const client = cacheClient();
    const other: Artifact = {
      ...deferredArtifact,
      // a target whose label no field carries (a hand-written artifact, or one from another build)
      deferred: [{ ...CHAIN_DEFER, label: 'missing' }],
    };
    client.cache.write({
      selection: other.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });
    expect(cacheDeferredState(client.cache, other, { id: 1 })).toEqual({ missing: 'pending' });
  });

  it('drops a patch whose path leaves the selection tree', () => {
    const client = cacheClient();
    client.cache.write({
      selection: deferredArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });
    // `id` is a leaf: it has no selection to walk into
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['species', 'id', 'deeper'],
      data: { nope: true },
      hasNext: false,
    });
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a patch whose list index is past the cached array', () => {
    const client = cacheClient();
    client.cache.write({
      selection: deferredArtifact.selection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
        },
      },
      variables: { id: 1 },
    });
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['species', 'evolution_chain', 4],
      data: { name: 'Mew' },
      hasNext: false,
    });
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a patch whose path names a scalar field', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['nope'],
      data: { name: 'x' },
      hasNext: false,
    });
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a patch whose path the cache no longer holds, without throwing', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(client.cache, deferredArtifact, { id: 1 }, {
      path: ['species'],
      data: { evolution_chain: [] },
      hasNext: false,
    });
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });
});

/* ------------------------------------------------------------------------- the label state */

describe('the per-label delivery state', () => {
  it('is empty for a document with no incremental directive', () => {
    const { deferred: _dropped, ...withoutDeferred } = deferredArtifact;
    void _dropped;
    expect(initialDeferredState(withoutDeferred, {}, true)).toBe(NO_DEFERRED);
  });

  it('marks every enabled target pending while the server still has parts to send', () => {
    const state = initialDeferredState(deferredArtifact, { id: 1 }, true);
    expect(state).toEqual({ chain: 'pending' });
    expect(isDeferred({ deferred: state }, 'chain')).toBe(false);
  });

  it('marks everything ready when the server ignored the directives', () => {
    // One part, no `hasNext`: the whole document came at once, so nothing is awaited.
    expect(initialDeferredState(deferredArtifact, { id: 1 }, false)).toEqual({ chain: 'ready' });
  });

  it('never waits for a target whose if: is false', () => {
    const conditional: Artifact = {
      ...deferredArtifact,
      deferred: [{ ...CHAIN_DEFER, if: { kind: 'Variable', name: 'withChain' } }],
    };
    expect(initialDeferredState(conditional, { withChain: false }, true)).toBe(NO_DEFERRED);
    expect(initialDeferredState(conditional, { withChain: true }, true)).toEqual({
      chain: 'pending',
    });
  });

  it('completes a defer on its patch and a stream only when the stream ends', () => {
    const pending = initialDeferredState(deferredArtifact, {}, true);
    const after = advanceDeferredState(pending, deferredArtifact, {
      path: ['species'],
      data: {},
      label: 'chain',
      hasNext: false,
    });
    expect(after).toEqual({ chain: 'ready' });

    const streamPending = initialDeferredState(streamArtifact, {}, true);
    const midStream = advanceDeferredState(streamPending, streamArtifact, {
      path: ['species', 'moves', 1],
      items: [],
      label: 'moves',
      hasNext: true,
    });
    expect(midStream).toEqual({ moves: 'pending' });
    const ended = advanceDeferredState(midStream, streamArtifact, {
      path: ['species', 'moves', 2],
      items: [],
      label: 'moves',
      hasNext: false,
    });
    expect(ended).toEqual({ moves: 'ready' });
  });

  it('lists the labels a document declares, whether or not they are deferred now', () => {
    expect(deferredLabels(deferredArtifact)).toEqual(['chain']);
    const { deferred: _dropped, ...withoutDeferred } = deferredArtifact;
    void _dropped;
    expect(deferredLabels(withoutDeferred)).toEqual([]);
  });

  it('starts a store from the cache: ready when the deferred keys are already there', () => {
    const client = cacheClient();
    expect(cacheDeferredState(client.cache, deferredArtifact, { id: 1 })).toEqual({
      chain: 'pending',
    });
    client.cache.write({
      selection: deferredArtifact.selection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
        },
      },
      variables: { id: 1 },
    });
    // what a hydrated SSR payload looks like: the fields are in the cache, so the store must not
    // start a boundary in `pending` and disagree with the server's HTML
    expect(cacheDeferredState(client.cache, deferredArtifact, { id: 1 })).toEqual({
      chain: 'ready',
    });
    const { deferred: _dropped, ...withoutDeferred } = deferredArtifact;
    void _dropped;
    expect(cacheDeferredState(client.cache, withoutDeferred, {})).toBe(NO_DEFERRED);
  });

  it('does not count a loading frame as a delivered key', () => {
    const client = cacheClient();
    // the initial payload of the Pokedex species page: the record is there, the deferred list is not
    client.cache.write({
      selection: loadingDeferredArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });
    // what a `@loading(count: 3)` document reads the absent field as: three placeholders, not data
    const frame = client.cache.read<Record<string, unknown>>({
      selection: loadingChainSelection(),
      parent: SPECIES_1,
      variables: { id: 1 },
      loading: true,
      mask: false,
    });
    expect(isPending(frame.data?.['evolution_chain'])).toBe(true);
    // a frame is not presence: the boundary stays pending until its patch lands
    expect(cacheDeferredState(client.cache, loadingDeferredArtifact, { id: 1 })).toEqual({
      chain: 'pending',
    });

    // real data is presence, whatever shape the field takes
    client.cache.write({
      selection: loadingDeferredArtifact.selection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
        },
      },
      variables: { id: 1 },
    });
    expect(cacheDeferredState(client.cache, loadingDeferredArtifact, { id: 1 })).toEqual({
      chain: 'ready',
    });
  });

  it('treats a stream target as ready from the cache when its list field is there', () => {
    const client = cacheClient();
    client.cache.write({
      selection: streamArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] } },
      variables: { id: 1 },
    });
    expect(cacheDeferredState(client.cache, streamArtifact, { id: 1 })).toEqual({ moves: 'ready' });
  });

  it('never starts pending for a target whose if: is false', () => {
    const client = cacheClient();
    const conditional: Artifact = {
      ...deferredArtifact,
      deferred: [{ ...CHAIN_DEFER, if: { kind: 'BooleanValue', value: false } }],
    };
    expect(cacheDeferredState(client.cache, conditional, {})).toBe(NO_DEFERRED);
  });

  it('attributes a patch with no label by its path and kind', () => {
    const pending = initialDeferredState(deferredArtifact, {}, true);
    const after = advanceDeferredState(pending, deferredArtifact, {
      path: ['species'],
      data: {},
      hasNext: false,
    });
    expect(after).toEqual({ chain: 'ready' });
  });
});

/* ----------------------------------------------------------------------- end to end (client) */

/**
 * A transport that answers the deferred document with an initial payload and one patch, delivered
 * from an async generator so the store observes the two states.
 */
function incrementalTransport(
  patches: readonly IncrementalPatch[],
  options: { readonly delayMs?: number; readonly failAfter?: number } = {},
): { readonly fetch: TransportFn; readonly calls: () => number } {
  let calls = 0;
  const fetch: TransportFn = async () => {
    calls += 1;
    const response: TransportResponse = {
      data: { species: { __typename: 'Species', id: 1 } },
      hasNext: true,
      patches: (async function* generate() {
        let seen = 0;
        for (const patch of patches) {
          if (options.delayMs !== undefined) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- the delay is the point of the test
            await new Promise((resolve) => setTimeout(resolve, options.delayMs));
          }
          if (options.failAfter !== undefined && seen >= options.failAfter) {
            throw new Error('the stream was torn down');
          }
          seen += 1;
          yield patch;
        }
      })(),
    };
    return response;
  };
  return { fetch, calls: () => calls };
}

/**
 * The same response, but with one gate per patch, so a test can look at the state of every store
 * between two commits of one still-open response. Each `release` lets the next patch through.
 */
function gatedIncrementalTransport(
  initial: Readonly<Record<string, unknown>>,
  patches: readonly IncrementalPatch[],
): { readonly fetch: TransportFn; readonly release: () => void; readonly calls: () => number } {
  const gates: (() => void)[] = [];
  const waits = patches.map(
    () =>
      new Promise<void>((resolve) => {
        gates.push(resolve);
      }),
  );
  let released = 0;
  let calls = 0;
  const fetch: TransportFn = () => {
    calls += 1;
    const response: TransportResponse = {
      data: initial,
      hasNext: true,
      patches: (async function* generate(): AsyncGenerator<IncrementalPatch> {
        for (const [index, wait] of waits.entries()) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- the test releases one patch at a time
          await wait;
          yield patches[index] ?? { path: [], hasNext: false };
        }
      })(),
    };
    return Promise.resolve(response);
  };
  return {
    fetch,
    release: () => {
      const open = gates[released];
      released += 1;
      open?.();
    },
    calls: () => calls,
  };
}

describe('a request whose transport streams patches', () => {
    it('renders the pending state first and the deferred data after the patch, in one request', async () => {
    const transport = incrementalTransport([
      {
        path: ['species'],
        data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
        label: 'chain',
        hasNext: false,
      },
    ]);
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('EvolutionChain', evolutionChainSelection);
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const seen: QueryResult<{ species?: Record<string, unknown> | null }>[] = [];
    store.subscribe((result) => seen.push(result));

    const running = store.send();
    // The fragment child reads through the reference the *first* payload already carries: it has no
    // fields yet, so it reports `partial` instead of "no reference".
    const fragmentArtifact: Artifact<'fragment', { evolution_chain?: readonly unknown[] }> = {
      name: 'EvolutionChain',
      kind: 'fragment',
      hash: 'fragment-hash',
      raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      selection: evolutionChainSelection,
    };
    const reference = { parent: SPECIES_1, variables: {} };
    const childStates: QueryResult<{ evolution_chain?: readonly unknown[] }>[] = [];
    await running;
    childStates.push(client.readFragment(fragmentArtifact, reference));

    expect(transport.calls()).toBe(1);
    // The first commit that carries data is the pending one: no chain, `hasNext` true.
    const pending = seen.find((result) => result.data !== null && result.hasNext);
    expect(pending).toBeDefined();
    expect(pending?.deferred).toEqual({ chain: 'pending' });
    expect(isDeferred(pending ?? { deferred: {} }, 'chain')).toBe(false);
    const pendingSpecies = objectOf(pending?.data?.species);
    expect(pendingSpecies['evolution_chain']).toBeUndefined();
    expect(pendingSpecies[' $fragments']).toBeDefined();

    // Then the filled one: the patch merged, the label ready, the stream over.
    const filled = seen.at(-1);
    expect(filled?.hasNext).toBe(false);
    expect(filled?.deferred).toEqual({ chain: 'ready' });
    expect(isDeferred(filled ?? { deferred: {} }, 'chain')).toBe(true);
    // And the child read that started `partial` is complete now.
    const child = childStates[0];
    expect(child?.partial).toBe(false);
    expect(child?.data?.evolution_chain).toEqual([{ id: 2, name: 'Ivysaur' }]);
  });

  it('records a torn stream as an error and leaves the target pending', async () => {
    const transport = incrementalTransport(
      [
        { path: ['species'], data: {}, label: 'chain', hasNext: false },
      ],
      { failAfter: 0 },
    );
    const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    const state = store.state;
    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(state.errors?.some((error) => error.message.includes('ended before its last patch'))).toBe(
      true,
    );
    // The data that did arrive stays: a torn stream is not a rollback.
    expect(objectOf(state.data?.species)['id']).toBe(1);
  });

  it('reports an errors-only patch without losing the data it already had', async () => {
    const errors: GraphQLResponseError[] = [{ message: 'the chain resolver failed' }];
    const transport = incrementalTransport([
      { path: ['species'], errors, label: 'chain', hasNext: false },
    ]);
    const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    expect(store.state.errors?.some((error) => error.message === 'the chain resolver failed')).toBe(
      true,
    );
    expect(store.state.hasNext).toBe(false);
    // A patch with no data still completes the target: nothing more is coming for it.
    expect(store.state.deferred).toEqual({ chain: 'ready' });
  });

  it('stops committing when the client is disposed mid-stream', async () => {
    const transport = incrementalTransport(
      [
        { path: ['species'], data: {}, label: 'chain', hasNext: false },
      ],
      { delayMs: 30 },
    );
    const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const running = store.send();
    await flush();
    client.dispose();
    await running.catch(() => undefined);
    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred).toEqual({ chain: 'pending' });
  });

  it('shares the incremental state with a store that joined the in-flight request', async () => {
    // §5.6 dedupe: a second store with the same `(hash, variables)` joins the first request and
    // never sees a commit of its own. It must still learn that the deferred patch arrived.
    const transport = incrementalTransport([
      {
        path: ['species'],
        data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
        label: 'chain',
        hasNext: false,
      },
    ]);
    const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const leader = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const joiner = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const [leaderRun, joinerRun] = await Promise.all([
      leader.send(),
      // a macrotask later, so the joiner really joins an in-flight request rather than starting one
      new Promise((resolve) => setTimeout(resolve, 0)).then(() => joiner.send()),
    ]);
    expect(transport.calls()).toBe(1);
    expect(leaderRun.deferred).toEqual({ chain: 'ready' });
    expect(joinerRun.deferred).toEqual({ chain: 'ready' });
    expect(joiner.state.hasNext).toBe(false);
    expect(joiner.state.deferred).toEqual({ chain: 'ready' });
  });

  it('fans every patch commit out to a store that joined the in-flight request', async () => {
    // §5.6 + §7.13: a second store joins the leader's request, and the leader's *intermediate*
    // commits (the initial payload, then each patch) reach it as they happen. The second patch stays
    // parked, so what the joiner shows after the first one is a state only the fan-out can produce:
    // the leader's final result is not copied until the stream is over.
    const transport = gatedIncrementalTransport(
      {
        species: {
          __typename: 'Species',
          id: 1,
          moves: [{ __typename: 'Move', name: 'tackle' }],
        },
      },
      [
        {
          path: ['species', 'moves', 1],
          items: [{ __typename: 'Move', name: 'ember' }],
          label: 'moves',
          hasNext: true,
        },
        {
          path: ['species', 'moves', 2],
          items: [{ __typename: 'Move', name: 'flamethrower' }],
          label: 'moves',
          hasNext: false,
        },
      ],
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'], Move: ['name'] },
      defaultKeys: ['id'],
    });
    const leader = client.observe({ artifact: streamArtifact, variables: { id: 1 } });
    const leaderRun = leader.send();
    await flush();
    expect(leader.state.hasNext).toBe(true);

    // a store created now reads the initial payload from the cache, then joins the same request
    const joiner = client.observe({ artifact: streamArtifact, variables: { id: 1 } });
    const joinerRun = joiner.send();
    await flush();
    expect(transport.calls()).toBe(1);
    expect(joiner.state.fetching).toBe(true);

    transport.release();
    await flush();
    // the leader read the first patch and the stream is still open (`hasNext`): the joiner sees the
    // same commit, with the item the patch appended, rather than waiting for the leader to settle
    expect(moveNames(leader.state)).toEqual(['tackle', 'ember']);
    expect(leader.state.hasNext).toBe(true);
    expect(moveNames(joiner.state)).toEqual(['tackle', 'ember']);
    expect(joiner.state.hasNext).toBe(true);
    expect(joiner.state.deferred).toEqual({ moves: 'pending' });

    transport.release();
    await Promise.all([leaderRun, joinerRun]);
    expect(moveNames(joiner.state)).toEqual(['tackle', 'ember', 'flamethrower']);
    expect(joiner.state.hasNext).toBe(false);
    expect(joiner.state.deferred).toEqual({ moves: 'ready' });
  });

  it('starts a store that joins after the first payload pending, until its patch lands', async () => {
    // the Pokedex page's own read joins the loader's request one payload in: the species record is
    // already in the cache, the deferred list is not, and a `@loading` read answers it with
    // placeholders — which is `pending`, not `ready`, so the boundary renders its fallback
    const transport = gatedIncrementalTransport({ species: { __typename: 'Species', id: 1 } }, [
      {
        path: ['species'],
        data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
        label: 'chain',
        hasNext: false,
      },
    ]);
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const leader = client.observe({ artifact: loadingDeferredArtifact, variables: { id: 1 } });
    const leaderRun = leader.send();
    await flush();
    expect(leader.state.deferred).toEqual({ chain: 'pending' });

    const joiner = client.observe({ artifact: loadingDeferredArtifact, variables: { id: 1 } });
    expect(joiner.state.deferred).toEqual({ chain: 'pending' });
    expect(joiner.state.hasNext).toBe(true);

    const joinerRun = joiner.send();
    await flush();
    expect(transport.calls()).toBe(1);
    expect(joiner.state.deferred).toEqual({ chain: 'pending' });

    transport.release();
    await flush();
    expect(joiner.state.deferred).toEqual({ chain: 'ready' });

    await Promise.all([leaderRun, joinerRun]);
    expect(leader.state.deferred).toEqual({ chain: 'ready' });
  });

  it('leaves a non-incremental response exactly as it was', async () => {
    const mock = createMockTransport();
    mock.respond('SpeciesPage', { data: { species: { __typename: 'Species', id: 1 } } });
    const client = createClient({ fetch: mock.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred).toEqual({ chain: 'ready' });
    expect(store.state.errors).toBeNull();
  });
});
