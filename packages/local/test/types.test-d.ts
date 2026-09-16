/**
 * The persist options' types.
 *
 * `LocalFirstOptions.persist` is the one seam the fix adds to the public surface, so it is pinned
 * here: the two numbers are optional, the scheduler is the package's own `LocalScheduler`, and a
 * caller who passes the wrong shape gets a compile error rather than a silently ignored option.
 */
import { expectTypeOf, test } from 'vitest';

import { createLocalFirst } from '@flamme/local';
import type {
  LocalFirst,
  LocalFirstOptions,
  LocalPersistOptions,
  LocalScheduler,
} from '@flamme/local';

const schedule: LocalScheduler = (run: () => void, delayMs: number): (() => void) => {
  expectTypeOf(delayMs).toEqualTypeOf<number>();
  run();
  return () => undefined;
};

test('the persist options are the documented optional members', () => {
  expectTypeOf<LocalPersistOptions['delayMs']>().toEqualTypeOf<number | undefined>();
  expectTypeOf<LocalPersistOptions['maxDelayMs']>().toEqualTypeOf<number | undefined>();
  expectTypeOf<LocalPersistOptions['schedule']>().toEqualTypeOf<LocalScheduler | undefined>();
  expectTypeOf<LocalFirstOptions['persist']>().toEqualTypeOf<LocalPersistOptions | undefined>();
  expectTypeOf<LocalPersistOptions>().toExtend<object>();

  const options: LocalFirstOptions = {
    persist: { delayMs: 0, maxDelayMs: 0, schedule },
  };
  expectTypeOf(options.persist).toEqualTypeOf<LocalPersistOptions | undefined>();

  // @ts-expect-error a window is a number, not a string
  const wrong: LocalPersistOptions = { delayMs: '250' };
  expectTypeOf(wrong).toEqualTypeOf<LocalPersistOptions>();

  const store: LocalFirst = createLocalFirst({ ...options, events: null });
  // bound first: the members are read off a live store, and `unbound-method` is right to ask
  const schedulePersist: () => void = store.schedulePersist.bind(store);
  const persist: () => Promise<void> = store.persist.bind(store);
  expectTypeOf(schedulePersist).toEqualTypeOf<() => void>();
  expectTypeOf(persist).toEqualTypeOf<() => Promise<void>>();
  store.dispose();
});

test('the default scheduler is the only optional seam, not a required one', () => {
  expectTypeOf<LocalPersistOptions>().toEqualTypeOf<{
    readonly delayMs?: number;
    readonly maxDelayMs?: number;
    readonly schedule?: LocalScheduler;
  }>();
});
