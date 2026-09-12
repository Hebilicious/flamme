/**
 * `@houdini-vue/runtime` — network layer, normalized cache and stores.
 *
 * Scaffolding placeholder: the real cache and store implementation lands here.
 */
import { createArtifact, type Artifact } from '@houdini-vue/core';

/** Minimal normalized store contract, keyed by artifact name. */
export interface RuntimeStore {
  /** Store identifier, usually the operation name. */
  readonly name: string;
  /** Returns the cached artifact for `key`, if any. */
  get(key: string): Artifact | undefined;
  /** Stores `value` under `key`. */
  set(key: string, value: Artifact): void;
  /** All keys currently held by the store. */
  keys(): readonly string[];
}

/** Creates an empty in-memory store. */
export function createStore(name: string): RuntimeStore {
  const entries = new Map<string, Artifact>();

  return {
    name,
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
    },
    keys: () => [...entries.keys()],
  };
}

/** Builds an artifact through `@houdini-vue/core` and writes it into `store`. */
export function seedStore(store: RuntimeStore, name: string, code: string): Artifact {
  const artifact = createArtifact(name, code);
  store.set(name, artifact);
  return artifact;
}
