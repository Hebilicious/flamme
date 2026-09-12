/**
 * C2 (adversarial review §1.1): one throwing listener must not abort the flush.
 *
 * The dirty set is cleared before the listeners run, so a throw used to lose every later update in
 * the same flush and, because the production flush runs in `queueMicrotask`, escape as an uncaught
 * exception. The registry now isolates each listener, finishes the flush, and reports the failure
 * through `onListenerError` (or one aggregated `console.error` when no hook is installed).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Cache, type FragmentKey, type Variables } from '../../src/index.js';
import { CONFIG, infoSelection, speciesPayload, spriteInfoSelection } from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
const FIRST: FragmentKey = `${SPECIES}::a`;
const SECOND: FragmentKey = `${SPECIES}::b`;

/** A cache with one record and two subscriptions on the same field; `a` throws. */
function twoKeys(): { cache: Cache; calls: string[]; errors: { error: unknown; key: FragmentKey }[] } {
  const cache = new Cache(CONFIG);
  cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
  const calls: string[] = [];
  const errors: { error: unknown; key: FragmentKey }[] = [];
  cache.onListenerError = (error, key) => {
    errors.push({ error, key });
  };
  for (const [key, name] of [
    [FIRST, 'a'],
    [SECOND, 'b'],
  ] as const) {
    cache.subscribe({
      key,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {
        calls.push(name);
        if (name === 'a') {
          throw new Error('listener boom');
        }
      },
    });
  }
  return { cache, calls, errors };
}

describe('C2 — listener isolation in a flush (§6.6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls every later listener and reports the failure through the hook', () => {
    const { cache, calls, errors } = twoKeys();
    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'one' },
    });

    expect(() => {
      cache.flush();
    }).not.toThrow();
    expect(calls).toEqual(['a', 'b']);
    expect(errors).toHaveLength(1);
    const reported = errors[0];
    expect(reported).toBeDefined();
    if (reported === undefined) {
      throw new Error('the throwing listener was not reported through the hook');
    }
    expect(reported.error).toBeInstanceOf(Error);
    if (!(reported.error instanceof Error)) {
      throw new Error('the reported listener failure is not an Error');
    }
    expect(reported.error.message).toBe('listener boom');
    expect(reported.key).toBe(FIRST);
  });

  it('aggregates into one console.error when no hook is installed', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cache = new Cache(CONFIG);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    let later = 0;
    cache.subscribe({
      key: FIRST,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {
        throw new Error('boom');
      },
    });
    cache.subscribe({
      key: SECOND,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {
        later += 1;
      },
    });
    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'one' },
    });

    cache.flush();
    expect(later).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    // the aggregate names the failing keys in its report, not only in the message
    expect(JSON.stringify(spy.mock.calls[0]?.[1])).toContain(FIRST);
  });

  it('never throws out of the microtask flush', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cache, calls } = twoKeys();
    cache.onListenerError = undefined;
    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'one' },
    });

    // the write scheduled the flush; an uncaught throw here fails the test run
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(['a', 'b']);
    spy.mockRestore();
  });

  it('a throwing hook cannot starve later listeners either', () => {
    const { cache, calls } = twoKeys();
    cache.onListenerError = () => {
      throw new Error('hook boom');
    };
    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'one' },
    });
    expect(() => {
      cache.flush();
    }).not.toThrow();
    expect(calls).toEqual(['a', 'b']);
  });
});
