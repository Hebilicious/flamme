/**
 * External non-GraphQL subscription feeds via `SubscribeFn` + `createSubscriptionRouter`,
 * `Client.subscribe` disposal, and `subscriptionPlugin` `clearData()` epoch isolation (§5.1, §8.6).
 */
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import {
  NetworkError,
  SubscriptionTransportError,
  createClient,
  createSubscriptionRouter,
  type Artifact,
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
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            activeTradersCount: {
              type: 'Int',
              modifiers: 'Int!',
              keyRaw: 'activeTradersCount',
              visible: true,
            },
            tickers: {
              type: 'TickerView',
              modifiers: '[TickerView!]!',
              keyRaw: 'tickers',
              visible: true,
              selection: {
                fields: {
                  ticker: { type: 'String', modifiers: 'String!', keyRaw: 'ticker', visible: true },
                  priceCents: {
                    type: 'Int',
                    modifiers: 'Int!',
                    keyRaw: 'priceCents',
                    visible: true,
                  },
                  character: {
                    type: 'String',
                    modifiers: 'String!',
                    keyRaw: 'character',
                    visible: true,
                  },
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
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                  ticker: { type: 'String', modifiers: 'String!', keyRaw: 'ticker', visible: true },
                  priceCents: {
                    type: 'Int',
                    modifiers: 'Int!',
                    keyRaw: 'priceCents',
                    visible: true,
                  },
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
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            activeTradersCount: {
              type: 'Int',
              modifiers: 'Int!',
              keyRaw: 'activeTradersCount',
              visible: true,
            },
            updates: {
              type: 'TickerView',
              modifiers: '[TickerView!]!',
              keyRaw: 'updates',
              visible: true,
              selection: {
                fields: {
                  ticker: { type: 'String', modifiers: 'String!', keyRaw: 'ticker', visible: true },
                  priceCents: {
                    type: 'Int',
                    modifiers: 'Int!',
                    keyRaw: 'priceCents',
                    visible: true,
                  },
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
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                  ticker: { type: 'String', modifiers: 'String!', keyRaw: 'ticker', visible: true },
                  priceCents: {
                    type: 'Int',
                    modifiers: 'Int!',
                    keyRaw: 'priceCents',
                    visible: true,
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

const alertsSubscriptionArtifact = (name = 'AlertsStream'): Artifact<'subscription'> => ({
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
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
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
  disposeCalls: number;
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

  const dispose = (): void => {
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

  transport.dispose = dispose;
  transport.disposed = false;
  transport.connected = false;
  transport.active = 0;

  return {
    transport,
    opens,
    get disposeCalls(): number {
      return disposeCalls;
    },
    set disposeCalls(value: number) {
      disposeCalls = value;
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
      keys: MARKET_KEYS,
      subscribe: (_request, handlers) => {
        open = true;
        pushBox.current = (response) => handlers.next(response);
        return () => {
          open = false;
        };
      },
    });

    client.subscribe(
      marketStreamArtifact(),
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
      data: {
        marketStream: {
          __typename: 'MarketOutput',
          id: 'global',
          activeTradersCount: 99,
          updates: [{ __typename: 'TickerView', ticker: 'IRON', priceCents: 1 }],
          ledger: [],
        },
      },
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
    const streams: ((response: TransportResponse) => void)[] = [];
    const client = createClient({
      fetch: mock.fetch,
      keys: MARKET_KEYS,
      subscribe: (_req, handlers) => {
        streams.push((response) => handlers.next(response));
        if (streams.length === 1) {
          handlers.next({
            data: {
              marketStream: {
                __typename: 'MarketOutput',
                id: 'global',
                activeTradersCount: 777,
                updates: [{ __typename: 'TickerView', ticker: 'OLD', priceCents: 1 }],
                ledger: [],
              },
            },
          });
        }
        return () => undefined;
      },
    });

    client.subscribe(
      marketStreamArtifact(),
      {},
      {
        open: () => {
          client.cache.clearData();
        },
        next: () => undefined,
      },
    );
    await flush();

    expect(streams).toHaveLength(2);
    expect(client.cache.read({ selection: marketStreamArtifact().selection }).data).toBeNull();
    client.dispose();
  });

  it('isolates dataEpoch across clearData() restarts and keeps other clear listeners running on restart failure', async () => {
    const mock = createMockTransport();
    const streams: {
      readonly push: (response: TransportResponse) => void;
      closed: boolean;
    }[] = [];
    let failNextOpen = false;

    const client = createClient({
      fetch: mock.fetch,
      keys: MARKET_KEYS,
      subscribe: (_request, handlers) => {
        if (failNextOpen) {
          throw new Error('reconnect refused');
        }
        const entry = {
          push: (response: TransportResponse) => handlers.next(response),
          closed: false,
        };
        streams.push(entry);
        return () => {
          entry.closed = true;
          if (streams.length === 1) {
            throw new Error('close exploded');
          }
        };
      },
    });

    const seenErrors: unknown[] = [];
    let closeHooks = 0;
    client.subscribe(
      marketStreamArtifact(),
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
    expect(streams).toHaveLength(1);

    const secondListener = vi.fn<() => void>();
    client.cache.onDataCleared(secondListener);

    client.cache.clearData();
    expect(streams[0]?.closed).toBe(true);
    expect(streams).toHaveLength(2);
    expect(secondListener).toHaveBeenCalledTimes(1);

    streams[0]?.push({
      data: {
        marketStream: {
          __typename: 'MarketOutput',
          id: 'global',
          activeTradersCount: 999,
          updates: [{ __typename: 'TickerView', ticker: 'STALE', priceCents: 1 }],
          ledger: [],
        },
      },
    });
    expect(client.cache.read({ selection: marketStreamArtifact().selection }).data).toBeNull();

    streams[1]?.push({
      data: {
        marketStream: {
          __typename: 'MarketOutput',
          id: 'global',
          activeTradersCount: 4,
          updates: [{ __typename: 'TickerView', ticker: 'FRESH', priceCents: 42 }],
          ledger: [],
        },
      },
    });
    expect(client.cache.read({ selection: marketStreamArtifact().selection }).data).not.toBeNull();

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

  it('holds the subscription router lifecycle invariants over arbitrary event sequences', () => {
    type Command =
      | { readonly kind: 'open'; readonly route: 'plain' | 'child' | 'unknown' }
      | { readonly kind: 'emit'; readonly index: number; readonly value: number }
      | { readonly kind: 'complete'; readonly index: number }
      | { readonly kind: 'error'; readonly index: number }
      | { readonly kind: 'unsubscribe'; readonly index: number }
      | { readonly kind: 'dispose' };

    const commandArb: fc.Arbitrary<Command> = fc.oneof(
      fc.record({
        kind: fc.constant('open' as const),
        route: fc.constantFrom('plain' as const, 'child' as const, 'unknown' as const),
      }),
      fc.record({
        kind: fc.constant('emit' as const),
        index: fc.integer({ min: 0, max: 6 }),
        value: fc.integer({ min: 1, max: 100 }),
      }),
      fc.record({ kind: fc.constant('complete' as const), index: fc.integer({ min: 0, max: 6 }) }),
      fc.record({ kind: fc.constant('error' as const), index: fc.integer({ min: 0, max: 6 }) }),
      fc.record({
        kind: fc.constant('unsubscribe' as const),
        index: fc.integer({ min: 0, max: 6 }),
      }),
      fc.constant({ kind: 'dispose' as const }),
    );

    fc.assert(
      fc.property(fc.array(commandArb, { minLength: 1, maxLength: 30 }), (commands) => {
        const plainHandles: {
          readonly handlers: Parameters<SubscribeFn>[1];
          closed: boolean;
        }[] = [];
        const child = createFakeChildTransport();

        const router = createSubscriptionRouter({
          routes: {
            PlainOp: (_req, handlers) => {
              const handle = { handlers, closed: false };
              plainHandles.push(handle);
              return () => {
                handle.closed = true;
              };
            },
            ChildOp: child.transport,
          },
        });

        interface ModelSub {
          active: boolean;
          released: boolean;
          readonly isPlain: boolean;
          readonly handle: { readonly handlers: Parameters<SubscribeFn>[1]; closed: boolean };
          readonly unsubscribe: () => void;
          readonly record: { nexts: number; errors: number; completes: number };
          expectedNexts: number;
          expectedErrors: number;
          expectedCompletes: number;
        }

        const subs: ModelSub[] = [];
        let modelDisposed = false;
        let totalImmediateErrors = 0;
        let expectedImmediateErrors = 0;

        for (const cmd of commands) {
          if (cmd.kind === 'open') {
            const opName =
              cmd.route === 'plain' ? 'PlainOp' : cmd.route === 'child' ? 'ChildOp' : 'MissingOp';
            const request: TransportRequest = {
              query: '',
              operationName: opName,
              hash: opName,
              variables: {},
              artifact: alertsSubscriptionArtifact(opName),
            };
            const record = { nexts: 0, errors: 0, completes: 0 };
            const unsubscribe = router(request, {
              next: () => {
                record.nexts += 1;
              },
              error: () => {
                record.errors += 1;
              },
              complete: () => {
                record.completes += 1;
              },
            });

            if (modelDisposed || cmd.route === 'unknown') {
              totalImmediateErrors += record.errors;
              expectedImmediateErrors += 1;
            } else {
              const handle =
                cmd.route === 'plain'
                  ? plainHandles[plainHandles.length - 1]!
                  : child.opens[child.opens.length - 1]!;
              subs.push({
                active: true,
                released: false,
                isPlain: cmd.route === 'plain',
                handle,
                unsubscribe,
                record,
                expectedNexts: 0,
                expectedErrors: 0,
                expectedCompletes: 0,
              });
            }
          } else if (cmd.kind === 'dispose') {
            router.dispose();
            if (!modelDisposed) {
              modelDisposed = true;
              for (const sub of subs) {
                if (sub.active) {
                  sub.active = false;
                  sub.expectedCompletes += 1;
                }
                if (sub.isPlain) {
                  sub.released = true;
                }
              }
            }
          } else if (subs.length > 0) {
            const sub = subs[cmd.index % subs.length]!;
            if (cmd.kind === 'emit') {
              sub.handle.handlers.next({ data: { v: cmd.value } });
              if (sub.active) {
                sub.expectedNexts += 1;
              }
            } else if (cmd.kind === 'complete') {
              sub.handle.handlers.complete();
              if (sub.active) {
                sub.active = false;
                sub.expectedCompletes += 1;
              }
            } else if (cmd.kind === 'error') {
              sub.handle.handlers.error(new Error('boom'));
              if (sub.active) {
                sub.active = false;
                sub.expectedErrors += 1;
              }
            } else if (cmd.kind === 'unsubscribe') {
              sub.unsubscribe();
              sub.active = false;
              if (sub.isPlain) {
                sub.released = true;
              }
            }
          }

          const expectedActive = subs.filter((s) => s.active).length;
          expect(totalImmediateErrors).toBe(expectedImmediateErrors);
          expect(router.active).toBe(expectedActive);
          expect(router.disposed).toBe(modelDisposed);
          expect(child.disposeCalls).toBe(modelDisposed ? 1 : 0);
          expect(subs.filter((s) => s.isPlain).map((s) => s.handle.closed)).toEqual(
            subs.filter((s) => s.isPlain).map((s) => s.released),
          );
          expect(subs.map((s) => s.record)).toEqual(
            subs.map((s) => ({
              nexts: s.expectedNexts,
              errors: s.expectedErrors,
              completes: s.expectedCompletes,
            })),
          );
        }
      }),
      { numRuns: 100 },
    );
  });
});
