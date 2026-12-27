/**
 * Behaviour 2 — the four cache policies and the precedence between `send({ policy })`,
 * `artifact.policy` and `config.cachePolicy` (§5.5, §7.8).
 */
import { describe, expect, it } from 'vitest';

import { createClient, type Cache, type Client } from '../../src/index.js';
import { firstMoveName } from './support.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  ROOT,
  SPECIES_1,
  infoArtifact,
  infoArtifactWithoutPolicy,
  infoPayload,
  infoSelection,
  type InfoData,
} from './fixture.js';

interface Seeded {
  readonly client: Client;
  readonly mock: MockTransport;
  readonly cache: Cache;
}

/** A client whose cache already holds the fixture document. */
function seeded(options: { readonly cachePolicy?: 'CacheOrNetwork' | 'NetworkOnly' } = {}): Seeded {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
    ...(options.cachePolicy === undefined ? {} : { cachePolicy: options.cachePolicy }),
  });
  client.cache.write({
    selection: infoSelection,
    parent: ROOT,
    data: infoPayload(),
    variables: INFO_VARIABLES,
  });
  return { client, mock, cache: client.cache };
}

describe('behaviour 2 — the cache policies', () => {
  it('preserves plugin results on a complete one-shot cache hit', async () => {
    const { cache, mock } = seeded();
    const { enableLoadingState: _loading, ...artifact } = infoArtifact();
    const client = createClient({
      cache,
      fetch: mock.fetch,
      plugins: [
        {
          name: 'origin',
          end: (ctx) => ctx.commit({ extensions: { origin: ctx.result.source } }),
        },
      ],
    });
    const result = await client.query(artifact, { variables: INFO_VARIABLES });
    expect(result.extensions).toEqual({ origin: 'cache' });
    expect(result.data?.species?.name).toBe('Bulbasaur');
  });

  it('discards a pending one-shot cache hit when the account changes', async () => {
    const { client, mock } = seeded();
    const { enableLoadingState: _loading, ...artifact } = infoArtifact();
    const pending = client.query(artifact, { variables: INFO_VARIABLES });
    client.cache.clearData();
    expect((await pending).data).toBeNull();
    expect(mock.requests).toHaveLength(0);
  });

  it('CacheOnly never fetches and reports a miss as partial with the CacheMiss marker', async () => {
    const mock = createMockTransport();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'CacheOnly' });

    expect(mock.requests).toHaveLength(0);
    expect(result.data).toBeNull();
    expect(result.partial).toBe(true);
    expect(result.fetching).toBe(false);
    expect(result.source).toBe('cache');
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.message).toBe('CacheMiss');
    expect(result.errors?.[0]).not.toBeInstanceOf(Error);
  });

  it('CacheOnly serves a complete cached entry with no errors', async () => {
    const { client, mock } = seeded();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'CacheOnly' });

    expect(mock.requests).toHaveLength(0);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.errors).toBeNull();
    expect(result.partial).toBe(false);
    expect(result.source).toBe('cache');
  });

  it('NetworkOnly skips the cached value and always fetches', async () => {
    const { client, mock } = seeded();
    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'network-move' }) }));
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });

    expect(mock.requests).toHaveLength(1);
    expect(result.source).toBe('network');
    expect(result.fetching).toBe(false);
    expect(firstMoveName(result.data)).toBe('network-move');
  });

  it('CacheOrNetwork returns cached data with fetching: false and does not fetch on a complete hit', async () => {
    const { client, mock } = seeded();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'CacheOrNetwork' });

    expect(mock.requests).toHaveLength(0);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.fetching).toBe(false);
    expect(result.source).toBe('cache');
    expect(result.stale).toBe(false);
  });

  it('CacheOrNetwork fetches on a miss', async () => {
    const mock = createMockTransport();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES });

    expect(mock.requests).toHaveLength(1);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.source).toBe('network');
  });

  it('CacheOrNetwork fetches when the cached entry is stale', async () => {
    const { client, mock, cache } = seeded();
    cache.markRecordStale(SPECIES_1);
    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'refetched' }) }));

    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const result = await store.send({ variables: INFO_VARIABLES });

    expect(mock.requests).toHaveLength(1);
    expect(firstMoveName(result.data)).toBe('refetched');
    expect(result.stale).toBe(false);
  });

  it('CacheAndNetwork delivers the cache value first and keeps updating when the network lands', async () => {
    const { client, mock } = seeded();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'CacheAndNetwork' });

    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.source).toBe('cache');
    expect(store.state.fetching).toBe(true);
    await flush();
    expect(mock.inFlight).toBe(1);

    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'network-move' }) }));
    await flush();

    expect(store.state.source).toBe('network');
    expect(store.state.fetching).toBe(false);
    expect(firstMoveName(store.state.data)).toBe('network-move');
  });

  it('imperative client.query awaits network settlement under CacheAndNetwork on miss and hit', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      cachePolicy: 'CacheAndNetwork',
    });

    const first = client.query<InfoData>(infoArtifactWithoutPolicy(), {
      variables: INFO_VARIABLES,
    });
    await flush();
    expect(mock.inFlight).toBe(1);
    expect(mock.aborted).toBe(0);
    mock.respond('Info', { data: infoPayload({ moveName: 'fresh-1' }) });

    const firstResult = await first;
    expect(mock.aborted).toBe(0);
    expect(firstResult.source).toBe('network');
    expect(firstResult.fetching).toBe(false);
    expect(firstResult.errors).toBeNull();
    expect(firstMoveName(firstResult.data)).toBe('fresh-1');

    const second = client.query<InfoData>(infoArtifactWithoutPolicy(), {
      variables: INFO_VARIABLES,
    });
    await flush();
    expect(mock.inFlight).toBe(1);
    mock.respond('Info', { data: infoPayload({ moveName: 'fresh-2' }) });

    const secondResult = await second;
    expect(mock.aborted).toBe(0);
    expect(secondResult.source).toBe('network');
    expect(secondResult.fetching).toBe(false);
    expect(firstMoveName(secondResult.data)).toBe('fresh-2');
  });

  it('imperative client.query surfaces GraphQL errors under CacheAndNetwork instead of dropping them', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      cachePolicy: 'CacheAndNetwork',
      throwOnError: false,
    });

    const pending = client.query<InfoData>(infoArtifactWithoutPolicy(), {
      variables: INFO_VARIABLES,
    });
    await flush();
    mock.respond('Info', { data: null, errors: [{ message: 'Denied' }] });

    const result = await pending;
    expect(mock.aborted).toBe(0);
    expect(result.data).toBeNull();
    expect(result.errors).toEqual([{ message: 'Denied' }]);
    expect(result.fetching).toBe(false);
    expect(result.source).toBe('network');
  });

  it('config.enabled: false disables fetching for every policy', async () => {
    const mock = createMockTransport();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      enabled: false,
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });

    expect(mock.requests).toHaveLength(0);
    expect(result.data).toBeNull();
    expect(result.fetching).toBe(false);
  });
});

describe('behaviour 2 — policy precedence: send({ policy }) > artifact.policy > config.cachePolicy', () => {
  it('the artifact policy wins over config.cachePolicy', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      cachePolicy: 'NetworkOnly',
    });
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES });

    expect(mock.requests).toHaveLength(0);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.source).toBe('cache');
  });

  it('send({ policy }) wins over the artifact policy', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });
    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'forced' }) }));
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });

    const result = await store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });

    expect(mock.requests).toHaveLength(1);
    expect(firstMoveName(result.data)).toBe('forced');
  });

  it('config.cachePolicy is the fallback for an artifact that carries no policy', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      cachePolicy: 'NetworkOnly',
    });
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });
    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'from-network' }) }));
    const store = client.observe<InfoData>({
      artifact: infoArtifactWithoutPolicy(),
      variables: INFO_VARIABLES,
    });

    const result = await store.send({ variables: INFO_VARIABLES });

    expect(mock.requests).toHaveLength(1);
    expect(firstMoveName(result.data)).toBe('from-network');
  });
});
