/**
 * Normalized cache patching (`Cache.patchRecord`, `Client.patchRecord`) and external stream
 * integration (`connectCacheStream`).
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  Cache,
  ClientDisposedError,
  MissingRecordError,
  connectCacheStream,
  createClient,
  type ExternalCacheStream,
  type RecordPatch,
} from '../../src/index.js';
import { recordIdFor } from '../../src/cache/keys.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  SPECIES_1,
  infoArtifact,
  infoPayload,
  spriteInfoArtifact,
  type InfoData,
  type SpeciesData,
} from '../client/fixture.js';

const IDENT = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,11}$/);
const KEY_VAL = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/),
  fc.integer({ min: 0, max: 100_000 }),
);

describe('Cache.patchRecord', () => {
  it('resolves the exact same RecordId as recordIdFor for any single or composite key', () => {
    fc.assert(
      fc.property(
        IDENT,
        fc.uniqueArray(IDENT, { minLength: 1, maxLength: 3 }),
        fc.array(KEY_VAL, { minLength: 3, maxLength: 3 }),
        fc.integer({ min: -1_000, max: 1_000 }),
        (typename, keyFields, rawValues, price) => {
          const config = { keys: { [typename]: keyFields } };
          const cache = new Cache(config);
          const payload: Record<string, unknown> = { __typename: typename };
          const idObj: Record<string, unknown> = {};
          for (let index = 0; index < keyFields.length; index += 1) {
            const field = keyFields[index]!;
            const value = rawValues[index]!;
            payload[field] = value;
            idObj[field] = value;
          }
          const expectedId = recordIdFor(config, typename, payload);
          const patchId = keyFields.length === 1 ? rawValues[0]! : idObj;

          const result = cache.patchRecord({
            typename,
            id: patchId,
            fields: { price },
          });

          expect(result.records).toEqual([expectedId]);
          expect(cache.storage.get(expectedId!, 'price')).toBe(price);
          expect(cache.storage.get(expectedId!, '__typename')).toBe(typename);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('notifies only subscribers selecting patched fields and stays silent on unchanged values', async () => {
    const mock = createMockTransport();
    mock.respond('Info', { data: infoPayload() });
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    const queryStore = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const querySeen: (string | undefined)[] = [];
    queryStore.subscribe((result) => querySeen.push(result.data?.species?.name));
    await queryStore.send({ variables: INFO_VARIABLES });
    expect(mock.requests).toHaveLength(1);

    const spriteSeen: (SpeciesData | null)[] = [];
    const offSprite = client.subscribeFragment(
      spriteInfoArtifact(),
      { parent: SPECIES_1, variables: {} },
      (result) => spriteSeen.push(result.data),
    );
    const idOnlyUpdates: unknown[] = [];
    const offIdOnly = client.cache.subscribe({
      key: `${SPECIES_1}::id-only`,
      rootType: 'Species',
      parentID: SPECIES_1,
      selection: {
        fields: { id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true } },
      },
      variables: () => ({}),
      onMessage: (message) => idOnlyUpdates.push(message),
    });

    const beforeQuery = querySeen.length;
    const beforeSprite = spriteSeen.length;

    const noOp = client.patchRecord({
      typename: 'Species',
      id: 1,
      fields: { name: 'Bulbasaur', ignored: undefined },
    });
    client.flushNow();
    expect(noOp.dirty).toEqual([]);
    expect(querySeen.length).toBe(beforeQuery);
    expect(spriteSeen.length).toBe(beforeSprite);
    expect(idOnlyUpdates).toHaveLength(0);

    const updated = client.patchRecord({
      typename: 'Species',
      id: 1,
      fields: {
        name: 'Ivysaur',
        sprites: { __typename: 'SpeciesSprites', front: 'ivy.png', back: 'ivy-back.png' },
        ignored: undefined,
      },
    });
    client.flushNow();

    expect(updated.records).toEqual([SPECIES_1]);
    expect(updated.dirty.length).toBeGreaterThanOrEqual(2);
    expect(querySeen.at(-1)).toBe('Ivysaur');
    expect(spriteSeen.at(-1)?.name).toBe('Ivysaur');
    expect(spriteSeen.at(-1)?.['sprites']).toEqual({
      front: 'ivy.png',
      back: 'ivy-back.png',
    });
    expect(idOnlyUpdates).toHaveLength(0);
    expect(mock.requests).toHaveLength(1);

    const repeatEmbedded = client.patchRecord({
      typename: 'Species',
      id: 1,
      fields: {
        sprites: { __typename: 'SpeciesSprites', front: 'ivy.png', back: 'ivy-back.png' },
      },
    });
    client.flushNow();
    expect(repeatEmbedded.dirty).toEqual([]);

    const nulled = client.patchRecord({
      typename: 'Species',
      id: 1,
      fields: { sprites: null },
    });
    client.flushNow();
    expect(nulled.dirty.length).toBeGreaterThanOrEqual(1);
    expect(spriteSeen.at(-1)?.['sprites']).toBeNull();

    offIdOnly();
    offSprite();
    client.dispose();
  });

  it('skips missing records when create is false and seeds __typename and key fields when create is true', () => {
    const cache = new Cache({ keys: { Stock: ['symbol'] } });

    const skipped = cache.patchRecord(
      { typename: 'Stock', id: 'STARK', fields: { price: 142.5 } },
      { create: false },
    );
    expect(skipped).toEqual({ records: [], fields: [], dirty: [] });
    expect(cache.storage.hasRecord('Stock:STARK')).toBe(false);

    const created = cache.patchRecord({
      typename: 'Stock',
      id: 'STARK',
      fields: { price: 142.5, change: 1.5 },
    });
    expect(created.records).toEqual(['Stock:STARK']);
    expect(cache.storage.get('Stock:STARK', '__typename')).toBe('Stock');
    expect(cache.storage.get('Stock:STARK', 'symbol')).toBe('STARK');
    expect(cache.storage.get('Stock:STARK', 'price')).toBe(142.5);
    expect(cache.storage.typeIndex.get('Stock')?.has('Stock:STARK')).toBe(true);

    const updated = cache.patchRecord(
      { typename: 'Stock', id: 'STARK', fields: { price: 144.0 } },
      { create: false },
    );
    expect(updated.records).toEqual(['Stock:STARK']);
    expect(cache.storage.get('Stock:STARK', 'price')).toBe(144.0);
    expect(cache.storage.get('Stock:STARK', 'change')).toBe(1.5);
  });

  it('respects optimistic layers, cancelling batches, atomic validation, link protection, and identity checks', () => {
    const cache = new Cache({
      keys: {
        Stock: ['symbol'],
        Position: ['accountId', 'symbol'],
        Embedded: [],
      },
    });
    cache.patchRecord({ typename: 'Stock', id: 'STARK', fields: { price: 100 } });
    cache.serializeChanges();

    const priceUpdates: unknown[] = [];
    const offPrice = cache.subscribe({
      key: 'Stock:STARK::price',
      rootType: 'Stock',
      parentID: 'Stock:STARK',
      selection: {
        fields: { price: { type: 'Float', modifiers: 'Float!', keyRaw: 'price', visible: true } },
      },
      variables: () => ({}),
      onMessage: (message) => {
        if (message.kind === 'update') {
          priceUpdates.push(message.data);
        }
      },
    });

    const roundTrip = cache.patchRecord([
      { typename: 'Stock', id: 'STARK', fields: { price: 105 } },
      { typename: 'Stock', id: 'STARK', fields: { price: 100 } },
    ]);
    cache.flush();
    expect(roundTrip.dirty).toEqual([]);
    expect(priceUpdates).toEqual([]);

    const optimistic = cache.createLayer(true);
    cache.patchRecord(
      { typename: 'Stock', id: 'STARK', fields: { price: 105 } },
      { layer: optimistic },
    );
    cache.flush();
    expect(priceUpdates).toEqual([{ price: 105 }]);

    const basePatch = cache.patchRecord({
      typename: 'Stock',
      id: 'STARK',
      fields: { price: 102 },
    });
    cache.flush();
    expect(basePatch.dirty).toEqual([]);
    expect(priceUpdates).toEqual([{ price: 105 }]);
    expect(cache.storage.get('Stock:STARK', 'price')).toBe(105);

    const delta = cache.serializeChanges();
    if (delta.full) {
      throw new Error('expected incremental delta from serializeChanges');
    }
    expect(delta.records.get('Stock:STARK')?.['price']).toBe(102);

    cache.clearLayer(optimistic, { resolve: false });
    cache.flush();
    expect(cache.storage.get('Stock:STARK', 'price')).toBe(102);
    expect(priceUpdates.at(-1)).toEqual({ price: 102 });

    expect(() =>
      cache.patchRecord([
        { typename: 'Stock', id: 'STARK', fields: { price: 999 } },
        { typename: 'Position', id: { accountId: 'a1' }, fields: { shares: 5 } },
      ]),
    ).toThrow(MissingRecordError);
    expect(cache.storage.get('Stock:STARK', 'price')).toBe(102);

    cache.storage.setLink('Stock:STARK', 'issuer', 'Issuer:1', cache.storage.baseLayer());
    expect(() =>
      cache.patchRecord({
        typename: 'Stock',
        id: 'STARK',
        fields: { issuer: { id: '2', name: 'Inline' } },
      }),
    ).toThrow(/normalized link field/);
    expect(cache.storage.getLink('Stock:STARK', 'issuer')).toBe('Issuer:1');

    cache.patchRecord({
      typename: 'Position',
      id: { accountId: 'a1', symbol: 'STARK', rogue: 'ignored' },
      fields: { shares: 10 },
    });
    expect(cache.storage.get('Position:a1__STARK', 'accountId')).toBe('a1');
    expect(cache.storage.get('Position:a1__STARK', 'symbol')).toBe('STARK');
    expect(cache.storage.has('Position:a1__STARK', 'rogue')).toBe(false);

    expect(() =>
      cache.patchRecord({ typename: 'Stock', id: 'STARK', fields: { __typename: 'Other' } }),
    ).toThrow(MissingRecordError);
    expect(() =>
      cache.patchRecord({ typename: 'Stock', id: 'STARK', fields: { symbol: 'OSCORP' } }),
    ).toThrow(MissingRecordError);
    expect(() => cache.patchRecord({ typename: '', id: '1', fields: { price: 1 } })).toThrow(
      MissingRecordError,
    );
    expect(() =>
      cache.patchRecord({ typename: 'Embedded', id: '1', fields: { price: 1 } }),
    ).toThrow(MissingRecordError);
    expect(() =>
      cache.patchRecord({ typename: 'Position', id: 'single', fields: { shares: 5 } }),
    ).toThrow(MissingRecordError);

    offPrice();
  });
});

describe('connectCacheStream', () => {
  it('applies pushed patches, guards dataEpoch during clearData flush, isolates restart errors, and cleans up on dispose', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Stock: ['symbol'] } });
    const pushes: ((patch: RecordPatch | readonly RecordPatch[]) => void)[] = [];
    let closes = 0;

    const feed: ExternalCacheStream = {
      subscribe(push) {
        pushes.push(push);
        return () => {
          closes += 1;
        };
      },
    };

    const disconnect = connectCacheStream(client, feed);
    expect(pushes).toHaveLength(1);

    pushes[0]!([
      { typename: 'Stock', id: 'STARK', fields: { price: 140 } },
      { typename: 'Stock', id: 'OSCORP', fields: { price: 85 } },
    ]);
    await flush();
    expect(client.cache.storage.get('Stock:STARK', 'price')).toBe(140);
    expect(client.cache.storage.get('Stock:OSCORP', 'price')).toBe(85);

    const offFlushProbe = client.cache.subscribe({
      key: 'Stock:STARK::flush-probe',
      rootType: 'Stock',
      parentID: 'Stock:STARK',
      selection: {
        fields: { price: { type: 'Float', modifiers: 'Float!', keyRaw: 'price', visible: true } },
      },
      variables: () => ({}),
      onMessage: () => {
        if (pushes.length === 1 && client.cache.dataEpoch > 0) {
          pushes[0]!({ typename: 'Stock', id: 'STARK', fields: { price: 777 } });
        }
      },
    });
    client.cache.clearData();
    offFlushProbe();

    expect(closes).toBe(1);
    expect(pushes).toHaveLength(2);
    expect(client.cache.storage.hasRecord('Stock:STARK')).toBe(false);

    pushes[0]!({ typename: 'Stock', id: 'STARK', fields: { price: 999 } });
    expect(client.cache.storage.hasRecord('Stock:STARK')).toBe(false);

    pushes[1]!({ typename: 'Stock', id: 'STARK', fields: { price: 145 } });
    expect(client.cache.storage.get('Stock:STARK', 'price')).toBe(145);

    disconnect();
    disconnect();
    expect(closes).toBe(2);

    pushes[1]!({ typename: 'Stock', id: 'STARK', fields: { price: 200 } });
    expect(client.cache.storage.get('Stock:STARK', 'price')).toBe(145);

    const restartErrors: unknown[] = [];
    let attempt = 0;
    let activeCount = 0;
    let nestedTriggered = false;
    let laterClearListenerRan = 0;
    const stopRestartTest = connectCacheStream(
      client,
      {
        subscribe(push) {
          attempt += 1;
          if (attempt === 2) {
            throw new Error('restart subscribe failed');
          }
          activeCount += 1;
          push({ typename: 'Stock', id: 'RETRY', fields: { price: attempt } });
          return () => {
            activeCount -= 1;
            if (!nestedTriggered) {
              nestedTriggered = true;
              client.cache.clearData();
              throw new Error('close threw');
            }
          };
        },
      },
      {
        onError: (error) => restartErrors.push(error),
      },
    );
    const stopLaterListener = client.cache.onDataCleared(() => {
      laterClearListenerRan += 1;
    });

    client.cache.clearData();
    expect(laterClearListenerRan).toBe(2);
    expect(activeCount).toBe(0);
    expect(restartErrors).toHaveLength(2);

    client.cache.clearData();
    expect(activeCount).toBe(1);
    expect(client.cache.storage.get('Stock:RETRY', 'price')).toBe(3);

    stopLaterListener();
    stopRestartTest();
    expect(activeCount).toBe(0);

    const secondCloses: number[] = [];
    connectCacheStream(
      client,
      {
        subscribe(push) {
          push({ typename: 'Stock', id: 'OSCORP', fields: { price: 90 } });
          return () => {
            secondCloses.push(1);
          };
        },
      },
      { restartOnClearData: false },
    );
    expect(client.cache.storage.get('Stock:OSCORP', 'price')).toBe(90);

    client.cache.clearData();
    expect(secondCloses).toHaveLength(0);

    client.dispose();
    expect(secondCloses).toHaveLength(1);

    expect(() =>
      client.patchRecord({ typename: 'Stock', id: 'STARK', fields: { price: 1 } }),
    ).toThrow(ClientDisposedError);
    expect(() => connectCacheStream(client, feed)).toThrow(ClientDisposedError);
  });

  it('maintains lifecycle and epoch invariants across arbitrary event sequences', () => {
    const commandArb = fc.oneof(
      fc.record({
        kind: fc.constant('pushLatest' as const),
        price: fc.integer({ min: 1, max: 500 }),
      }),
      fc.record({
        kind: fc.constant('pushStale' as const),
        price: fc.integer({ min: 501, max: 999 }),
      }),
      fc.record({ kind: fc.constant('clearData' as const), failOpen: fc.boolean() }),
      fc.constant({ kind: 'disconnect' as const }),
      fc.constant({ kind: 'dispose' as const }),
    );

    fc.assert(
      fc.property(fc.array(commandArb, { minLength: 1, maxLength: 30 }), (commands) => {
        const mock = createMockTransport();
        const client = createClient({ fetch: mock.fetch, keys: { Stock: ['symbol'] } });
        const handles: {
          readonly epoch: number;
          readonly push: (patch: RecordPatch) => void;
          closed: boolean;
        }[] = [];
        let activeSources = 0;
        let failNextOpen = false;
        let expectedPrice: number | undefined;
        let disconnected = false;
        let disposed = false;

        const disconnect = connectCacheStream(
          client,
          {
            subscribe(push) {
              if (failNextOpen) {
                throw new Error('transient reopen failure');
              }
              activeSources += 1;
              const handle = {
                epoch: client.cache.dataEpoch,
                push: (patch: RecordPatch) => push(patch),
                closed: false,
              };
              handles.push(handle);
              return () => {
                if (!handle.closed) {
                  handle.closed = true;
                  activeSources -= 1;
                }
              };
            },
          },
          { onError: () => {} },
        );

        for (const cmd of commands) {
          if (cmd.kind === 'pushLatest') {
            const latest = handles.at(-1);
            if (latest !== undefined) {
              latest.push({ typename: 'Stock', id: 'STARK', fields: { price: cmd.price } });
              if (
                !disconnected &&
                !disposed &&
                !latest.closed &&
                latest.epoch === client.cache.dataEpoch
              ) {
                expectedPrice = cmd.price;
              }
            }
          } else if (cmd.kind === 'pushStale') {
            const stale = handles.find((entry) => entry.epoch < client.cache.dataEpoch);
            if (stale !== undefined) {
              stale.push({ typename: 'Stock', id: 'STARK', fields: { price: cmd.price } });
            }
          } else if (cmd.kind === 'clearData') {
            if (!disposed) {
              failNextOpen = cmd.failOpen;
              client.cache.clearData();
              failNextOpen = false;
              expectedPrice = undefined;
            }
          } else if (cmd.kind === 'disconnect') {
            disconnect();
            disconnected = true;
          } else {
            client.dispose();
            disposed = true;
          }

          expect(activeSources).toBeLessThanOrEqual(1);
          expect(disconnected || disposed ? activeSources : 0).toBe(0);
          expect(disposed ? expectedPrice : client.cache.storage.get('Stock:STARK', 'price')).toBe(
            expectedPrice,
          );
        }

        client.dispose();
        expect(activeSources).toBe(0);
      }),
      { numRuns: 50 },
    );
  });

  it('closes the source immediately if the client is disposed synchronously inside subscribe', () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Stock: ['symbol'] } });
    let closed = 0;

    connectCacheStream(client, {
      subscribe() {
        client.dispose();
        return () => {
          closed += 1;
        };
      },
    });

    expect(closed).toBe(1);
  });
});
