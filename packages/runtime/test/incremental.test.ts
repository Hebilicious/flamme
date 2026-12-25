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
  applyIncrementalPatch,
  cacheDeferredState,
  deferredLabels,
  initialDeferredState,
  insertItems,
  isDeferred,
  NO_DEFERRED,
} from '../src/incremental.js';
import {
  fragmentKey,
  createClient,
  isPending,
  NetworkError,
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
import {
  normalizePart,
  parseMultipart,
  readTransportResponse,
} from '../src/network/incremental.js';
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
const loadingDeferredArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> =
  (() => {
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
        pending: [
          { label: 'noId', path: ['person'] },
          { id: '1', path: ['person', 'films'] },
        ],
        hasNext: true,
      },
      pending,
    );
    expect(initial.hasNext).toBe(true);
    expect(pending.size).toBe(1);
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

  it("carries the first part's own incremental entries into the patch stream", async () => {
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
    await expect(readTransportResponse(responseWith(body), () => ({}))).rejects.toThrow(/no parts/);
  });

  it('rejects a part that is not a JSON object', async () => {
    const body =
      '\r\n---\r\ncontent-type: application/json\r\n\r\n"just a string"\r\n\r\n-----\r\n';
    await expect(readTransportResponse(responseWith(body), () => ({}))).rejects.toThrow(
      /not a JSON object/,
    );
  });

  it('reads a body with no readable stream (a polyfilled fetch)', async () => {
    const response = responseWith(MULTIPART_20220824);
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
      const received: unknown[] = [];
      for await (const patch of response.patches ?? []) {
        received.push(patch);
      }
      expect(received).toBeDefined();
    };
    await expect(iterate()).rejects.toThrow(/not valid JSON/);
  });
});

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
      data: {
        species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] },
      },
      variables: { id: 1 },
    });
    const first = readPage(client, streamArtifact);
    const moves = objectOf(first.data?.species)['moves'];
    expect(moves).toEqual([{ name: 'tackle' }]);

    applyIncrementalPatch(
      client.cache,
      streamArtifact,
      { id: 1 },
      {
        path: ['species', 'moves', 1],
        items: [
          { __typename: 'Move', name: 'growl' },
          { __typename: 'Move', name: 'vine-whip' },
        ],
        label: 'moves',
        hasNext: false,
      },
    );
    const second = readPage(client, streamArtifact);
    const after = objectOf(second.data?.species)['moves'];
    expect(after).toEqual([{ name: 'tackle' }, { name: 'growl' }, { name: 'vine-whip' }]);
  });

  it('reads a stream patch whose path has no index as an append', () => {
    const client = cacheClient();
    client.cache.write({
      selection: streamArtifact.selection,
      parent: ROOT,
      data: {
        species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] },
      },
      variables: { id: 1 },
    });
    const outcome = applyIncrementalPatch(
      client.cache,
      streamArtifact,
      { id: 1 },
      {
        path: ['species', 'moves'],
        items: [{ __typename: 'Move', name: 'growl' }],
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(true);
    const read = readPage(client, streamArtifact);
    const moves = objectOf(read.data?.species)['moves'];
    expect(moves).toEqual([{ name: 'tackle' }, { name: 'growl' }]);
  });

  it('appends items that arrive without an index (the older wire form)', () => {
    expect(insertItems([1, 2], [3], undefined)).toEqual([1, 2, 3]);
    expect(insertItems([1], [3], 4)).toEqual([1, 3]);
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
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species', 'evolution_chain', 1],
        data: { name: 'Venusaur!' },
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(true);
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
    const outcome = applyIncrementalPatch(
      client.cache,
      streamArtifact,
      { id: 1 },
      {
        path: ['species', 'moves', 0],
        items: [{ name: 'tackle' }],
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });

  it('drops an items patch with an empty path', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(
      client.cache,
      streamArtifact,
      { id: 1 },
      {
        path: [],
        items: [{ name: 'tackle' }],
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a data patch that names no data at all', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species'],
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(false);
  });

  it('drops a patch when the object it names has no keys for its label', () => {
    const client = cacheClient();
    const other: Artifact = {
      ...deferredArtifact,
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
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species', 'id', 'deeper'],
        data: { nope: true },
        hasNext: false,
      },
    );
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
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species', 'evolution_chain', 4],
        data: { name: 'Mew' },
        hasNext: false,
      },
    );
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a patch whose path names a scalar field', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['nope'],
        data: { name: 'x' },
        hasNext: false,
      },
    );
    expect(outcome.missingPath).toBe(true);
  });

  it('drops a patch whose path the cache no longer holds, without throwing', () => {
    const client = cacheClient();
    const outcome = applyIncrementalPatch(
      client.cache,
      deferredArtifact,
      { id: 1 },
      {
        path: ['species'],
        data: { evolution_chain: [] },
        hasNext: false,
      },
    );
    expect(outcome.applied).toBe(false);
    expect(outcome.missingPath).toBe(true);
  });
});

