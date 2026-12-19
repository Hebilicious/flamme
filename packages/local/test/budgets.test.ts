import { describe, expect, it } from 'vitest';

import { createLocalFirst, DEFAULT_KEY, type LocalQueryMaxAge } from '@flamme-graphql/local';
import {
  createClient,
  type Artifact,
  type TransportFn,
  type Variables,
} from '@flamme-graphql/runtime';

import {
  FAVORITE_FIELD,
  ID_FIELD,
  NAME_FIELD,
  toggleFavoriteArtifact,
} from './fixture/documents.js';
import { decodedSnapshot, recordingAdapter } from './helpers.js';

const KEYS = { Species: ['id'] } as const;

interface NameQueryData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

interface FavoriteQueryData {
  readonly species: { readonly id: number; readonly favorite: boolean } | null;
}

function speciesNameArtifact(
  name = 'SpeciesName',
): Artifact<'query', NameQueryData, { id: number }> {
  return {
    name,
    kind: 'query',
    hash: `hash-${name.toLowerCase()}`,
    raw: `query ${name}($id: Int!) { species(id: $id) { id name } }`,
    rootType: 'Query',
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: ID_FIELD,
              name: NAME_FIELD,
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

function speciesFavoriteArtifact(
  name = 'SpeciesFavorite',
): Artifact<'query', FavoriteQueryData, { id: number }> {
  return {
    name,
    kind: 'query',
    hash: `hash-${name.toLowerCase()}`,
    raw: `query ${name}($id: Int!) { species(id: $id) { id favorite } }`,
    rootType: 'Query',
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: ID_FIELD,
              favorite: FAVORITE_FIELD,
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

function makeSpeciesTransport(
  dataById: Readonly<Record<number, { readonly name: string; readonly favorite: boolean }>>,
): {
  readonly fetch: TransportFn;
  readonly calls: { readonly name: string; readonly variables: Variables }[];
} {
  const calls: { readonly name: string; readonly variables: Variables }[] = [];
  const fetch: TransportFn = async (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    const id = Number(request.variables['id'] ?? 1);
    const row = dataById[id] ?? { name: `Species-${id}`, favorite: false };
    if (request.artifact.kind === 'mutation') {
      return {
        data: {
          toggleFavorite: { species: { __typename: 'Species', id, favorite: !row.favorite } },
        },
      };
    }
    return {
      data: {
        species: {
          __typename: 'Species',
          id,
          name: row.name,
          favorite: row.favorite,
        },
      },
    };
  };
  return { fetch, calls };
}

function buildPair(options: {
  readonly adapter: ReturnType<typeof recordingAdapter>;
  readonly fetch: TransportFn;
  readonly now: () => number;
  readonly online?: () => boolean;
  readonly maxAge?: number;
  readonly queryMaxAge?: LocalQueryMaxAge;
  readonly maxBytes?: number;
  readonly user?: string | null;
}) {
  const local = createLocalFirst({
    adapter: options.adapter,
    key: DEFAULT_KEY,
    now: options.now,
    online: options.online ?? (() => true),
    events: null,
    locks: null,
    channel: null,
    persist: { delayMs: 0, maxDelayMs: 0 },
    ...(options.maxAge === undefined ? {} : { maxAge: options.maxAge }),
    ...(options.queryMaxAge === undefined ? {} : { queryMaxAge: options.queryMaxAge }),
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    ...(options.user === undefined ? {} : { user: options.user }),
  });
  const client = createClient({
    fetch: options.fetch,
    keys: KEYS,
    plugins: [local.plugin],
  });
  local.connect(client);
  return { client, local };
}

describe('FLM-12: maxAge persistence lifetimes', () => {
  it('measures global maxAge from fetch (not last read) and drops expired data on restore', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({ 1: { name: 'Bulbasaur', favorite: false } });
    const NameQuery = speciesNameArtifact();

    const first = buildPair({ adapter, fetch: net.fetch, now: () => time, maxAge: 10_000 });
    await first.local.restore();
    await first.client.query(NameQuery, { variables: { id: 1 } });
    await first.local.persist();

    time = 8_000;
    const warmRead = await first.client.query(NameQuery, { variables: { id: 1 } });
    expect(warmRead.data?.species?.name).toBe('Bulbasaur');
    expect(net.calls).toHaveLength(1);
    await first.local.persist();
    first.local.dispose();

    time = 12_000;
    const secondNet = makeSpeciesTransport({ 1: { name: 'Bulbasaur-Fresh', favorite: false } });
    const second = buildPair({ adapter, fetch: secondNet.fetch, now: () => time, maxAge: 10_000 });
    await second.local.restore();

    const afterRestore = second.client.readQuery(NameQuery, { id: 1 });
    expect(afterRestore.data).toBeNull();
    expect(afterRestore.partial).toBe(true);
    second.local.dispose();
  });

  it('expires per field under the longest-lived document that fetched each field', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({ 1: { name: 'Bulbasaur', favorite: true } });
    const ShortName = speciesNameArtifact('ShortName');
    const LongFavorite = speciesFavoriteArtifact('LongFavorite');

    const first = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => time,
      maxAge: 10_000,
      queryMaxAge: { LongFavorite: 60_000 },
    });
    await first.local.restore();
    await first.client.query(ShortName, { variables: { id: 1 } });
    await first.client.query(LongFavorite, { variables: { id: 1 } });
    await first.local.persist();
    first.local.dispose();

    time = 25_000;
    const secondNet = makeSpeciesTransport({ 1: { name: 'Fresh', favorite: false } });
    const second = buildPair({
      adapter,
      fetch: secondNet.fetch,
      now: () => time,
      maxAge: 10_000,
      queryMaxAge: { LongFavorite: 60_000 },
    });
    await second.local.restore();

    const favRead = second.client.readQuery(LongFavorite, { id: 1 });
    expect(favRead.partial).toBe(false);
    expect(favRead.data?.species).toEqual({ id: 1, favorite: true });

    const nameRead = second.client.readQuery(ShortName, { id: 1 });
    expect(nameRead.partial).toBe(true);
    expect(second.client.cache.storage.get('Species:1', 'name')).toBeUndefined();
    expect(second.client.cache.storage.get('Species:1', 'favorite')).toBe(true);
    second.local.dispose();

    time = 70_000;
    const third = buildPair({
      adapter,
      fetch: secondNet.fetch,
      now: () => time,
      maxAge: 10_000,
      queryMaxAge: { LongFavorite: 60_000 },
    });
    await third.local.restore();
    expect(third.client.readQuery(LongFavorite, { id: 1 }).data).toBeNull();
    third.local.dispose();
  });

  it('supports per-query persistMaxAge overrides on sendOptions', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({
      1: { name: 'Bulbasaur', favorite: false },
      2: { name: 'Ivysaur', favorite: false },
    });
    const NameQuery = speciesNameArtifact();

    const first = buildPair({ adapter, fetch: net.fetch, now: () => time, maxAge: 5_000 });
    await first.local.restore();
    await first.client.query(NameQuery, { variables: { id: 1 } });
    await first.client.query(NameQuery, {
      variables: { id: 2 },
      sendOptions: { persistMaxAge: 50_000 },
    });
    await first.local.persist();
    first.local.dispose();

    time = 10_000;
    const second = buildPair({ adapter, fetch: net.fetch, now: () => time, maxAge: 5_000 });
    await second.local.restore();
    expect(second.client.readQuery(NameQuery, { id: 1 }).data).toBeNull();
    expect(second.client.readQuery(NameQuery, { id: 2 }).data?.species?.name).toBe('Ivysaur');
    second.local.dispose();
  });
});

