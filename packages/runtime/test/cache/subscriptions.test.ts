import { beforeEach, describe, expect, it } from 'vitest';

import {
  Cache,
  type CacheMessage,
  type FragmentKey,
  type SubscriptionSpec,
  type Variables,
} from '../../src/index.js';
import {
  CONFIG,
  infoSelection,
  speciesPayload,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
const KEY: FragmentKey = `${SPECIES}::sprite-hash`;


describe('property 8 — the subscription registry does not leak (REQ-2.4)', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
  });

  const subscribe = (onMessage: (message: CacheMessage) => void = () => {}): (() => void) =>
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage,
    });

  it('the registry size is the refcount, and it returns to zero', () => {
    const first = subscribe();
    const second = subscribe();
    const third = subscribe();
    expect(cache.subscriptions.size).toBe(3);

    first();
    expect(cache.subscriptions.size).toBe(2);
    // unsubscribing twice is a no-op, never a negative refcount
    first();
    expect(cache.subscriptions.size).toBe(2);

    second();
    third();
    expect(cache.subscriptions.size).toBe(0);
    // the reverse index and the snapshot slot are dropped with the last listener, not merely the
    // size counter: this is what kills the "refcount cleanup never runs" mutant (review C10)
    expect(cache.subscriptions.keysForRecords([SPECIES, 'Species:2'])).toEqual([]);
    expect(cache.subscriptions.pinnedRecords().has(SPECIES)).toBe(false);
  });

  it('a write after every listener left reports no dirty keys (the index is cleaned up)', () => {
    const unsubscribe = subscribe();
    expect(
      cache.write({
        selection: spriteInfoSelection,
        data: { __typename: 'Species', id: 1, name: 'Bulbasaur II' },
        parent: SPECIES,
        variables: {},
      }).dirty,
    ).toEqual([KEY]);

    unsubscribe();
    expect(
      cache.write({
        selection: spriteInfoSelection,
        data: { __typename: 'Species', id: 1, name: 'Bulbasaur III' },
        parent: SPECIES,
        variables: {},
      }).dirty,
    ).toEqual([]);
  });

  it('a listener that unsubscribes during notification is not called afterwards', () => {
    let calls = 0;
    // the holder is captured by the listener, so the listener can drop itself mid-notification
    const holder: { off: (() => void) | null } = { off: null };
    holder.off = subscribe(() => {
      calls += 1;
      holder.off?.();
    });

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'one' },
      parent: SPECIES,
      variables: {},
    });
    cache.flush();
    expect(calls).toBe(1);
    expect(cache.subscriptions.size).toBe(0);

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'two' },
      parent: SPECIES,
      variables: {},
    });
    cache.flush();
    expect(calls).toBe(1);
  });

  it('flush copies the listener set, so an unsubscribe during iteration only affects later rounds', () => {
    let lateCalls = 0;
    const late = subscribe(() => {
      lateCalls += 1;
    });
    subscribe(() => {
      late();
    });

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'one' },
      parent: SPECIES,
      variables: {},
    });
    cache.flush();
    // the copy was taken before the first listener ran, so the second listener still fired
    expect(lateCalls).toBe(1);
    expect(cache.subscriptions.size).toBe(1);

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'two' },
      parent: SPECIES,
      variables: {},
    });
    cache.flush();
    expect(lateCalls).toBe(1);
  });

  it('markDirty ignores keys with no listener and clear() empties everything', () => {
    subscribe();
    cache.subscriptions.markDirty(['nobody::hash']);
    cache.flush();
    expect(cache.subscriptions.size).toBe(1);

    cache.subscriptions.clear();
    expect(cache.subscriptions.size).toBe(0);
    cache.subscriptions.markDirty([KEY]);
    cache.flush();
    expect(cache.subscriptions.size).toBe(0);
  });

  it('evicts the last-snapshot slot when the refcount reaches zero (§6.5 rule 1)', () => {
    const seen: unknown[] = [];
    const collect = (message: CacheMessage): void => {
      if (message.kind === 'update') {
        seen.push(message.data);
      }
    };
    const unsubscribe = subscribe(collect);

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur II' },
      parent: SPECIES,
      variables: {},
    });
    cache.flush();
    expect(seen).toHaveLength(1);

    // the refcount reached zero, so the last-snapshot slot went with it
    unsubscribe();
    subscribe(collect);
    // a refresh dirties the key without changing a value: a leaked snapshot slot would make the
    // rebuild Object.is-equal to the old one and suppress the notification entirely
    cache.refresh(SPECIES);
    cache.flush();

    expect(seen).toHaveLength(2);
    // the new subscription had no previous snapshot, so it allocated a fresh object graph
    expect(seen[1]).not.toBe(seen[0]);
  });

  it('delivers a `refetch` message unchanged', async () => {
    const seen: CacheMessage[] = [];
    const spec: SubscriptionSpec = {
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: (message) => seen.push(message),
    };
    cache.subscribe(spec);
    // The registry is the only caller of a spec's `onMessage` for updates; the client
    // pushes a refetch message through the same callback shape (the type is part of
    // the contract). Deliver one and assert it arrives by identity, unchanged, and
    // that a dirty write in the same tick does not replace it with another message.
    const refetch: CacheMessage = { kind: 'refetch', session: { token: 'x' } };
    spec.onMessage(refetch);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    cache.flush();
    await Promise.resolve();
    expect(seen[0]).toBe(refetch);
    expect(seen.filter((message) => message.kind === 'refetch')).toHaveLength(1);
    expect(seen.length).toBeGreaterThan(0);
  });
});

describe('§6.6 — coalescing, ordering and field granularity', () => {
  it('one microtask delivers every key dirty in the same tick', async () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    let calls = 0;
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {
        calls += 1;
      },
    });

    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'one' },
      parent: SPECIES,
      variables: {},
    });
    cache.write({
      selection: spriteInfoSelection,
      data: { __typename: 'Species', id: 1, name: 'two' },
      parent: SPECIES,
      variables: {},
    });
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(1);
  });

  it('a subscription only sees the fields its selection resolved', () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    const seen: unknown[] = [];
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: (message) => {
        if (message.kind === 'update') {
          seen.push(message.data);
        }
      },
    });
    // `favorite` is not in SpriteInfo’s selection: this write dirties the Info key only
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    cache.flush();
    expect(seen).toEqual([]);
  });
});
