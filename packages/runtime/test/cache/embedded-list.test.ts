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

  it('keeps unkeyed elements inside an embedded @list inline without overwriting earlier elements', () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { InlineNote: [] },
    });

    interface UnkeyedListEnvelope {
      readonly panel: {
        readonly notes: readonly { readonly label: string }[];
      };
    }

    const artifact: Artifact<'query', UnkeyedListEnvelope> = {
      name: 'UnkeyedEmbeddedList',
      kind: 'query',
      hash: 'unkeyed-embedded-list-hash',
      raw: 'query UnkeyedEmbeddedList { panel { notes @list(name: "Notes") { label } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          panel: {
            type: 'Panel',
            modifiers: 'Panel!',
            keyRaw: 'panel',
            visible: true,
            selection: {
              fields: {
                notes: {
                  type: 'InlineNote',
                  modifiers: '[InlineNote!]!',
                  keyRaw: 'notes',
                  visible: true,
                  list: { name: 'Notes', connection: false, type: 'InlineNote' },
                  selection: {
                    fields: {
                      label: scalar('String', 'label'),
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
      selection: artifact.selection,
      data: {
        panel: {
          __typename: 'Panel',
          notes: [
            { __typename: 'InlineNote', label: 'first' },
            { __typename: 'InlineNote', label: 'second' },
          ],
        },
      },
      variables: {},
    });

    expect(client.readQuery(artifact, {}).data?.panel.notes).toEqual([
      { label: 'first' },
      { label: 'second' },
    ]);
    expect(
      [...client.cache.storage.knownRecords()].filter((id) => id.startsWith('InlineNote:')),
    ).toEqual([]);
    client.dispose();
  });

  it('gives sibling embedded connections with the same field name distinct cache records', () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'] },
    });

    const tradesField = (listName: string): FieldSpec => ({
      type: 'TradeConnection',
      modifiers: 'TradeConnection!',
      keyRaw: 'trades',
      visible: true,
      list: { name: listName, connection: true, type: 'LiveTapeEntry' },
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
    });

    interface SiblingConnectionsData {
      readonly marketA: {
        readonly trades: {
          readonly edges: readonly {
            readonly node: { readonly id: string; readonly ticker: string };
          }[];
        };
      };
      readonly marketB: {
        readonly trades: {
          readonly edges: readonly {
            readonly node: { readonly id: string; readonly ticker: string };
          }[];
        };
      };
    }

    const artifact: Artifact<'query', SiblingConnectionsData> = {
      name: 'SiblingEmbeddedConnections',
      kind: 'query',
      hash: 'sibling-embedded-connections-hash',
      raw: 'query SiblingEmbeddedConnections { marketA { trades @list(name: "TradesA") { edges { node { id ticker } } } } marketB { trades @list(name: "TradesB") { edges { node { id ticker } } } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          marketA: {
            type: 'MarketPanel',
            modifiers: 'MarketPanel!',
            keyRaw: 'marketA',
            visible: true,
            selection: { fields: { trades: tradesField('TradesA') } },
          },
          marketB: {
            type: 'MarketPanel',
            modifiers: 'MarketPanel!',
            keyRaw: 'marketB',
            visible: true,
            selection: { fields: { trades: tradesField('TradesB') } },
          },
        },
      },
    };

    client.cache.write({
      selection: artifact.selection,
      data: {
        marketA: {
          __typename: 'MarketPanel',
          trades: {
            __typename: 'TradeConnection',
            edges: [
              {
                __typename: 'TradeEdge',
                node: { __typename: 'LiveTapeEntry', id: 'a-1', ticker: 'IRON' },
              },
            ],
          },
        },
        marketB: {
          __typename: 'MarketPanel',
          trades: {
            __typename: 'TradeConnection',
            edges: [
              {
                __typename: 'TradeEdge',
                node: { __typename: 'LiveTapeEntry', id: 'b-1', ticker: 'SPID' },
              },
            ],
          },
        },
      },
      variables: {},
    });

    const data = client.readQuery(artifact, {}).data;
    expect(data?.marketA.trades.edges.map((edge) => edge.node.id)).toEqual(['a-1']);
    expect(data?.marketB.trades.edges.map((edge) => edge.node.id)).toEqual(['b-1']);
    client.dispose();
  });

  it('invalidates an embedded @list opaque @listID when the field or its embedded wrapper becomes null', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'] },
    });

    const artifact = envelopeQueryArtifact();
    const liveTapeSpec =
      artifact.selection.fields!.market!.selection!.fields!.value!.selection!.fields!.liveTape!;
    const withListIdArtifact: Artifact<'query', EnvelopeQueryData> = {
      ...artifact,
      selection: {
        fields: {
          market: {
            ...artifact.selection.fields!.market!,
            selection: {
              fields: {
                ok: scalar('Boolean', 'ok'),
                value: {
                  ...artifact.selection.fields!.market!.selection!.fields!.value!,
                  selection: {
                    fields: {
                      liveTape: {
                        ...liveTapeSpec,
                        list: {
                          name: 'LiveTape',
                          connection: false,
                          type: 'LiveTapeEntry',
                          includeListID: true,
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

    const seedTrade = (id: string): void => {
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
        data: { entry: { __typename: 'LiveTapeEntry', id, ticker: 'IRON', priceCents: 1000 } },
        variables: {},
      });
    };

    const writeLiveEnvelope = (): string => {
      client.cache.write({
        selection: withListIdArtifact.selection,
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
        variables: {},
      });
      const list = client.readQuery(withListIdArtifact, {}).data?.market.value?.liveTape;
      const stamped: unknown =
        list !== null && list !== undefined
          ? Object.getOwnPropertyDescriptor(list, '__id')?.value
          : undefined;
      expect(typeof stamped).toBe('string');
      expect(String(stamped).length).toBeGreaterThan(0);
      return String(stamped);
    };

    const opaqueId = writeLiveEnvelope();
    client.cache.write({
      selection: withListIdArtifact.selection,
      data: {
        market: {
          __typename: 'MarketResult',
          ok: true,
          value: { __typename: 'MarketListOutput', liveTape: null },
        },
      },
      variables: {},
    });

    seedTrade('trade-2');
    client.cache.lists.apply(
      {
        action: 'insert',
        list: 'LiveTape',
        position: 'first',
        listID: { kind: 'StringValue', value: opaqueId },
      },
      'LiveTapeEntry:trade-2',
      client.cache.storage.baseLayer(),
      {},
    );
    expect(client.cache.list('LiveTape').ids()).not.toContain('LiveTapeEntry:trade-2');
    expect(warn.mock.calls.map((args) => String(args[0])).join('\n')).toContain('FLM4003');

    warn.mockClear();
    writeLiveEnvelope();
    client.cache.write({
      selection: withListIdArtifact.selection,
      data: {
        market: {
          __typename: 'MarketResult',
          ok: false,
          value: null,
        },
      },
      variables: {},
    });

    seedTrade('trade-3');
    client.cache.lists.apply(
      {
        action: 'insert',
        list: 'LiveTape',
        position: 'first',
        listID: { kind: 'StringValue', value: opaqueId },
      },
      'LiveTapeEntry:trade-3',
      client.cache.storage.baseLayer(),
      {},
    );
    expect(client.cache.list('LiveTape').ids()).not.toContain('LiveTapeEntry:trade-3');
    expect(warn.mock.calls.map((args) => String(args[0])).join('\n')).toContain('FLM4003');

    client.dispose();
    warn.mockRestore();
  });

  it('invalidates indexed connection sites when an embedded array of wrappers becomes null', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'] },
    });

    interface ArrayWrapperData {
      readonly panels:
        | readonly {
            readonly details: {
              readonly trades: {
                readonly edges: readonly {
                  readonly node: { readonly id: string; readonly ticker: string };
                }[];
              };
            };
          }[]
        | null;
    }

    const artifact: Artifact<'query', ArrayWrapperData> = {
      name: 'ArrayWrapperConnections',
      kind: 'query',
      hash: 'array-wrapper-connections-hash',
      raw: 'query ArrayWrapperConnections { panels { details { trades @list(name: "PanelTrades") @includeListID { edges { node { id ticker } } } } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          panels: {
            type: 'MarketPanel',
            modifiers: '[MarketPanel!]',
            keyRaw: 'panels',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                details: {
                  type: 'PanelDetails',
                  modifiers: 'PanelDetails!',
                  keyRaw: 'details',
                  visible: true,
                  selection: {
                    fields: {
                      trades: {
                        type: 'TradeConnection',
                        modifiers: 'TradeConnection!',
                        keyRaw: 'trades',
                        visible: true,
                        list: {
                          name: 'PanelTrades',
                          connection: true,
                          type: 'LiveTapeEntry',
                          includeListID: true,
                        },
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
      selection: artifact.selection,
      data: {
        panels: [
          {
            __typename: 'MarketPanel',
            details: {
              __typename: 'PanelDetails',
              trades: {
                __typename: 'TradeConnection',
                edges: [
                  {
                    __typename: 'TradeEdge',
                    node: { __typename: 'LiveTapeEntry', id: 'p-1', ticker: 'IRON' },
                  },
                ],
              },
            },
          },
        ],
      },
      variables: {},
    });

    const firstTrades = client.readQuery(artifact, {}).data?.panels?.[0]?.details.trades;
    const rawOpaqueId: unknown =
      firstTrades !== undefined
        ? Object.getOwnPropertyDescriptor(firstTrades, '__id')?.value
        : undefined;
    expect(typeof rawOpaqueId).toBe('string');
    const opaqueId = String(rawOpaqueId);
    expect(opaqueId.length).toBeGreaterThan(0);

    client.cache.write({
      selection: artifact.selection,
      data: { panels: null },
      variables: {},
    });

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
      data: { node: { __typename: 'LiveTapeEntry', id: 'p-2', ticker: 'SPID' } },
      variables: {},
    });

    client.cache.lists.apply(
      {
        action: 'insert',
        list: 'PanelTrades',
        position: 'first',
        listID: { kind: 'StringValue', value: opaqueId },
      },
      'LiveTapeEntry:p-2',
      client.cache.storage.baseLayer(),
      {},
    );

    expect(client.cache.list('PanelTrades').ids()).not.toContain('LiveTapeEntry:p-2');
    expect(warn.mock.calls.map((args) => String(args[0])).join('\n')).toContain('FLM4003');
    client.dispose();
    warn.mockRestore();
  });

  it('preserves inline objects, nulls, and ordered keyed list operations inside a mixed embedded @list', () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'], InlineBanner: [] },
    });

    interface MixedFeedData {
      readonly panel: {
        readonly feed: readonly (
          | { readonly __typename: 'LiveTapeEntry'; readonly id: string; readonly ticker: string }
          | { readonly __typename: 'InlineBanner'; readonly label: string }
          | null
        )[];
      };
    }

    const artifact: Artifact<'query', MixedFeedData> = {
      name: 'MixedEmbeddedFeed',
      kind: 'query',
      hash: 'mixed-embedded-feed-hash',
      raw: 'query MixedEmbeddedFeed { panel { feed @list(name: "MixedFeed") { __typename ... on LiveTapeEntry { id ticker } ... on InlineBanner { label } } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          panel: {
            type: 'Panel',
            modifiers: 'Panel!',
            keyRaw: 'panel',
            visible: true,
            selection: {
              fields: {
                feed: {
                  type: 'FeedItem',
                  modifiers: '[FeedItem]!',
                  keyRaw: 'feed',
                  visible: true,
                  list: { name: 'MixedFeed', connection: false, type: 'FeedItem' },
                  selection: {
                    fields: {
                      __typename: scalar('String', '__typename'),
                    },
                  },
                  abstractFields: {
                    LiveTapeEntry: {
                      fields: {
                        id: scalar('ID', 'id'),
                        ticker: scalar('String', 'ticker'),
                      },
                    },
                    InlineBanner: {
                      fields: {
                        label: scalar('String', 'label'),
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
      selection: artifact.selection,
      data: {
        panel: {
          __typename: 'Panel',
          feed: [
            { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
            null,
            { __typename: 'InlineBanner', label: 'market-open' },
          ],
        },
      },
      variables: {},
    });

    expect(
      [...client.cache.storage.knownRecords()].filter((id) => id.startsWith('InlineBanner:')),
    ).toEqual([]);
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
      null,
      { __typename: 'InlineBanner', label: 'market-open' },
    ]);

    client.cache.write({
      selection: artifact.selection,
      data: {
        panel: {
          __typename: 'Panel',
          feed: [
            { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
            null,
            { __typename: 'InlineBanner', label: 'market-closed' },
          ],
        },
      },
      variables: {},
    });
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
      null,
      { __typename: 'InlineBanner', label: 'market-closed' },
    ]);

    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-1');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      null,
      { __typename: 'InlineBanner', label: 'market-closed' },
    ]);

    const writeTrade = (id: string, ticker: string): void => {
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
                  __typename: scalar('String', '__typename'),
                  id: scalar('ID', 'id'),
                  ticker: scalar('String', 'ticker'),
                },
              },
            },
          },
        },
        data: { entry: { __typename: 'LiveTapeEntry', id, ticker } },
        variables: {},
      });
    };

    writeTrade('trade-2', 'THOR');
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-2', 'last');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      null,
      { __typename: 'InlineBanner', label: 'market-closed' },
      { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'THOR' },
    ]);

    writeTrade('trade-3', 'LOKI');
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-3', 'first');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'LiveTapeEntry', id: 'trade-3', ticker: 'LOKI' },
      null,
      { __typename: 'InlineBanner', label: 'market-closed' },
      { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'THOR' },
    ]);

    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-3');
    client.cache.write({
      selection: artifact.selection,
      data: {
        panel: {
          __typename: 'Panel',
          feed: [
            { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
            { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'THOR' },
            { __typename: 'InlineBanner', label: 'market-closed' },
          ],
        },
      },
      variables: {},
    });
    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-2');
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-2', 'first');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'THOR' },
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
      { __typename: 'InlineBanner', label: 'market-closed' },
    ]);

    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-2');
    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-1');
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-1', 'last');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'InlineBanner', label: 'market-closed' },
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
    ]);

    const optimisticLayer = client.cache.createLayer(true);
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-1', 'first', {
      layer: optimisticLayer,
    });
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
      { __typename: 'InlineBanner', label: 'market-closed' },
    ]);
    client.cache.clearLayer(optimisticLayer);
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'InlineBanner', label: 'market-closed' },
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
    ]);

    const snapshot = client.cache.serialize();
    const restored = createClient({
      fetch: mock.fetch,
      keys: { LiveTapeEntry: ['id'], InlineBanner: [] },
    });
    restored.cache.hydrate(snapshot, { merge: 'replace' });
    expect(restored.readQuery(artifact, {}).data?.panel.feed).toEqual([
      { __typename: 'InlineBanner', label: 'market-closed' },
      { __typename: 'LiveTapeEntry', id: 'trade-1', ticker: 'IRON' },
    ]);
    restored.cache.list('MixedFeed').toggle('LiveTapeEntry:trade-1');
    expect(
      restored.cache.lists.insertPosition('MixedFeed', 'LiveTapeEntry:trade-1'),
    ).toBeUndefined();
    restored.cache.list('MixedFeed').insert('LiveTapeEntry:trade-1', 'last');
    restored.cache.list('MixedFeed').delete('LiveTapeEntry:trade-1');
    expect(
      restored.cache.lists.insertPosition('MixedFeed', 'LiveTapeEntry:trade-1'),
    ).toBeUndefined();
    restored.dispose();

    client.cache.write({
      selection: artifact.selection,
      data: {
        panel: {
          __typename: 'Panel',
          feed: [null],
        },
      },
      variables: {},
    });
    client.cache.list('MixedFeed').remove('LiveTapeEntry:trade-1');
    client.cache.list('MixedFeed').insert('LiveTapeEntry:trade-2', 'last');
    expect(client.readQuery(artifact, {}).data?.panel.feed).toEqual([
      null,
      { __typename: 'LiveTapeEntry', id: 'trade-2', ticker: 'THOR' },
    ]);
    client.dispose();
  });
});
