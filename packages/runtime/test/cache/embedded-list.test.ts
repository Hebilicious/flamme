/**
 * `@list(name:)` registration, live reads, operations, and cold-cache subscriptions inside
 * embedded (unkeyed) composite wrappers (e.g. `Result { ok value { items @list(name:) } }`).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type TransportResponse,
} from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';

interface TapeEntry {
  readonly id: string;
  readonly ticker: string;
  readonly priceCents: number;
}

interface EnvelopeQueryData {
  readonly market: {
    readonly ok: boolean;
    readonly value: {
      readonly liveTape: readonly TapeEntry[] | null;
    } | null;
  };
}

function scalar(type: string, keyRaw: string, nullable = false): FieldSpec {
  return {
    type,
    modifiers: nullable ? type : `${type}!`,
    keyRaw,
    visible: true,
    ...(nullable ? { nullable: true } : {}),
  };
}

const envelopeQueryArtifact = (): Artifact<'query', EnvelopeQueryData> => ({
  name: 'EnvelopeMarket',
  kind: 'query',
  hash: 'envelope-market-hash',
  raw: 'query EnvelopeMarket { market { ok value { liveTape @list(name: "LiveTape") { id ticker priceCents } } } }',
  rootType: 'Query',
  policy: 'CacheOrNetwork',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      market: {
        type: 'MarketResult',
        modifiers: 'MarketResult!',
        keyRaw: 'market',
        visible: true,
        selection: {
          fields: {
            ok: scalar('Boolean', 'ok'),
            value: {
              type: 'MarketListOutput',
              modifiers: 'MarketListOutput',
              keyRaw: 'value',
              nullable: true,
              visible: true,
              selection: {
                fields: {
                  liveTape: {
                    type: 'LiveTapeEntry',
                    modifiers: '[LiveTapeEntry!]',
                    keyRaw: 'liveTape',
                    nullable: true,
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
      },
    },
  },
});

const tapeStreamArtifact = (): Artifact<'subscription'> => ({
  name: 'TapeStream',
  kind: 'subscription',
  hash: 'tape-stream-hash',
  raw: 'subscription TapeStream { marketStream { ledger { id ticker priceCents ...LiveTape_insert @prepend } } }',
  rootType: 'Subscription',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      marketStream: {
        type: 'MarketStreamEvent',
        modifiers: 'MarketStreamEvent!',
        keyRaw: 'marketStream',
        visible: true,
        selection: {
          fields: {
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

describe('@list inside embedded composites', () => {
  it('registers, reads, and updates a @list nested inside unkeyed Result wrappers with zero FLM4003 warnings', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mock = createMockTransport();
    mock.respond('EnvelopeMarket', () => ({
      data: {
        market: {
          __typename: 'MarketResult',
          ok: true,
          value: {
            __typename: 'MarketListOutput',
            liveTape: [
              { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON', priceCents: 1000 },
            ],
          },
        },
      },
    }));

    const pushBox: { current: ((response: TransportResponse) => void) | null } = { current: null };
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (_req, handlers) => {
        pushBox.current = (response) => handlers.next(response);
        return () => undefined;
      },
      keys: { LiveTapeEntry: ['id'] },
    });

    const store = client.observe<EnvelopeQueryData>({ artifact: envelopeQueryArtifact() });
    const snapshots: (EnvelopeQueryData | null)[] = [];
    const off = store.subscribe((result) => {
      snapshots.push(result.data);
    });
    await store.send();
    expect(mock.requests).toHaveLength(1);
    expect(snapshots[snapshots.length - 1]?.market.value?.liveTape?.map((e) => e.id)).toEqual([
      'trade-1',
    ]);

    const stopStream = client.subscribe(tapeStreamArtifact());
    await flush();

    pushBox.current?.({
      data: {
        marketStream: {
          __typename: 'MarketStreamEvent',
          ledger: [{ __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'SPID', priceCents: 900 }],
        },
      },
    });
    client.flushNow();

    expect(warn).not.toHaveBeenCalled();
    expect(mock.requests).toHaveLength(1);
    expect(snapshots[snapshots.length - 1]?.market.value?.liveTape).toEqual([
      { id: 'trade-2', ticker: 'SPID', priceCents: 900 },
      { id: 'trade-1', ticker: 'IRON', priceCents: 1000 },
    ]);

    stopStream();
    off();
    client.dispose();
    warn.mockRestore();
  });

  it('registers empty embedded @list arrays, preserves nullable null, and tracks cold-cache subscriptions', () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'] },
    });
    const artifact = envelopeQueryArtifact();

    const notified: (readonly TapeEntry[] | null | undefined)[] = [];
    const off = client.cache.subscribe({
      key: 'cold-envelope',
      rootType: 'Query',
      selection: artifact.selection,
      parentID: '_ROOT_',
      variables: () => ({}),
      onMessage: () => {
        notified.push(client.readQuery(artifact, {}).data?.market.value?.liveTape);
      },
    });

    client.cache.write({
      selection: artifact.selection,
      data: {
        market: {
          __typename: 'MarketResult',
          ok: true,
          value: { __typename: 'MarketListOutput', liveTape: [] },
        },
      },
      variables: {},
    });
    client.flushNow();
    expect(notified[notified.length - 1]).toEqual([]);

    client.cache.write({
      selection: {
        fields: {
          entry: {
            type: 'LiveTapeEntry',
            modifiers: 'LiveTapeEntry!',
            keyRaw: 'entry',
            visible: true,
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
      data: {
        entry: { __typename: 'LiveTapeEntry', id: 'trade-9', ticker: 'THOR', priceCents: 1500 },
      },
      variables: {},
    });
    client.cache.list('LiveTape').insert('LiveTapeEntry:trade-9', 'first');
    client.flushNow();
    expect(notified[notified.length - 1]).toEqual([
      { id: 'trade-9', ticker: 'THOR', priceCents: 1500 },
    ]);

    client.cache.write({
      selection: artifact.selection,
      data: {
        market: {
          __typename: 'MarketResult',
          ok: false,
          value: { __typename: 'MarketListOutput', liveTape: null },
        },
      },
      variables: {},
    });
    client.flushNow();
    expect(client.readQuery(artifact, {}).data?.market.value?.liveTape).toBeNull();

    off();
    client.dispose();
  });

  it('registers and reads a connection @list nested inside an embedded wrapper', () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'] },
    });

    interface ConnEnvelope {
      readonly market: {
        readonly value: {
          readonly trades: {
            readonly edges: readonly {
              readonly node: { readonly id: string; readonly ticker: string };
            }[];
          };
        };
      };
    }

    const connArtifact: Artifact<'query', ConnEnvelope> = {
      name: 'ConnEnvelope',
      kind: 'query',
      hash: 'conn-envelope-hash',
      raw: 'query ConnEnvelope { market { value { trades @list(name: "Trades") { edges { node { id ticker } } } } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          market: {
            type: 'MarketResult',
            modifiers: 'MarketResult!',
            keyRaw: 'market',
            visible: true,
            selection: {
              fields: {
                value: {
                  type: 'MarketListOutput',
                  modifiers: 'MarketListOutput!',
                  keyRaw: 'value',
                  visible: true,
                  selection: {
                    fields: {
                      trades: {
                        type: 'TradeConnection',
                        modifiers: 'TradeConnection!',
                        keyRaw: 'trades',
                        visible: true,
                        list: { name: 'Trades', connection: true, type: 'LiveTapeEntry' },
                        selection: {
                          fields: {
                            edges: {
                              type: 'TradeEdge',
                              modifiers: '[TradeEdge!]!',
                              keyRaw: 'edges',
                              visible: true,
                              selection: {
                                fields: {
                                  node: {
                                    type: 'LiveTapeEntry',
                                    modifiers: 'LiveTapeEntry!',
                                    keyRaw: 'node',
                                    visible: true,
                                    selection: {
                                      fields: {
                                        id: scalar('ID', 'id'),
                                        ticker: scalar('String', 'ticker'),
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    client.cache.write({
      selection: connArtifact.selection,
      data: {
        market: {
          __typename: 'MarketResult',
          value: {
            __typename: 'MarketListOutput',
            trades: {
              __typename: 'TradeConnection',
              edges: [
                {
                  __typename: 'TradeEdge',
                  node: { __typename: 'LiveTapeEntry', id: 'c-1', ticker: 'HULK' },
                },
              ],
            },
          },
        },
      },
      variables: {},
    });
    expect(client.cache.list('Trades').ids()).toEqual(['LiveTapeEntry:c-1']);

    client.cache.write({
      selection: {
        fields: {
          node: {
            type: 'LiveTapeEntry',
            modifiers: 'LiveTapeEntry!',
            keyRaw: 'node',
            visible: true,
            selection: {
              fields: {
                id: scalar('ID', 'id'),
                ticker: scalar('String', 'ticker'),
              },
            },
          },
        },
      },
      data: { node: { __typename: 'LiveTapeEntry', id: 'c-2', ticker: 'LOKI' } },
      variables: {},
    });
    client.cache.list('Trades').insert('LiveTapeEntry:c-2', 'first');

    expect(
      client.readQuery(connArtifact, {}).data?.market.value.trades.edges.map((e) => e.node.id),
    ).toEqual(['c-2', 'c-1']);
    client.dispose();
  });
});
