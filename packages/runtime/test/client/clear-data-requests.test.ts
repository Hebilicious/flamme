/**
 * `Cache.clearData()` against requests in flight: every request captures the cache's data epoch
 * when it starts, and a payload of an earlier epoch never reaches the cache. This is the account
 * switch: an answer meant for the previous user must not land in the next user's cache.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  ClientDisposedError,
  type Artifact,
  type GraphQLResponseError,
  type QueryResult,
  type SubscribeFn,
  type TransportFn,
  type TransportResponse,
} from '../../src/index.js';
import { flush } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  SPECIES_1,
  infoArtifact,
  infoPayload,
  toggleFavoriteArtifact,
  togglePayload,
  type InfoData,
} from './fixture.js';

/** A transport whose answers the test releases one at a time, recording each request's signal. */
function heldTransport(): {
  readonly fetch: TransportFn;
  readonly signals: AbortSignal[];
  release(response: TransportResponse): void;
} {
  const pending: ((response: TransportResponse) => void)[] = [];
  const signals: AbortSignal[] = [];
  return {
    signals,
    fetch: (_request, signal) => {
      signals.push(signal);
      return new Promise<TransportResponse>((resolve) => {
        pending.push(resolve);
      });
    },
    release(response) {
      pending.shift()?.(response);
    },
  };
}

/** Whether the cache holds any field of `Species:1`. */
function holdsSpecies(client: ReturnType<typeof createClient>): boolean {
  return client.cache.storage.baseLayer().fields.has(SPECIES_1);
}

it.each([false, true])('discards a late mutation after disposal (joined=%s)', async (joined) => {
  const transport = heldTransport();
  const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  const send = () => client.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
  const pending = joined ? [send(), send()] : [send()];
  await flush();
  expect(transport.signals).toHaveLength(1);
  client.dispose();
  transport.release({ data: togglePayload(1, true) });
  await Promise.all(
    pending.map((result) => expect(result).rejects.toBeInstanceOf(ClientDisposedError)),
  );
  expect(holdsSpecies(client)).toBe(false);
});

describe('a request in flight across clearData()', () => {
  it('writes nothing when a query answers after the clear, and settles without an error', async () => {
    const transport = heldTransport();
    const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const pending = client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
    });
    await flush();

    client.cache.clearData();
    transport.release({ data: infoPayload({ name: 'Previous user' }) });
    const result = await pending;

    expect(holdsSpecies(client)).toBe(false);
    expect(result.errors).toBeNull();
    expect(result.fetching).toBe(false);
    expect(transport.signals[0]?.aborted).toBe(true);
    client.dispose();
  });

  it('writes normally for a request that starts after the clear', async () => {
    const transport = heldTransport();
    const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    client.cache.clearData();

    const pending = client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
    });
    await flush();
    transport.release({ data: infoPayload({ name: 'Next user' }) });
    const result = await pending;

    expect(holdsSpecies(client)).toBe(true);
    expect(result.data?.species).not.toBeNull();
    expect(transport.signals[0]?.aborted).toBe(false);
    client.dispose();
  });

  it.each([true, false])(
    'discards late mutation data after clear (optimistic=%s)',
    async (optimistic) => {
      const transport = heldTransport();
      const client = createClient({
        fetch: transport.fetch,
        keys: KEYS,
        defaultKeys: DEFAULT_KEYS,
      });
      const pending = client.mutate(toggleFavoriteArtifact(), {
        variables: { id: 1 },
        ...(optimistic ? { optimistic: togglePayload(1, true) } : {}),
      });
      await flush();

      client.cache.clearData();
      transport.release({ data: togglePayload(1, true) });
      const result = await pending;

      expect(holdsSpecies(client)).toBe(false);
      expect(result.data).toBeNull();
      expect(client.cache.storage.layers).toHaveLength(1);
      client.dispose();
    },
  );
});

/** A subscription transport that records every stream it opened and lets the test emit on one. */
function streams(): {
  readonly subscribe: SubscribeFn;
  readonly opened: { emit(value: TransportResponse): void; closed: boolean }[];
} {
  const opened: { emit(value: TransportResponse): void; closed: boolean }[] = [];
  return {
    opened,
    subscribe: (_request, handlers) => {
      const stream = { emit: handlers.next, closed: false };
      opened.push(stream);
      return () => {
        stream.closed = true;
      };
    },
  };
}

/** The `Info` document as a subscription. */
const subscriptionArtifact = (): Artifact<'subscription', InfoData> => ({
  ...infoArtifact(),
  name: 'InfoStream',
  kind: 'subscription',
  hash: 'subscription-hash',
  raw: 'subscription InfoStream { species { id } }',
  rootType: 'Subscription',
});