describe('the per-label delivery state', () => {
  it('is empty for a document with no incremental directive', () => {
    const { deferred: _dropped, ...withoutDeferred } = deferredArtifact;
    expect(initialDeferredState(withoutDeferred, {}, true)).toBe(NO_DEFERRED);
  });

  it('marks every enabled target pending while the server still has parts to send', () => {
    const state = initialDeferredState(deferredArtifact, { id: 1 }, true);
    expect(state).toEqual({ chain: 'pending' });
    expect(isDeferred({ deferred: state }, 'chain')).toBe(false);
  });

  it('marks everything ready when the server ignored the directives', () => {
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
    expect(cacheDeferredState(client.cache, deferredArtifact, { id: 1 })).toEqual({
      chain: 'ready',
    });
    const { deferred: _dropped, ...withoutDeferred } = deferredArtifact;
    expect(cacheDeferredState(client.cache, withoutDeferred, {})).toBe(NO_DEFERRED);
  });

  it('does not count a loading frame as a delivered key', () => {
    const client = cacheClient();
    client.cache.write({
      selection: loadingDeferredArtifact.selection,
      parent: ROOT,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });
    const frame = client.cache.read<Record<string, unknown>>({
      selection: loadingChainSelection(),
      parent: SPECIES_1,
      variables: { id: 1 },
      loading: true,
      mask: false,
    });
    expect(isPending(frame.data?.['evolution_chain'])).toBe(true);
    expect(cacheDeferredState(client.cache, loadingDeferredArtifact, { id: 1 })).toEqual({
      chain: 'pending',
    });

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
      data: {
        species: { __typename: 'Species', id: 1, moves: [{ __typename: 'Move', name: 'tackle' }] },
      },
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
    const pending = seen.find((result) => result.data !== null && result.hasNext);
    expect(pending).toBeDefined();
    expect(pending?.deferred).toEqual({ chain: 'pending' });
    expect(isDeferred(pending ?? { deferred: {} }, 'chain')).toBe(false);
    const pendingSpecies = objectOf(pending?.data?.species);
    expect(pendingSpecies['evolution_chain']).toBeUndefined();
    expect(pendingSpecies[' $fragments']).toBeDefined();

    const filled = seen.at(-1);
    expect(filled?.hasNext).toBe(false);
    expect(filled?.deferred).toEqual({ chain: 'ready' });
    expect(isDeferred(filled ?? { deferred: {} }, 'chain')).toBe(true);
    const child = childStates[0];
    expect(child?.partial).toBe(false);
    expect(child?.data?.evolution_chain).toEqual([{ id: 2, name: 'Ivysaur' }]);
  });

  it('records a torn stream as an error and leaves the target pending', async () => {
    const transport = incrementalTransport(
      [{ path: ['species'], data: {}, label: 'chain', hasNext: false }],
      { failAfter: 0 },
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    const state = store.state;
    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(
      state.errors?.some((error) => error.message.includes('ended before its last patch')),
    ).toBe(true);
    expect(objectOf(state.data?.species)['id']).toBe(1);
  });

  it('reports an errors-only patch without losing the data it already had', async () => {
    const errors: GraphQLResponseError[] = [{ message: 'the chain resolver failed' }];
    const transport = incrementalTransport([
      { path: ['species'], errors, label: 'chain', hasNext: false },
    ]);
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    expect(store.state.errors?.some((error) => error.message === 'the chain resolver failed')).toBe(
      true,
    );
    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred).toEqual({ chain: 'ready' });
  });

  it('stops committing when the client is disposed mid-stream', async () => {
    const transport = incrementalTransport(
      [{ path: ['species'], data: {}, label: 'chain', hasNext: false }],
      { delayMs: 30 },
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const running = store.send();
    await flush();
    client.dispose();
    await running.catch(() => undefined);
    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred).toEqual({ chain: 'pending' });
  });

  it('shares the incremental state with a store that joined the in-flight request', async () => {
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
    const leader = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const joiner = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const [leaderRun, joinerRun] = await Promise.all([
      leader.send(),
      new Promise((resolve) => setTimeout(resolve, 0)).then(() => joiner.send()),
    ]);
    expect(transport.calls()).toBe(1);
    expect(leaderRun.deferred).toEqual({ chain: 'ready' });
    expect(joinerRun.deferred).toEqual({ chain: 'ready' });
    expect(joiner.state.hasNext).toBe(false);
    expect(joiner.state.deferred).toEqual({ chain: 'ready' });
  });

  it('fans every patch commit out to a store that joined the in-flight request', async () => {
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

    const joiner = client.observe({ artifact: streamArtifact, variables: { id: 1 } });
    const joinerRun = joiner.send();
    await flush();
    expect(transport.calls()).toBe(1);
    expect(joiner.state.fetching).toBe(true);

    transport.release();
    await flush();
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
    const client = createClient({
      fetch: mock.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    await store.send();
    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred).toEqual({ chain: 'ready' });
    expect(store.state.errors).toBeNull();
  });
});

describe('a deferred patch across clearData()', () => {
  it('writes nothing into the next data when the patch arrives after the clear, and settles the response', async () => {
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
    client.cache.registerFragment('EvolutionChain', evolutionChainSelection);
    const store = client.observe({ artifact: deferredArtifact, variables: { id: 1 } });
    const run = store.send();
    await flush();
    expect(store.state.hasNext).toBe(true);
    expect(client.cache.storage.baseLayer().fields.has(SPECIES_1)).toBe(true);

    client.cache.clearData();
    client.cache.write({
      selection: deferredArtifact.selection,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: { id: 1 },
    });
    transport.release();
    await run;
    await flush();

    expect(client.cache.storage.baseLayer().fields.has(SPECIES_1)).toBe(true);
    expect(client.cache.storage.baseLayer().fields.has('Species:2')).toBe(false);
    expect(store.state.hasNext).toBe(false);
    expect(store.state.errors).toBeNull();
    client.dispose();
  });
});

const usersSelection: SubscriptionSelection = {
  fields: {
    users: {
      type: 'User',
      modifiers: '[User]!',
      keyRaw: 'users',
      visible: true,
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          bio: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'bio',
            visible: true,
            defer: { label: 'bio', path: ['users'], kind: 'fragment' },
          },
        },
      },
    },
  },
};