describe('FLM-12: maxBytes eviction budget and pending mutation guarantees', () => {
  it('evicts expired data first, then LRU documents, keeping records referenced by kept documents', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({
      1: { name: 'A'.repeat(120), favorite: true },
      2: { name: 'B'.repeat(120), favorite: false },
      3: { name: 'C'.repeat(120), favorite: false },
    });
    const NameQuery = speciesNameArtifact();
    const FavQuery = speciesFavoriteArtifact();

    const measureAdapter = recordingAdapter();
    const probe = buildPair({
      adapter: measureAdapter,
      fetch: net.fetch,
      now: () => time,
      maxAge: 60_000,
    });
    await probe.local.restore();
    await probe.client.query(NameQuery, { variables: { id: 1 } });
    await probe.client.query(FavQuery, { variables: { id: 1 } });
    await probe.client.query(NameQuery, { variables: { id: 2 } });
    await probe.local.persist();
    const budgetForTwo =
      new TextEncoder().encode(measureAdapter.read(DEFAULT_KEY) ?? '').byteLength + 30;
    probe.local.dispose();

    const first = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => time,
      maxAge: 60_000,
      maxBytes: budgetForTwo,
    });
    await first.local.restore();

    await first.client.query(NameQuery, { variables: { id: 1 } });
    await first.client.query(FavQuery, { variables: { id: 1 } });
    time = 2_000;
    await first.client.query(NameQuery, { variables: { id: 2 } });
    time = 3_000;
    await first.client.query(NameQuery, { variables: { id: 1 } });
    await first.client.query(FavQuery, { variables: { id: 1 } });
    time = 4_000;
    await first.client.query(NameQuery, { variables: { id: 3 } });
    await first.local.persist();

    const storedRaw = adapter.read(DEFAULT_KEY) ?? '';
    expect(new TextEncoder().encode(storedRaw).byteLength).toBeLessThanOrEqual(budgetForTwo);

    const restored = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => time,
      maxAge: 60_000,
      maxBytes: budgetForTwo,
    });
    await restored.local.restore();

    expect(restored.client.readQuery(NameQuery, { id: 2 }).data).toBeNull();
    expect(restored.client.readQuery(NameQuery, { id: 1 }).data?.species?.name).toBe(
      'A'.repeat(120),
    );
    expect(restored.client.readQuery(NameQuery, { id: 3 }).data?.species?.name).toBe(
      'C'.repeat(120),
    );
    first.local.dispose();
    restored.local.dispose();
  });

  it('a pending mutation survives eviction under maxBytes', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({
      1: { name: 'Alpha'.repeat(40), favorite: false },
      2: { name: 'Beta'.repeat(40), favorite: false },
    });
    const NameQuery = speciesNameArtifact();
    const Toggle = toggleFavoriteArtifact();

    const probeAdapter = recordingAdapter();
    const probe = buildPair({
      adapter: probeAdapter,
      fetch: net.fetch,
      now: () => time,
      online: () => false,
    });
    await probe.local.restore();
    await probe.local.mutate(Toggle, {
      variables: { id: 1 },
      optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
    });
    await probe.local.persist();
    const queueOnlyBytes = new TextEncoder().encode(
      probeAdapter.read(DEFAULT_KEY) ?? '',
    ).byteLength;
    probe.local.dispose();

    const tightBudget = queueOnlyBytes + 120;
    const first = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => time,
      online: () => false,
      maxBytes: tightBudget,
    });
    await first.local.restore();
    first.client.cache.write({
      selection: NameQuery.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Alpha'.repeat(40) } },
      variables: { id: 1 },
    });
    first.client.cache.write({
      selection: NameQuery.selection,
      data: { species: { __typename: 'Species', id: 2, name: 'Beta'.repeat(40) } },
      variables: { id: 2 },
    });

    const outcome = await first.local.mutate(Toggle, {
      variables: { id: 1 },
      optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
    });
    expect(outcome.status).toBe('queued');
    await first.local.persist();

    const raw = adapter.read(DEFAULT_KEY) ?? '';
    expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(tightBudget);
    const snapshot = decodedSnapshot(raw);
    expect(snapshot.queue).toHaveLength(1);
    expect(snapshot.queue[0]?.id).toBe(outcome.id);
    first.local.dispose();
  });

  it('fails mutate() before the optimistic write when a new pending mutation cannot fit in maxBytes', async () => {
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({ 1: { name: 'Bulbasaur', favorite: false } });
    const Toggle = toggleFavoriteArtifact();

    const pair = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => 1_000,
      online: () => false,
      maxBytes: 64,
    });
    await pair.local.restore();
    pair.client.cache.write({
      selection: speciesFavoriteArtifact().selection,
      data: { species: { __typename: 'Species', id: 1, favorite: false } },
      variables: { id: 1 },
    });

    await expect(
      pair.local.mutate(Toggle, {
        variables: { id: 1 },
        optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
      }),
    ).rejects.toThrow(/maxBytes/);

    expect(pair.local.queue).toHaveLength(0);
    expect(pair.client.cache.storage.layers).toHaveLength(1);
    expect(pair.client.cache.storage.get('Species:1', 'favorite')).toBe(false);
    pair.local.dispose();
  });

  it('keeps a single oversized response in memory without evicting existing stored documents', async () => {
    let time = 1_000;
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({
      1: { name: 'SmallOne', favorite: false },
      2: { name: 'X'.repeat(4_000), favorite: false },
    });
    const NameQuery = speciesNameArtifact();

    const pair = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => time,
      maxBytes: 1_500,
    });
    await pair.local.restore();

    await pair.client.query(NameQuery, { variables: { id: 1 } });
    await pair.local.persist();
    expect(adapter.read(DEFAULT_KEY)).toContain('SmallOne');

    time = 2_000;
    const large = await pair.client.query(NameQuery, { variables: { id: 2 } });
    expect(large.data?.species?.name).toBe('X'.repeat(4_000));
    await pair.local.persist();

    expect(pair.client.readQuery(NameQuery, { id: 2 }).data?.species?.name).toBe('X'.repeat(4_000));

    const persistedRaw = adapter.read(DEFAULT_KEY) ?? '';
    expect(new TextEncoder().encode(persistedRaw).byteLength).toBeLessThanOrEqual(1_500);
    expect(persistedRaw).toContain('SmallOne');
    expect(persistedRaw).not.toContain('X'.repeat(4_000));

    pair.local.dispose();
  });

  it('clears persistence metadata across setUser() so account B never paints account A data', async () => {
    const adapter = recordingAdapter();
    const net = makeSpeciesTransport({
      1: { name: 'AccountA-Secret', favorite: true },
      2: { name: 'AccountB-Data', favorite: false },
    });
    const NameQuery = speciesNameArtifact();

    const pair = buildPair({
      adapter,
      fetch: net.fetch,
      now: () => 1_000,
      user: 'alice',
      maxAge: 60_000,
    });
    await pair.local.restore();
    await pair.client.query(NameQuery, { variables: { id: 1 } });
    await pair.local.persist();

    await pair.local.setUser('bob');
    expect(pair.client.readQuery(NameQuery, { id: 1 }).data).toBeNull();
    expect(pair.client.cache.storage.get('Species:1', 'name')).toBeUndefined();
    pair.local.dispose();
  });
});
