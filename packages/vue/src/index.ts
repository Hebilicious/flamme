/**
 * `@houdini-vue/vue` — Vue composables and bindings for Houdini artifacts.
 *
 * Scaffolding placeholder: the reactive query/fragment/mutation composables land
 * with `slice/vue-bindings`. This module deliberately imports no workspace
 * package, so another slice replacing a contract cannot break it.
 */
import { ref, type Ref } from 'vue';

/**
 * The slice of a runtime store this placeholder reads.
 *
 * Scaffolding placeholder for the runtime store contract; `slice/vue-bindings`
 * replaces it with the real `@houdini-vue/runtime` store type.
 */
export interface PlaceholderStore {
  /** Store identifier. */
  readonly name: string;
  /** Snapshot of the keys currently held by the store. */
  keys(): readonly string[];
}

/** Reactive handle returned by {@link useStore}. */
export interface StoreHandle {
  /** Store identifier. */
  readonly name: string;
  /** Reactive list of cached keys. */
  readonly keys: Ref<readonly string[]>;
  /** Re-reads the key list from the underlying store. */
  refresh(): void;
}

/**
 * Wraps a store in a reactive handle.
 *
 * Scaffolding placeholder replaced by `slice/vue-bindings`.
 */
export function useStore(store: PlaceholderStore): StoreHandle {
  const keys = ref<readonly string[]>(store.keys());

  return {
    name: store.name,
    keys,
    refresh: () => {
      keys.value = store.keys();
    },
  };
}
