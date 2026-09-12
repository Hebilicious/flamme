/**
 * `@houdini-vue/vue` — Vue composables and bindings for Houdini artifacts.
 *
 * Scaffolding placeholder: reactive query/mutation hooks land here.
 */
import { ref, type Ref } from 'vue';

import type { RuntimeStore } from '@houdini-vue/runtime';

/** Reactive handle returned by {@link useStore}. */
export interface StoreHandle {
  /** Store identifier. */
  readonly name: string;
  /** Reactive list of cached keys. */
  readonly keys: Ref<readonly string[]>;
  /** Re-reads the key list from the underlying store. */
  refresh(): void;
}

/** Wraps a {@link RuntimeStore} in a reactive handle. */
export function useStore(store: RuntimeStore): StoreHandle {
  const keys = ref<readonly string[]>(store.keys());

  return {
    name: store.name,
    keys,
    refresh: () => {
      keys.value = store.keys();
    },
  };
}