/** A transport that behaves like `fetch`: it rejects with an `AbortError` when its signal aborts. */
function abortableTransport(): { readonly fetch: TransportFn; calls(): number } {
  let calls = 0;
  return {
    fetch: (_request, signal) => {
      calls += 1;
      return new Promise<TransportResponse>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    },
    calls: () => calls,
  };
}

describe('mounted query stores across clearData()', () => {
  it('refetch a store that had loaded, and show the next user’s data', async () => {
    let calls = 0;
    const fetch: TransportFn = async () => {
      calls += 1;
      return { data: infoPayload({ name: `user-${calls}` }) };
    };
    const client = createClient({ fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const off = store.subscribe(() => undefined);
    await store.send();
    await flush();

    client.cache.clearData();
    await flush();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });

    expect(calls).toBe(2);
    expect(store.state.data?.species?.name).toBe('user-2');
    off();
    client.dispose();
  });

  it('load again when their first load was cut by the clear', async () => {
    const transport = abortableTransport();
    const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const off = store.subscribe(() => undefined);
    void store.send().catch(() => undefined);
    await flush();

    client.cache.clearData();
    await flush();

    expect(transport.calls()).toBe(2);
    expect(store.state.fetching).toBe(true);
    off();
    client.dispose();
  });

  it('settle a one-shot query the clear aborted, without an error and without hanging', async () => {
    const transport = abortableTransport();
    const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const pending = client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
    });
    await flush();

    client.cache.clearData();
    const result = await pending;

    expect(result.errors).toBeNull();
    expect(result.fetching).toBe(false);
    expect(holdsSpecies(client)).toBe(false);
    client.dispose();
  });

  it('clears retained data without refetching disabled query stores on clearData, markTypeStale, or refresh', async () => {
    let calls = 0;
    const fetch: TransportFn = async () => {
      calls += 1;
      return { data: infoPayload({ name: `user-${calls}` }) };
    };
    const client = createClient({ fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    let enabled = false;
    const store = client.observe({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
      enabled: () => enabled,
    });
    const off = store.subscribe(() => undefined);
    await flush();

    client.cache.write({
      selection: infoArtifact().selection,
      variables: INFO_VARIABLES,
      data: infoPayload({ name: 'cached-user' }),
    });
    client.flushNow();
    expect(store.state.data?.species?.name).toBe('cached-user');

    client.cache.markTypeStale('Species', { refetch: true });
    client.flushNow();
    await flush();
    expect(calls).toBe(0);
    expect(store.state.stale).toBe(true);

    client.cache.refresh(SPECIES_1, { refetch: true });
    client.flushNow();
    await flush();
    expect(calls).toBe(0);

    client.cache.clearData();
    await flush();
    expect(calls).toBe(0);
    expect(store.state.data).toBeNull();

    client.cache.write({
      selection: infoArtifact().selection,
      variables: INFO_VARIABLES,
      data: infoPayload({ name: 'post-clear-cached-user' }),
    });
    client.flushNow();
    expect(calls).toBe(0);
    expect(store.state.data?.species?.name).toBe('post-clear-cached-user');

    enabled = true;
    let resolveRefetch!: () => void;
    const refetched = new Promise<void>((resolve) => {
      resolveRefetch = resolve;
    });
    const offWatch = store.subscribe((next) => {
      if (next.data?.species?.name === 'user-1') {
        resolveRefetch();
      }
    });
    client.cache.clearData();
    await refetched;
    offWatch();
    expect(calls).toBe(1);
    expect(store.state.data?.species?.name).toBe('user-1');

    enabled = false;
    client.cache.clearData();
    await flush();
    expect(calls).toBe(1);
    expect(store.state.data).toBeNull();

    off();
    client.dispose();
  });
});

describe('a subscription open across clearData()', () => {
  it('restarts under the new epoch, drops what the old stream still delivers, and writes what the new one does', async () => {
    const transport = streams();
    const client = createClient({
      fetch: () => Promise.resolve({ data: null }),
      subscribe: transport.subscribe,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });
    const seen: QueryResult<InfoData>[] = [];
    const off = client.subscribe(
      subscriptionArtifact(),
      { variables: INFO_VARIABLES },
      { next: (result) => seen.push(result) },
    );
    await flush();
    expect(transport.opened).toHaveLength(1);

    client.cache.clearData();
    expect(transport.opened[0]?.closed).toBe(true);
    expect(transport.opened).toHaveLength(2);

    transport.opened[0]?.emit({ data: infoPayload({ name: 'Previous user' }) });
    await flush();
    expect(holdsSpecies(client)).toBe(false);

    transport.opened[1]?.emit({ data: infoPayload({ name: 'Next user' }) });
    await flush();
    expect(holdsSpecies(client)).toBe(true);
    const errors: readonly GraphQLResponseError[] | null | undefined = seen.at(-1)?.errors;
    expect(errors ?? null).toBeNull();

    off();
    expect(transport.opened[1]?.closed).toBe(true);
    client.dispose();
  });
});
