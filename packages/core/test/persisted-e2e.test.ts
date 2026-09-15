/**
 * Deliverable A3: the manifest, registered server-side, resolves a persisted
 * request end to end.
 *
 * The project under test is the PoC fixture (`packages/core/test/fixtures.ts`), compiled
 * through the shared harness: its schema is the Pokedex SDL read from `apps/**` read-only,
 * so nothing under `apps/` is touched. The fake endpoint is a real APQ server: it registers
 * operations by id from the committed manifest and, when a document arrives, registers it by
 * hashing the bytes it received. That is exactly the server-side rule the chosen id rule has
 * to agree with.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Client, createFetchTransport, type Artifact, type FetchLike } from '@flamme/runtime';

import { hashDocument } from '../src/hash.js';
import {
  FAVORITES_QUERY,
  FAVORITE_PREVIEW_FRAGMENT,
  INFO_QUERY,
  MOVE_DISPLAY_FRAGMENT,
  SPECIES_PREVIEW_FRAGMENT,
  SPRITE_INFO_FRAGMENT,
  TOGGLE_FAVORITE_MUTATION,
  readFixtureSchema,
} from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';
import type { FlammeConfig } from '../src/config.js';
import type { IrDocument } from '../src/ir.js';

/** The committed manifest's file name, relative to the generated directory. */
const PERSISTED_FILE = 'persisted.json';

/** The PoC documents, as `createPocProject` writes them (the fragments as `.gql` files). */
async function pocFiles(): Promise<Record<string, string>> {
  return {
    'schema.graphql': await readFixtureSchema(),
    'src/routes/[[id]]/+page.gql': INFO_QUERY,
    'src/routes/+layout.gql': FAVORITES_QUERY,
    'src/mutations/ToggleFavorite.ts': `import { graphql } from '$flamme'\n\nexport const ToggleFavorite = graphql\`${TOGGLE_FAVORITE_MUTATION}\`\n`,
    'src/components/SpriteInfo.gql': SPRITE_INFO_FRAGMENT,
    'src/components/SpeciesPreview.gql': SPECIES_PREVIEW_FRAGMENT,
    'src/components/MoveDisplay.gql': MOVE_DISPLAY_FRAGMENT,
    'src/components/FavoritePreview.gql': FAVORITE_PREVIEW_FRAGMENT,
  };
}

/** The PoC config: the one `createPocProject` resolves. */
const POC_CONFIG: FlammeConfig = {
  url: '/graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  types: { SpeciesMove: { keys: ['name'] } },
};

/** The committed manifest, as the server reads it. */
interface Manifest {
  readonly format: string;
  readonly version: number;
  readonly idRule: string;
  readonly operations: readonly {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly body: string;
  }[];
}

/** The payload shape the `Favorites` document reads (the PoC fixture's C.2 document). */
function favoritesPayload(): Record<string, unknown> {
  return {
    favorites: [
      {
        __typename: 'Species',
        id: 1,
        pokedexNumber: 1,
        name: 'Bulbasaur',
        sprites: { __typename: 'SpeciesSprites', front: 'front_default' },
      },
    ],
  };
}

/** The object view of a parsed JSON value; `{}` for anything else. */
function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** The committed manifest, read without asserting a cast on `any`. */
function jsonManifest(text: string): Manifest {
  const record = recordOf(JSON.parse(text) as unknown);
  const operations: Manifest['operations'][number][] = [];
  const list = record['operations'];
  if (Array.isArray(list)) {
    for (const entry of list) {
      const item = recordOf(entry);
      const { id, name, type, body } = item;
      if (
        typeof id === 'string' &&
        typeof name === 'string' &&
        typeof type === 'string' &&
        typeof body === 'string'
      ) {
        operations.push({ id, name, type, body });
      }
    }
  }
  return {
    format: typeof record['format'] === 'string' ? record['format'] : '',
    version: typeof record['version'] === 'number' ? record['version'] : 0,
    idRule: typeof record['idRule'] === 'string' ? record['idRule'] : '',
    operations,
  };
}

