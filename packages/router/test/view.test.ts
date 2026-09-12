/**
 * The stable cache view the loader returns (`src/view.ts`).
 *
 * The loader's `data` is a vue-router `shallowRef` assigned once at commit, so the object it holds
 * must keep its identity while its contents follow the cache: these tests pin the identity, the
 * key removal, the null/array fallback and that a Vue effect actually re-runs on a sync.
 */
import { effect, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';

import { createCacheView } from '../src/view.js';

interface Hello {
  readonly message: string;
  readonly extra?: string;
}

describe('createCacheView', () => {
  it('is null until a read has data, then exposes the read fields', () => {
    const view = createCacheView<Hello>();

    expect(view.value).toBeNull();
    view.sync({ message: 'hello' });
    expect(view.value?.message).toBe('hello');
  });

  it('keeps the object identity across syncs and updates the contents in place', () => {
    const view = createCacheView<Hello>();
    view.sync({ message: 'hello' });
    const first = view.value;

    view.sync({ message: 'updated' });

    expect(view.value).toBe(first);
    expect(view.value?.message).toBe('updated');
  });

  it('drops fields the new read no longer selects', () => {
    const view = createCacheView<Hello>();
    view.sync({ message: 'hello', extra: 'gone' });

    expect(view.value?.extra).toBe('gone');
    view.sync({ message: 'hello' });
    const value = view.value;
    expect(value !== null && 'extra' in value).toBe(false);
  });

  it('clears back to null when a later read has no data, and refills again', () => {
    const view = createCacheView<Hello>();
    view.sync({ message: 'hello' });

    view.sync(null);
    expect(view.value).toBeNull();

    view.sync({ message: 'again' });
    expect(view.value?.message).toBe('again');
  });

  it('treats a non-record read (an array) as no data', () => {
    const view = createCacheView<Hello>();
    view.sync({ message: 'hello' });

    view.sync([1, 2, 3]);
    expect(view.value).toBeNull();
  });

  it('is reactive: a Vue effect re-runs when a sync changes a field', async () => {
    const view = createCacheView<Hello>();
    view.sync({ message: 'hello' });
    const seen: string[] = [];
    const stop = effect(() => {
      seen.push(view.value?.message ?? 'none');
    });

    view.sync({ message: 'updated' });
    await nextTick();

    expect(seen).toEqual(['hello', 'updated']);
    stop();
  });
});
