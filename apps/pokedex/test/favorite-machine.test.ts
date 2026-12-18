/**
 * The favourite state machine, transition by transition.
 *
 * These are the rules the star, the dex rows and the favourites drawer all read
 * (`src/favorite-machine.ts`), so they are tested where they are written rather than through three
 * components. The reported defect is the last describe block: *the star is untoggled while the
 * Pokémon sits in the favourites drawer*.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  confirmFavorite,
  favoriteFailure,
  favoriteStateOf,
  favoriteValue,
  inFavorites,
  queueFavorite,
  reconcileFavorite,
  reconcileFavorites,
  rejectFavorite,
  requestFavorite,
  resetFavoriteState,
  retryFavorite,
} from '../src/favorite-machine.js';

afterEach(() => {
  resetFavoriteState();
});

describe('the transitions', () => {
  it('request moves to writing, and the machine holds the optimistic value', () => {
    expect(requestFavorite(1, true)).toEqual({
      write: true,
      discard: null,
      epoch: expect.any(Number),
      seq: expect.any(Number),
    });
    expect(favoriteStateOf(1)).toMatchObject({ status: 'writing', favorite: true });
    expect(favoriteValue(1, false)).toBe(true);
  });

  it('a request for the value already held writes nothing', () => {
    reconcileFavorite(1, true);
    expect(requestFavorite(1, true)).toEqual({
      write: false,
      discard: null,
      epoch: expect.any(Number),
      seq: expect.any(Number),
    });
    expect(favoriteStateOf(1)).toMatchObject({ status: 'syncedOn' });

    requestFavorite(2, true);
    expect(requestFavorite(2, true)).toEqual({
      write: false,
      discard: null,
      epoch: expect.any(Number),
      seq: expect.any(Number),
    });
    expect(favoriteStateOf(2)).toMatchObject({ status: 'writing', favorite: true });

    queueFavorite(2);
    expect(requestFavorite(2, true)).toEqual({
      write: false,
      discard: null,
      epoch: expect.any(Number),
      seq: expect.any(Number),
    });
    expect(favoriteStateOf(2)).toMatchObject({ status: 'queued', favorite: true });
  });

  it('confirm adopts the server’s answer, even when it is the opposite of the request', () => {
    requestFavorite(1, true);
    confirmFavorite(1, false);
    expect(favoriteStateOf(1)).toMatchObject({ status: 'syncedOff', favorite: false });
    expect(favoriteValue(1, true)).toBe(false);
  });

  it('queue keeps the optimistic value while the store owns the write', () => {
    requestFavorite(1, true);
    queueFavorite(1);
    expect(favoriteStateOf(1)).toMatchObject({ status: 'queued', favorite: true, entryId: null });
  });

  it('reject parks the reader’s value with the reason and the queue entry, and does not flip it back', () => {
    requestFavorite(1, true);
    rejectFavorite(1, 'the star is on strike', 'entry-1');
    expect(favoriteStateOf(1)).toMatchObject({
      status: 'failed',
      favorite: true,
      reason: 'the star is on strike',
      entryId: 'entry-1',
    });
    expect(favoriteValue(1, false)).toBe(true);
    expect(favoriteFailure(1)).toMatchObject({ favorite: true, entryId: 'entry-1' });
  });

  it('retry re-arms the parked value and names the entry to drop', () => {
    requestFavorite(1, true);
    rejectFavorite(1, 'nope', 'entry-1');
    expect(retryFavorite(1)).toEqual({
      favorite: true,
      discard: 'entry-1',
      epoch: expect.any(Number),
      seq: expect.any(Number),
    });
    expect(favoriteStateOf(1)).toMatchObject({ status: 'writing', favorite: true, reason: null });
    expect(retryFavorite(1)).toBeNull();
  });

  it('ignores an answer for a request a newer one has superseded', () => {
    const first = requestFavorite(1, true);
    const second = requestFavorite(1, false);
    expect(second.seq).toBeGreaterThan(first.seq);

    queueFavorite(1, second.epoch, second.seq);
    confirmFavorite(1, true, first.epoch, first.seq);
    expect(favoriteValue(1, true)).toBe(false);
    expect(favoriteStateOf(1)).toMatchObject({ status: 'queued', favorite: false });
  });

  it('drops a transition made before the state was reset', () => {
    const request = requestFavorite(1, true);
    resetFavoriteState();
    confirmFavorite(1, true, request.epoch, request.seq);
    expect(favoriteStateOf(1)).toBeNull();
  });

  it('a client that already holds the value the server refuses keeps it parked', () => {
    requestFavorite(4, true);
    rejectFavorite(4, 'refused', null);
    reconcileFavorite(4, false);
    expect(favoriteValue(4, false)).toBe(true);
    expect(favoriteStateOf(4)).toMatchObject({ status: 'failed', favorite: true });
  });
});

describe('reconciling with the reads', () => {
  it('a read seeds an unknown species and is adopted by a settled one', () => {
    reconcileFavorite(1, true);
    expect(favoriteStateOf(1)).toMatchObject({ status: 'syncedOn' });
    reconcileFavorite(1, false);
    expect(favoriteStateOf(1)).toMatchObject({ status: 'syncedOff' });
  });

  it('a read cannot outrank a write in flight', () => {
    requestFavorite(1, true);
    reconcileFavorite(1, false);
    expect(favoriteValue(1, false)).toBe(true);
  });

  it('the favourites list is the membership truth', () => {
    reconcileFavorites([4]);
    reconcileFavorite(4, false);
    expect(favoriteValue(4, false)).toBe(true);
    reconcileFavorites([]);
    expect(favoriteValue(4, true)).toBe(false);
  });

  it('the list does not overwrite a local intent', () => {
    requestFavorite(4, false);
    reconcileFavorites([4]);
    expect(favoriteValue(4, true)).toBe(false);
  });
});

describe('the drawer and the star read one state', () => {
  it('reports membership from the machine, not from a second list', () => {
    reconcileFavorites([1, 2]);
    expect(inFavorites(1)).toBe(true);
    expect(inFavorites(2)).toBe(true);
    requestFavorite(1, false);
    expect(inFavorites(1)).toBe(false);
    expect(favoriteValue(1, true)).toBe(false);
    rejectFavorite(1, 'refused', 'entry-9');
    expect(inFavorites(1)).toBe(false);
    expect(favoriteFailure(1)).not.toBeNull();
  });

  it('never renders untoggled for a species the list holds', () => {
    reconcileFavorites([1]);
    for (const step of [
      () => reconcileFavorite(1, false),
      () => reconcileFavorite(1, true),
      () => reconcileFavorites([1]),
      () => reconcileFavorite(1, false),
    ]) {
      step();
      expect(favoriteValue(1, false)).toBe(true);
      expect(inFavorites(1)).toBe(true);
    }
  });
});