const usersDeferredArtifact: Artifact<
  'query',
  { users?: readonly (Record<string, unknown> | null)[] }
> = {
  name: 'UsersWithDeferredBio',
  kind: 'query',
  hash: 'users-deferred-bio',
  raw: 'query UsersWithDeferredBio { users { id name ... @defer(label: "bio") { bio } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  deferred: [{ label: 'bio', path: ['users'], kind: 'fragment' }],
  selection: usersSelection,
};

const rootDeferredArtifact: Artifact<'query', { species?: Record<string, unknown> }> = {
  name: 'RootDeferredSpecies',
  kind: 'query',
  hash: 'root-deferred-species',
  raw: 'query RootDeferredSpecies { ... @defer(label: "root") { species { id name } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  deferred: [{ label: 'root', path: [], kind: 'fragment' }],
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species',
        visible: true,
        defer: { label: 'root', path: [], kind: 'fragment' },
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
};

describe('pinned incremental response paths (FLM-151)', () => {
  it('writes deferred patches to the record announced at that path even after the list reorders', async () => {
    const transport = gatedIncrementalTransport(
      {
        users: [
          { __typename: 'User', id: 'A', name: 'Alice' },
          { __typename: 'User', id: 'B', name: 'Bob' },
        ],
      },
      [
        { path: ['users', 0], data: { bio: 'Alice bio' }, label: 'bio', hasNext: true },
        { path: ['users', 1], data: { bio: 'Bob bio' }, label: 'bio', hasNext: false },
      ],
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { User: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: usersDeferredArtifact, variables: {} });
    const run = store.send();
    await flush();

    client.cache.write({
      selection: usersSelection,
      data: {
        users: [
          { __typename: 'User', id: 'B', name: 'Bob' },
          { __typename: 'User', id: 'A', name: 'Alice' },
        ],
      },
      variables: {},
    });

    transport.release();
    await flush();
    transport.release();
    await run;

    expect(client.cache.storage.get('User:A', 'bio')).toBe('Alice bio');
    expect(client.cache.storage.get('User:B', 'bio')).toBe('Bob bio');
    client.dispose();
  });

  it('drops a patch whose announced record was deleted instead of writing onto the record now at that index', async () => {
    const transport = gatedIncrementalTransport(
      {
        users: [
          { __typename: 'User', id: 'A', name: 'Alice' },
          { __typename: 'User', id: 'B', name: 'Bob' },
        ],
      },
      [{ path: ['users', 0], data: { bio: 'Alice bio' }, label: 'bio', hasNext: false }],
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { User: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: usersDeferredArtifact, variables: {} });
    const run = store.send();
    await flush();

    client.cache.delete('User:A');
    client.cache.write({
      selection: usersSelection,
      data: { users: [{ __typename: 'User', id: 'B', name: 'Bob' }] },
      variables: {},
    });

    const warn = console.warn;
    console.warn = () => undefined;
    transport.release();
    await run;
    console.warn = warn;

    expect(client.cache.storage.hasRecord('User:A')).toBe(false);
    expect(client.cache.storage.get('User:B', 'bio')).toBeUndefined();
    client.dispose();
  });

  it('pins response array indices accurately across null slots', async () => {
    const transport = gatedIncrementalTransport(
      {
        users: [
          { __typename: 'User', id: 'A', name: 'Alice' },
          null,
          { __typename: 'User', id: 'B', name: 'Bob' },
        ],
      },
      [{ path: ['users', 2], data: { bio: 'Bob bio' }, label: 'bio', hasNext: false }],
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { User: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: usersDeferredArtifact, variables: {} });
    const run = store.send();
    await flush();

    transport.release();
    await run;

    expect(client.cache.storage.get('User:A', 'bio')).toBeUndefined();
    expect(client.cache.storage.get('User:B', 'bio')).toBe('Bob bio');
    client.dispose();
  });

  it('tracks response array length independently of concurrent cache writes for unindexed stream patches', async () => {
    const transport = gatedIncrementalTransport(
      {
        users: [
          { __typename: 'User', id: 'A', name: 'Alice' },
          { __typename: 'User', id: 'B', name: 'Bob' },
        ],
      },
      [
        {
          path: ['users'],
          items: [{ __typename: 'User', id: 'C', name: 'Cara' }],
          label: 'users',
          hasNext: true,
        },
        { path: ['users', 1], data: { bio: 'Bob bio' }, label: 'bio', hasNext: true },
        { path: ['users', 2], data: { bio: 'Cara bio' }, label: 'bio', hasNext: false },
      ],
    );
    const client = createClient({
      fetch: transport.fetch,
      keys: { User: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: usersDeferredArtifact, variables: {} });
    const run = store.send();
    await flush();

    client.cache.write({
      selection: usersSelection,
      data: { users: [{ __typename: 'User', id: 'B', name: 'Bob' }] },
      variables: {},
    });

    transport.release();
    await flush();
    transport.release();
    await flush();
    transport.release();
    await run;

    expect(client.cache.storage.get('User:B', 'bio')).toBe('Bob bio');
    expect(client.cache.storage.get('User:C', 'bio')).toBe('Cara bio');
    client.dispose();
  });

  it('applies a root-level deferred patch at [] even when the initial payload was empty {}', async () => {
    const transport = gatedIncrementalTransport({}, [
      {
        path: [],
        data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
        label: 'root',
        hasNext: false,
      },
    ]);
    const client = createClient({
      fetch: transport.fetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact: rootDeferredArtifact, variables: {} });
    const run = store.send();
    await flush();

    transport.release();
    await run;

    expect(client.cache.storage.get('Species:1', 'name')).toBe('Bulbasaur');
    expect(store.state.deferred).toEqual({ root: 'ready' });
    expect(store.state.data?.species).toEqual({ id: 1, name: 'Bulbasaur' });
    client.dispose();
  });
});

describe('incremental stream completeness, errors and premature EOF (FLM-152)', () => {
  async function sendMultipart<TData>(
    parts: readonly Record<string, unknown>[],
    artifact: Artifact<'query', TData>,
    variables: Record<string, unknown> = { id: 1 },
    keys: Readonly<Record<string, readonly string[]>> = { Species: ['id'] },
  ): Promise<{
    readonly client: Client;
    readonly state: QueryResult<TData>;
    readonly snapshots: readonly QueryResult<TData>[];
  }> {
    const body =
      parts
        .map(
          (part) =>
            `\r\n---\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(part)}`,
        )
        .join('') + '\r\n-----\r\n';
    const response = responseWith(body, 'multipart/mixed; boundary="-"');
    const client = createClient({
      fetch: async () =>
        readTransportResponse(response, () => {
          throw new Error('expected multipart');
        }),
      keys,
      defaultKeys: ['id'],
    });
    const store = client.observe({ artifact, variables });
    const snapshots: QueryResult<TData>[] = [];
    store.subscribe((result) => snapshots.push(result));
    await store.send();
    return { client, state: store.state, snapshots };
  }

  it('writes every patch when the final part carries multiple patches (hasNext: false)', async () => {
    const { client, state } = await sendMultipart(
      [
        {
          data: {
            users: [
              { __typename: 'User', id: 'A', name: 'Alice' },
              { __typename: 'User', id: 'B', name: 'Bob' },
            ],
          },
          hasNext: true,
        },
        {
          incremental: [
            { path: ['users', 0], data: { bio: 'Alice bio' }, label: 'bio' },
            { path: ['users', 1], data: { bio: 'Bob bio' }, label: 'bio' },
          ],
          hasNext: false,
        },
      ],
      usersDeferredArtifact,
      {},
      { User: ['id'] },
    );

    expect(client.cache.storage.get('User:A', 'bio')).toBe('Alice bio');
    expect(client.cache.storage.get('User:B', 'bio')).toBe('Bob bio');
    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ bio: 'ready' });
    expect(state.errors).toBeNull();
    client.dispose();
  });

  it('delivers completed[].errors from a later 2024 part and keeps the failed target pending', async () => {
    const { client, state } = await sendMultipart(
      [
        {
          data: { species: { __typename: 'Species', id: 1 } },
          pending: [{ id: '0', label: 'chain', path: ['species'] }],
          hasNext: true,
        },
        {
          completed: [{ id: '0', errors: [{ message: 'completed resolver failed' }] }],
          hasNext: false,
        },
      ],
      deferredArtifact,
    );

    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(state.errors?.some((err) => err.message === 'completed resolver failed')).toBe(true);
    client.dispose();
  });

  it('delivers part-level errors from a later part with no incremental entries', async () => {
    const { client, state } = await sendMultipart(
      [
        { data: { species: { __typename: 'Species', id: 1 } }, hasNext: true },
        { errors: [{ message: 'part-level stream failure' }], hasNext: false },
      ],
      deferredArtifact,
    );

    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(state.errors?.some((err) => err.message === 'part-level stream failure')).toBe(true);
    client.dispose();
  });

  it('reports a NetworkError and leaves undelivered targets pending when a stream ends without hasNext: false', async () => {
    const { client, state } = await sendMultipart(
      [{ data: { species: { __typename: 'Species', id: 1 } }, hasNext: true }],
      deferredArtifact,
    );

    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(state.errors?.some((err) => err instanceof NetworkError)).toBe(true);
    client.dispose();
  });

  it('reverts a previously delivered target back to pending when a later completed[] part reports errors', async () => {
    const { client, state } = await sendMultipart(
      [
        {
          data: { species: { __typename: 'Species', id: 1 } },
          pending: [{ id: '0', label: 'chain', path: ['species'] }],
          hasNext: true,
        },
        {
          incremental: [
            {
              id: '0',
              data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
            },
          ],
          hasNext: true,
        },
        {
          completed: [{ id: '0', errors: [{ message: 'late completion failure' }] }],
          hasNext: false,
        },
      ],
      deferredArtifact,
    );

    expect(state.hasNext).toBe(false);
    expect(state.deferred).toEqual({ chain: 'pending' });
    expect(state.errors?.some((err) => err.message === 'late completion failure')).toBe(true);
    client.dispose();
  });

  it('marks a delivered @stream target ready on an empty terminal { hasNext: false } part or same-part completed[]', async () => {
    const emptyTerminal = await sendMultipart(
      [
        {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              moves: [{ __typename: 'Move', name: 'tackle' }],
            },
          },
          hasNext: true,
        },
        {
          incremental: [
            {
              path: ['species', 'moves', 1],
              items: [{ __typename: 'Move', name: 'ember' }],
              label: 'moves',
            },
          ],
          hasNext: true,
        },
        { hasNext: false },
      ],
      streamArtifact,
      { id: 1 },
      { Species: ['id'], Move: ['name'] },
    );
    expect(emptyTerminal.state.hasNext).toBe(false);
    expect(emptyTerminal.state.deferred).toEqual({ moves: 'ready' });
    expect(emptyTerminal.state.errors).toBeNull();
    emptyTerminal.client.dispose();

    const dualArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
      ...streamArtifact,
      name: 'StreamAndDeferDual',
      hash: 'stream-and-defer-dual',
      deferred: [
        ...(streamArtifact.deferred ?? []),
        { label: 'chain', path: ['species'], kind: 'fragment' },
      ],
      selection: {
        fields: {
          species: {
            ...streamArtifact.selection.fields!['species']!,
            selection: {
              fields: {
                ...streamArtifact.selection.fields!['species']!.selection!.fields,
                evolution_chain: {
                  ...evolutionChainSelection.fields!['evolution_chain']!,
                  defer: { label: 'chain', path: ['species'], kind: 'fragment' },
                },
              },
            },
          },
        },
      },
    };
    const samePart = await sendMultipart(
      [
        {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              moves: [{ __typename: 'Move', name: 'tackle' }],
            },
          },
          pending: [
            { id: '1', path: ['species', 'moves'] },
            { id: '2', label: 'chain', path: ['species'] },
          ],
          hasNext: true,
        },
        {
          incremental: [{ id: '1', items: [{ __typename: 'Move', name: 'ember' }], subPath: [1] }],
          completed: [{ id: '1' }],
          hasNext: true,
        },
        {
          incremental: [
            {
              id: '2',
              data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
            },
          ],
          completed: [{ id: '2' }],
          hasNext: false,
        },
      ],
      dualArtifact,
      { id: 1 },
      { Species: ['id'], Move: ['name'] },
    );
    expect(
      samePart.snapshots.some(
        (snapshot) =>
          snapshot.hasNext &&
          snapshot.deferred.moves === 'ready' &&
          snapshot.deferred.chain === 'pending',
      ),
    ).toBe(true);
    expect(samePart.state.hasNext).toBe(false);
    expect(samePart.state.deferred).toEqual({ moves: 'ready', chain: 'ready' });
    expect(samePart.state.errors).toBeNull();
    samePart.client.dispose();
  });

  it('keeps an undelivered fragment pending on a payload-less completed[] entry and preserves ready root fragments across part-level errors', async () => {
    const undelivered = await sendMultipart(
      [
        {
          data: { species: { __typename: 'Species', id: 1 } },
          pending: [{ id: '0', label: 'chain', path: ['species'] }],
          hasNext: true,
        },
        { completed: [{ id: '0' }], hasNext: false },
      ],
      deferredArtifact,
    );
    expect(undelivered.state.hasNext).toBe(false);
    expect(undelivered.state.deferred).toEqual({ chain: 'pending' });
    undelivered.client.dispose();

    const partError = await sendMultipart(
      [
        { data: {}, hasNext: true },
        {
          incremental: [
            {
              path: [],
              data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
              label: 'root',
            },
          ],
          hasNext: true,
        },
        { errors: [{ message: 'unrelated stream error' }], hasNext: false },
      ],
      rootDeferredArtifact,
      {},
    );
    expect(partError.state.hasNext).toBe(false);
    expect(partError.state.deferred).toEqual({ root: 'ready' });
    expect(partError.state.errors?.some((err) => err.message === 'unrelated stream error')).toBe(
      true,
    );
    partError.client.dispose();
  });
});
