/**
 * External non-GraphQL subscription feeds via `SubscribeFn` + `createSubscriptionRouter`,
 * `Client.subscribe` disposal, and `subscriptionPlugin` `clearData()` epoch isolation (§5.1, §8.6).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  NetworkError,
  SubscriptionTransportError,
  createClient,
  createSubscriptionRouter,
  type Artifact,
  type FieldSpec,
  type SubscribeFn,
  type SubscriptionTransport,
  type TransportRequest,
  type TransportResponse,
} from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';

interface TickerView {
  readonly __typename: 'TickerView';
  readonly ticker: string;
  readonly priceCents: number;
  readonly character: string;
}

interface TapeEntry {
  readonly __typename: 'LiveTapeEntry';
  readonly id: string;
  readonly ticker: string;
  readonly priceCents: number;
}

interface MarketQueryData {
  readonly market: {
    readonly __typename: 'MarketOutput';
    readonly id: string;
    readonly activeTradersCount: number;
    readonly tickers: readonly TickerView[];
    readonly ledger: readonly TapeEntry[];
  };
}

interface MarketStreamData {
  readonly marketStream: {
    readonly __typename: 'MarketOutput';
    readonly id: string;
    readonly activeTradersCount: number;
    readonly updates: readonly Pick<TickerView, '__typename' | 'ticker' | 'priceCents'>[];
    readonly ledger: readonly TapeEntry[];
  };
}

const MARKET_KEYS = {
  TickerView: ['ticker'],
  LiveTapeEntry: ['id'],
  MarketOutput: ['id'],
} as const;

function scalar(type: string, keyRaw: string): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true };
}

const marketQueryArtifact = (): Artifact<'query', MarketQueryData> => ({
  name: 'MarketSnapshot',
  kind: 'query',
  hash: 'market-snapshot-hash',
  raw: 'query MarketSnapshot { market { id activeTradersCount tickers { ticker priceCents character } ledger { id ticker priceCents } } }',
  rootType: 'Query',
  policy: 'CacheOrNetwork',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      market: {
        type: 'MarketOutput',
        modifiers: 'MarketOutput!',
        keyRaw: 'market',
        visible: true,
        selection: {
          fields: {
            id: scalar('ID', 'id'),
            activeTradersCount: scalar('Int', 'activeTradersCount'),
            tickers: {
              type: 'TickerView',
              modifiers: '[TickerView!]!',
              keyRaw: 'tickers',
              visible: true,
              selection: {
                fields: {
                  ticker: scalar('String', 'ticker'),
                  priceCents: scalar('Int', 'priceCents'),
                  character: scalar('String', 'character'),
                },
              },
            },
            ledger: {
              type: 'LiveTapeEntry',
              modifiers: '[LiveTapeEntry!]!',
              keyRaw: 'ledger',
              visible: true,
              list: { name: 'LiveTape', connection: false, type: 'LiveTapeEntry' },
              selection: {
                fields: {
                  id: scalar('ID', 'id'),
                  ticker: scalar('String', 'ticker'),
                  priceCents: scalar('Int', 'priceCents'),
                },
              },
            },
          },
        },
      },
    },
  },
});

const marketStreamArtifact = (): Artifact<'subscription', MarketStreamData> => ({
  name: 'MarketStream',
  kind: 'subscription',
  hash: 'market-stream-hash',
  raw: 'subscription MarketStream { marketStream { id activeTradersCount updates { ticker priceCents } ledger { id ticker priceCents ...LiveTape_insert @prepend } } }',
  rootType: 'Subscription',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      marketStream: {
        type: 'MarketOutput',
        modifiers: 'MarketOutput!',
        keyRaw: 'marketStream',
        visible: true,
        selection: {
          fields: {
            id: scalar('ID', 'id'),
            activeTradersCount: scalar('Int', 'activeTradersCount'),
            updates: {
              type: 'TickerView',
              modifiers: '[TickerView!]!',
              keyRaw: 'updates',
              visible: true,
              selection: {
                fields: {
                  ticker: scalar('String', 'ticker'),
                  priceCents: scalar('Int', 'priceCents'),
                },
              },
            },
            ledger: {
              type: 'LiveTapeEntry',
              modifiers: '[LiveTapeEntry!]!',
              keyRaw: 'ledger',
              visible: true,
              operations: [{ action: 'insert', position: 'first', list: 'LiveTape' }],
              selection: {
                fields: {
                  id: scalar('ID', 'id'),
                  ticker: scalar('String', 'ticker'),
                  priceCents: scalar('Int', 'priceCents'),
                },
              },
            },
          },
        },
      },
    },
  },
});

const alertsSubscriptionArtifact = (
  name = 'AlertsStream',
): Artifact<'subscription', { readonly alerts: readonly { readonly id: string }[] }> => ({
  name,
  kind: 'subscription',
  hash: `${name}-hash`,
  raw: `subscription ${name} { alerts { id } }`,
  rootType: 'Subscription',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      alerts: {
        type: 'Alert',
        modifiers: '[Alert!]!',
        keyRaw: 'alerts',
        visible: true,
        selection: {
          fields: {
            id: scalar('ID', 'id'),
          },
        },
      },
    },
  },
});

interface FakeChildTransport {
  readonly transport: SubscriptionTransport;
  readonly opens: {
    readonly request: TransportRequest;
    readonly handlers: Parameters<SubscribeFn>[1];
    closed: boolean;
  }[];
  readonly disposeCalls: number;
  setConnected(value: boolean): void;
}

function createFakeChildTransport(): FakeChildTransport {
  const opens: FakeChildTransport['opens'] = [];
  let disposed = false;
  let connected = false;
  let disposeCalls = 0;

  const transport = (
    request: TransportRequest,
    handlers: Parameters<SubscribeFn>[1],
  ): (() => void) => {
    if (disposed) {
      handlers.error(new NetworkError('child transport disposed'));
      return () => undefined;
    }
    const entry = { request, handlers, closed: false };
    opens.push(entry);
    sync();
    return () => {
      entry.closed = true;
      sync();
    };
  };

  function sync(): void {
    transport.disposed = disposed;
    transport.connected = connected;
    transport.active = opens.filter((entry) => !entry.closed).length;
  }

  transport.dispose = (): void => {
    disposeCalls += 1;
    if (disposed) {
      return;
    }
    disposed = true;
    connected = false;
    for (const entry of opens) {
      if (!entry.closed) {
        entry.closed = true;
        entry.handlers.complete();
      }
    }
    sync();
  };
  transport.disposed = false;
  transport.connected = false;
  transport.active = 0;

  return {
    transport,
    opens,
    get disposeCalls(): number {
      return disposeCalls;
    },
    setConnected(value: boolean): void {
      connected = value;
      sync();
    },
  };
}

describe('createSubscriptionRouter and external subscription feeds', () => {
  it('merges partial entity updates and @list prepends from a custom SubscribeFn with zero query refetches', async () => {
    const mock = createMockTransport();
    mock.respond('MarketSnapshot', () => ({
      data: {
        market: {
          __typename: 'MarketOutput',
          id: 'global',
          activeTradersCount: 12,
          tickers: [
            { __typename: 'TickerView', ticker: 'IRON', priceCents: 1000, character: 'Tony Stark' },
            {
              __typename: 'TickerView',
              ticker: 'SPID',
              priceCents: 800,
              character: 'Peter Parker',
            },
          ],
          ledger: [
            { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON', priceCents: 1000 },
          ],
        },
      },
    }));

    const pushBox: { current: ((response: TransportResponse) => void) | null } = { current: null };
    let customCloses = 0;
    const customMarketFeed: SubscribeFn = (_request, handlers) => {
      pushBox.current = (response) => handlers.next(response);
      return () => {
        customCloses += 1;
      };
    };

    const fallback = createFakeChildTransport();
    const router = createSubscriptionRouter({
      routes: { MarketStream: customMarketFeed },
      fallback: fallback.transport,
    });

    const client = createClient({
      fetch: mock.fetch,
      subscribe: router,
      keys: MARKET_KEYS,
    });

    const queryStore = client.observe<MarketQueryData>({ artifact: marketQueryArtifact() });
    const querySnapshots: (MarketQueryData | null)[] = [];
    const stopQuery = queryStore.subscribe((result) => {
      querySnapshots.push(result.data);
    });
    await queryStore.send();
    expect(mock.requests).toHaveLength(1);

    const stopStream = client.subscribe(marketStreamArtifact());
    await flush();
    expect(router.active).toBe(1);
    expect(router.connected).toBe(true);
    expect(fallback.opens).toHaveLength(0);

    pushBox.current?.({
      data: {
        marketStream: {
          __typename: 'MarketOutput',
          id: 'global',
          activeTradersCount: 19,
          updates: [{ __typename: 'TickerView', ticker: 'IRON', priceCents: 1250 }],
          ledger: [
            { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'IRON', priceCents: 1250 },
          ],
        },
      },
    });
    client.flushNow();

    expect(mock.requests).toHaveLength(1);
    const latest = querySnapshots[querySnapshots.length - 1];
    expect(latest?.market.activeTradersCount).toBe(19);
    expect(latest?.market.tickers).toEqual([
      { ticker: 'IRON', priceCents: 1250, character: 'Tony Stark' },
      { ticker: 'SPID', priceCents: 800, character: 'Peter Parker' },
    ]);
    expect(latest?.market.ledger.map((entry) => entry.id)).toEqual(['trade-2', 'trade-1']);

    const stopAlerts = client.subscribe(alertsSubscriptionArtifact());
    await flush();
    expect(fallback.opens).toHaveLength(1);
    expect(fallback.opens[0]?.request.operationName).toBe('AlertsStream');

    stopAlerts();
    stopStream();
    stopQuery();
    expect(customCloses).toBe(1);
    expect(router.active).toBe(0);

    router.dispose();
    expect(fallback.disposeCalls).toBe(1);
    client.dispose();
  });

  it('reports SubscriptionTransportError (FLM3004) directly for unrouted operations and ignores prototype keys', async () => {
    const mock = createMockTransport();
    const router = createSubscriptionRouter({
      routes: {
        MarketStream: () => () => undefined,
      },
    });
    const client = createClient({
      fetch: mock.fetch,
      subscribe: router,
      throwOnError: false,
    });

    const unknownStore = client.observe({ artifact: alertsSubscriptionArtifact('UnknownFeed') });
    const unknownResult = await unknownStore.send();
    const unknownError = unknownResult.errors?.[0];
    expect(unknownError).toBeInstanceOf(SubscriptionTransportError);
    expect(unknownError?.message).toContain('UnknownFeed');

    const protoStore = client.observe({ artifact: alertsSubscriptionArtifact('toString') });
    const protoResult = await protoStore.send();
    const protoError = protoResult.errors?.[0];
    expect(protoError).toBeInstanceOf(SubscriptionTransportError);
    expect(protoError?.message).toContain('toString');

    router.dispose();
    client.dispose();
  });

  it('closes active Client.subscribe streams when client.dispose() runs and stops further updates', async () => {
    const mock = createMockTransport();
    const pushBox: { current: ((response: TransportResponse) => void) | null } = { current: null };
    let open = false;
    const received: unknown[] = [];
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (_request, handlers) => {
        open = true;
        pushBox.current = (response) => handlers.next(response);
        return () => {
          open = false;
        };
      },
    });

    client.subscribe(
      alertsSubscriptionArtifact(),
      {},
      {
        next: (result) => {
          if (result.data !== null) {
            received.push(result.data);
          }
        },
      },
    );
    await flush();
    expect(open).toBe(true);

    client.dispose();
    expect(open).toBe(false);

    pushBox.current?.({
      data: { alerts: [{ __typename: 'Alert', id: 'late' }] },
    });
    expect(received).toHaveLength(0);
  });

  it('releases plain route cleanup after synchronous or async terminal events and detaches completed client subscriptions', async () => {
    const mock = createMockTransport();
    let syncReleased = 0;
    let asyncReleased = 0;
    const completeBox: { current: (() => void) | null } = { current: null };

    const router = createSubscriptionRouter({
      routes: {
        SyncDone: (_req, handlers) => {
          handlers.complete();
          return () => {
            syncReleased += 1;
          };
        },
        AsyncDone: (_req, handlers) => {
          completeBox.current = () => handlers.complete();
          return () => {
            asyncReleased += 1;
          };
        },
      },
    });

    const client = createClient({ fetch: mock.fetch, subscribe: router });

    client.subscribe(alertsSubscriptionArtifact('SyncDone'));
    client.subscribe(alertsSubscriptionArtifact('AsyncDone'));
    await flush();
    expect(syncReleased).toBe(1);
    expect(router.active).toBe(1);

    completeBox.current?.();
    expect(asyncReleased).toBe(1);
    expect(router.active).toBe(0);

    client.dispose();
    expect(syncReleased).toBe(1);
    expect(asyncReleased).toBe(1);
    router.dispose();

    let missingClosed = 0;
    const noSubClient = createClient({ fetch: mock.fetch });
    noSubClient.subscribe(
      alertsSubscriptionArtifact('NoTransport'),
      {},
      {
        next: () => undefined,
        close: () => {
          missingClosed += 1;
        },
      },
    );
    await flush();
    expect(missingClosed).toBe(1);
    noSubClient.dispose();
    expect(missingClosed).toBe(1);
  });

  it('drops the first frame when a synchronous open hook calls clearData()', async () => {
    const mock = createMockTransport();
    let opens = 0;
    const artifact = alertsSubscriptionArtifact();
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (_req, handlers) => {
        opens += 1;
        if (opens === 1) {
          handlers.next({
            data: { alerts: [{ __typename: 'Alert', id: 'old-account' }] },
          });
        }
        return () => undefined;
      },
    });

    client.subscribe(
      artifact,
      {},
      {
        open: () => {
          client.cache.clearData();
        },
        next: () => undefined,
      },
    );
    await flush();

    expect(opens).toBe(2);
    expect(client.cache.read({ selection: artifact.selection }).data).toBeNull();
    client.dispose();
  });

  it('isolates clearData() restart close and reopen failures so other clear listeners still run', async () => {
    const mock = createMockTransport();
    let opens = 0;
    let failNextOpen = false;
    const artifact = alertsSubscriptionArtifact();

    const client = createClient({
      fetch: mock.fetch,
      subscribe: () => {
        if (failNextOpen) {
          throw new Error('reconnect refused');
        }
        opens += 1;
        const attempt = opens;
        return () => {
          if (attempt === 1) {
            throw new Error('close exploded');
          }
        };
      },
    });

    const seenErrors: unknown[] = [];
    let closeHooks = 0;
    client.subscribe(
      artifact,
      {},
      {
        next: (result) => {
          if (result.errors !== null) {
            seenErrors.push(...result.errors);
          }
        },
        close: () => {
          closeHooks += 1;
        },
      },
    );
    await flush();
    expect(opens).toBe(1);

    const secondListener = vi.fn<() => void>();
    client.cache.onDataCleared(secondListener);

    client.cache.clearData();
    expect(opens).toBe(2);
    expect(secondListener).toHaveBeenCalledTimes(1);

    failNextOpen = true;
    client.cache.clearData();
    expect(secondListener).toHaveBeenCalledTimes(2);
    expect(closeHooks).toBe(1);
    expect(seenErrors[0]).toBeInstanceOf(SubscriptionTransportError);

    client.dispose();
  });

  it('disposes shared child SubscriptionTransports once and completes open subscriptions', () => {
    const shared = createFakeChildTransport();
    const plainCloses: number[] = [];
    const plain: SubscribeFn = () => () => {
      plainCloses.push(1);
    };
    const router = createSubscriptionRouter({
      routes: {
        A: shared.transport,
        B: shared.transport,
        C: plain,
      },
      fallback: shared.transport,
    });

    const completed: string[] = [];
    const errors: unknown[] = [];
    const req = (name: string): TransportRequest => ({
      query: '',
      operationName: name,
      hash: name,
      variables: {},
      artifact: alertsSubscriptionArtifact(name),
    });

    router(req('A'), {
      next: () => undefined,
      error: (err) => errors.push(err),
      complete: () => completed.push('A'),
    });
    router(req('C'), {
      next: () => undefined,
      error: (err) => errors.push(err),
      complete: () => completed.push('C'),
    });

    expect(router.active).toBe(2);
    shared.setConnected(true);
    expect(router.connected).toBe(true);

    router.dispose();
    router.dispose();

    expect(shared.disposeCalls).toBe(1);
    expect(plainCloses).toHaveLength(1);
    expect(completed.toSorted()).toEqual(['A', 'C']);
    expect(router.disposed).toBe(true);
    expect(router.active).toBe(0);
    expect(router.connected).toBe(false);

    router(req('A'), {
      next: () => undefined,
      error: (err) => errors.push(err),
      complete: () => completed.push('after'),
    });
    expect(errors[0]).toBeInstanceOf(NetworkError);
  });

  it('prevents re-entrant sibling delivery during dispose() and releases direct terminal plain routes once', () => {
    const pushBBox: { current: (() => void) | null } = { current: null };
    let siblingNexts = 0;
    let directSyncReleases = 0;
    let directAsyncReleases = 0;
    const finishAsyncBox: { current: (() => void) | null } = { current: null };

    const router = createSubscriptionRouter({
      routes: {
        A: () => () => {
          pushBBox.current?.();
        },
        B: (_req, handlers) => {
          pushBBox.current = () => handlers.next({ data: { late: true } });
          return () => undefined;
        },
        DirectSync: (_req, handlers) => {
          handlers.complete();
          return () => {
            directSyncReleases += 1;
          };
        },
        DirectAsync: (_req, handlers) => {
          finishAsyncBox.current = () => handlers.complete();
          return () => {
            directAsyncReleases += 1;
          };
        },
      },
    });

    const req = (name: string): TransportRequest => ({
      query: '',
      operationName: name,
      hash: name,
      variables: {},
      artifact: alertsSubscriptionArtifact(name),
    });

    const unsubSync = router(req('DirectSync'), {
      next: () => undefined,
      error: () => undefined,
      complete: () => undefined,
    });
    const unsubAsync = router(req('DirectAsync'), {
      next: () => undefined,
      error: () => undefined,
      complete: () => undefined,
    });
    expect(directSyncReleases).toBe(1);
    finishAsyncBox.current?.();
    expect(directAsyncReleases).toBe(1);
    unsubSync();
    unsubAsync();
    expect(directSyncReleases).toBe(1);
    expect(directAsyncReleases).toBe(1);

    router(req('A'), {
      next: () => undefined,
      error: () => undefined,
      complete: () => undefined,
    });
    router(req('B'), {
      next: () => {
        siblingNexts += 1;
      },
      error: () => undefined,
      complete: () => undefined,
    });

    router.dispose();
    expect(siblingNexts).toBe(0);

    let syncChildUnsubscribed = 0;
    const syncChildTransport = (
      _req: TransportRequest,
      handlers: Parameters<SubscribeFn>[1],
    ): (() => void) => {
      handlers.complete();
      return () => {
        syncChildUnsubscribed += 1;
      };
    };
    syncChildTransport.dispose = () => undefined;
    syncChildTransport.disposed = false;
    syncChildTransport.connected = false;
    syncChildTransport.active = 0;

    const childRouter = createSubscriptionRouter({
      routes: { SyncChild: syncChildTransport },
    });
    const unsubChild = childRouter(req('SyncChild'), {
      next: () => undefined,
      error: () => undefined,
      complete: () => undefined,
    });
    expect(syncChildUnsubscribed).toBe(0);
    unsubChild();
    unsubChild();
    expect(syncChildUnsubscribed).toBe(1);
    childRouter.dispose();
  });

  it('restarts only once for the final epoch when an earlier clearData listener nests clearData()', async () => {
    const mock = createMockTransport();
    let opens = 0;
    const artifact = alertsSubscriptionArtifact();
    const client = createClient({
      fetch: mock.fetch,
      subscribe: () => {
        opens += 1;
        return () => undefined;
      },
    });

    let nested = false;
    client.cache.onDataCleared(() => {
      if (!nested) {
        nested = true;
        client.cache.clearData();
      }
    });

    const stop = client.subscribe(artifact);
    await flush();
    expect(opens).toBe(1);

    client.cache.clearData();
    expect(opens).toBe(2);

    stop();
    client.dispose();
  });

  it('delivers each accepted frame to payload in order even when next synchronously pushes a second frame', async () => {
    const mock = createMockTransport();
    const pushBox: { current: ((response: TransportResponse) => void) | null } = { current: null };
    const artifact = alertsSubscriptionArtifact();
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (_req, handlers) => {
        pushBox.current = (response) => handlers.next(response);
        return () => undefined;
      },
    });

    const payloadIds: string[][] = [];
    let pushedSecond = false;
    const stop = client.subscribe(
      artifact,
      {},
      {
        next: (result) => {
          const ids = result.data?.alerts.map((entry) => entry.id) ?? [];
          if (!pushedSecond && ids.includes('frame-a')) {
            pushedSecond = true;
            pushBox.current?.({
              data: { alerts: [{ __typename: 'Alert', id: 'frame-b' }] },
            });
          }
        },
        payload: (result) => {
          payloadIds.push(result.data?.alerts.map((entry) => entry.id) ?? []);
        },
      },
    );
    await flush();

    pushBox.current?.({
      data: { alerts: [{ __typename: 'Alert', id: 'frame-a' }] },
    });

    expect(payloadIds).toEqual([['frame-a'], ['frame-b']]);
    stop();
    client.dispose();
  });

  it('still drains queued completion when a payload callback triggers complete() and then throws', async () => {
    const mock = createMockTransport();
    const handlersBox: { current: Parameters<SubscribeFn>[1] | null } = { current: null };
    const artifact = alertsSubscriptionArtifact();
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (_req, handlers) => {
        handlersBox.current = handlers;
        return () => undefined;
      },
    });

    let closed = 0;
    let payloadCount = 0;
    client.subscribe(
      artifact,
      {},
      {
        next: () => undefined,
        payload: () => {
          payloadCount += 1;
          handlersBox.current?.complete();
          throw new Error('payload failed');
        },
        close: () => {
          closed += 1;
        },
      },
    );
    await flush();

    expect(() =>
      handlersBox.current?.next({
        data: { alerts: [{ __typename: 'Alert', id: 'frame-a' }] },
      }),
    ).toThrow('payload failed');

    expect(closed).toBe(1);
    handlersBox.current?.next({
      data: { alerts: [{ __typename: 'Alert', id: 'after-complete' }] },
    });
    expect(payloadCount).toBe(1);
    client.dispose();
  });
});
