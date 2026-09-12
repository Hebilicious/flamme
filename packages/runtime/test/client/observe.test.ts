/**
 * Behaviour 1 (`observe` + the subscribe/setup lifecycle) and behaviour 6 (`setup: true`).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  type Client,
  type DocumentStore,
  type QueryResult,
} from '../../src/index.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  ROOT,
  infoArtifact,
  infoPayload,
  infoSelection,
  type InfoData,
} from './fixture.js';

function observe(): { client: Client; mock: MockTransport; store: DocumentStore<InfoData> } {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
  return { client, mock, store };
}

describe('behaviour 1 — observe creates a DocumentStore; the cache subscription follows the subscribers', () => {
  it('does not send anything when observing', () => {
    const { client, mock, store } = observe();
    expect(store.state.fetching).toBe(true);
    expect(store.state.data).toBeNull();
    expect(store.state.variables).toEqual(INFO_VARIABLES);
    expect(mock.requests).toHaveLength(0);
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('installs exactly one cache subscription on the first subscriber and removes it on the last unsubscribe', async () => {
    const { client, store } = observe();
    const listener = vi.fn<(value: QueryResult) => void>();

    expect(client.cache.subscriptions.size).toBe(0);
    const atSubscribe = store.state;
    const off = store.subscribe(listener);

    // the first subscriber gets the current state synchronously (§5.3)
    expect(listener).toHaveBeenCalled();
    expect(listener.mock.calls[0]?.[0]).toBe(atSubscribe);
    expect(store.subscriberCount).toBe(1);

    await flush();
    expect(client.cache.subscriptions.size).toBe(1);
    // the setup pass installed the initial state without a request
    expect(listener.mock.calls.at(-1)?.[0]?.fetching).toBe(false);

    // a second subscriber shares the one cache subscription
    const off2 = store.subscribe(() => {});
    await flush();
    expect(client.cache.subscriptions.size).toBe(1);
    expect(store.subscriberCount).toBe(2);

    off2();
    expect(store.subscriberCount).toBe(1);
    expect(client.cache.subscriptions.size).toBe(1);

    off();
    expect(store.subscriberCount).toBe(0);
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('restarts the store when a later subscribe arrives', async () => {
    const { client, store } = observe();
    const off = store.subscribe(() => {});
    await flush();
    expect(client.cache.subscriptions.size).toBe(1);
    off();
    expect(client.cache.subscriptions.size).toBe(0);

    store.subscribe(() => {});
    await flush();
    expect(client.cache.subscriptions.size).toBe(1);
  });

  it('notifies a subscriber when a cache write touches the document', async () => {
    const { client, store } = observe();
    const listener = vi.fn<(value: QueryResult) => void>();
    store.subscribe(listener);
    await flush();

    client.cache.write({ selection: infoSelection, parent: ROOT, data: infoPayload(), variables: INFO_VARIABLES });
    client.flushNow();

    expect(listener.mock.calls.length).toBeGreaterThan(1);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
  });
});

describe('behaviour 6 — setup: true installs the subscription and the initial state without a request', () => {
  it('seeds the store from the cache and installs the cache subscription', async () => {
    const { client, mock, store } = observe();
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });

    const result = await store.send({ setup: true });

    expect(mock.requests).toHaveLength(0);
    expect(client.cache.subscriptions.size).toBe(1);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    expect(result.fetching).toBe(false);
    expect(result.source).toBe('cache');
    expect(store.state.data?.species?.id).toBe(1);
  });

  it('keeps the seeded state live: a later cache write updates the store', async () => {
    const { client, store } = observe();
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });
    await store.send({ setup: true });

    const listener = vi.fn<(value: QueryResult) => void>();
    store.subscribe(listener);
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload({ favorite: true }),
      variables: INFO_VARIABLES,
    });
    client.flushNow();

    expect(store.state.data?.species?.favorite).toBe(true);
  });

  it('installs the subscription without a subscriber and without a fetch', async () => {
    const { client, mock } = observe();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    await store.send({ setup: true });
    expect(client.cache.subscriptions.size).toBe(1);
    expect(mock.requests).toHaveLength(0);
  });
});