/** A JSON GraphQL answer. */
function answer(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** An APQ endpoint over a manifest registry, recording every body it receives. */
function apqServer(manifest: Manifest): {
  readonly fetch: FetchLike;
  readonly calls: readonly { readonly body: Record<string, unknown> }[];
  readonly registered: Map<string, string>;
} {
  const registered = new Map(manifest.operations.map((entry) => [entry.id, entry.body]));
  const calls: { readonly body: Record<string, unknown> }[] = [];
  const fetch: FetchLike = (_input, init) => {
    const raw = typeof init.body === 'string' ? init.body : '';
    const body = recordOf(JSON.parse(raw) as unknown);
    calls.push({ body });
    const document = body['query'];
    if (typeof document === 'string') {
      // The server's own registration rule: hash what it received.
      registered.set(hashDocument(document), document);
      return Promise.resolve(answer({ data: favoritesPayload() }));
    }
    const hash = recordOf(recordOf(body['extensions'])['persistedQuery'])['sha256Hash'];
    if (typeof hash !== 'string' || !registered.has(hash)) {
      return Promise.resolve(answer({ errors: [{ message: 'PersistedQueryNotFound' }] }));
    }
    return Promise.resolve(answer({ data: favoritesPayload() }));
  };
  return { fetch, calls, registered };
}

/** The runtime artifact the emitter would write for `document`, as plain data. */
function runtimeArtifact(document: IrDocument): Artifact<'query', Record<string, unknown>> {
  return {
    name: document.name,
    kind: 'query',
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    input: document.input,
    stripVariables: [],
    pluginData: document.pluginData,
    ...(document.refetch === undefined ? {} : { refetch: document.refetch }),
    ...(document.policy === undefined ? {} : { policy: document.policy }),
    ...(document.partial === undefined ? {} : { partial: document.partial }),
  };
}

describe('a persisted request against a manifest-registered endpoint', () => {
  let compiled: CompiledFixture;
  let favorites: IrDocument;
  let manifest: Manifest;

  beforeAll(async () => {
    compiled = await compileFixture(await pocFiles(), POC_CONFIG, {
      prefix: 'flamme-persisted-e2e-',
      generate: { persisted: true },
    });
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    if (errors.length > 0) {
      throw new Error(`the fixture did not compile: ${JSON.stringify(errors)}`);
    }
    manifest = jsonManifest(compiled.file(PERSISTED_FILE));
    const found = compiled.documents.find((entry) => entry.name === 'Favorites');
    if (found === undefined) {
      throw new Error(`the Favorites document did not compile: ${JSON.stringify(compiled.diagnostics)}`);
    }
    favorites = found;
  });

  afterAll(async () => {
    await compiled.dispose();
  });

  it('resolves through the manifest id and the not-found retry', async () => {
    const server = apqServer(manifest);
    // A freshly deployed endpoint that has not loaded the manifest yet: the id
    // is unknown, so the server answers with the APQ miss.
    server.registered.clear();
    const client = new Client({
      fetch: createFetchTransport({ url: '/graphql', fetch: server.fetch }),
      persistedQueries: true,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });

    const result = await client.query(runtimeArtifact(favorites), { variables: {} });

    expect(result.data?.['favorites']).toHaveLength(1);
    // Two requests: the id alone, then the document after the miss.
    expect(server.calls).toHaveLength(2);
    expect('query' in (server.calls[0]?.body ?? {})).toBe(false);
    expect(server.calls[1]?.body['query']).toBe(favorites.raw);
    // The server hashed the document it received and got the manifest id.
    expect(server.registered.has(favorites.hash)).toBe(true);
    expect(server.registered.get(favorites.hash)).toBe(favorites.raw);
    // And that id is the one the manifest committed.
    expect(manifest.operations.find((entry) => entry.name === 'Favorites')?.id).toBe(favorites.hash);
  });

  it('never sends the document when the endpoint knows the id', async () => {
    const server = apqServer(manifest);
    const client = new Client({
      fetch: createFetchTransport({ url: '/graphql', fetch: server.fetch }),
      persistedQueries: true,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    // Warm the endpoint the way a deploy does: from the committed manifest, with
    // no client involvement at all.
    const artifact = runtimeArtifact(favorites);
    expect(server.registered.get(artifact.hash)).toBe(artifact.raw);

    const result = await client.query(artifact, { variables: {} });

    expect(result.data?.['favorites']).toHaveLength(1);
    expect(server.calls).toHaveLength(1);
    const body: Readonly<Record<string, unknown>> = server.calls[0]?.body ?? {};
    expect('query' in body).toBe(false);
    expect(JSON.stringify(body)).not.toContain('fragment FavoritePreview');
  });

  it('registers every operation of the compiled project, fragments excluded', () => {
    expect(manifest.format).toBe('flamme-persisted-query-manifest');
    expect(manifest.idRule).toBe('sha256(raw)');
    expect(manifest.operations.map((entry) => entry.name).toSorted()).toEqual([
      'Favorites',
      'Info',
      'ToggleFavorite',
    ]);
    for (const entry of manifest.operations) {
      expect(hashDocument(entry.body)).toBe(entry.id);
    }
  });
});
