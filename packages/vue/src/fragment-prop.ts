/**
 * Runtime-validated Vue prop helper for fragment keys (`fragmentProp(Doc, options?)`).
 *
 * `@vue/compiler-sfc` resolves type-only `defineProps<{ item: Item$key }>()` from disk without
 * invoking TypeScript 7.1 content mappers, so types imported directly from `.gql` files degrade to
 * `{ type: null }` under type-only prop syntax. `fragmentProp()` emits a plain runtime prop
 * descriptor that needs zero external SFC type resolution, carries the exact `ArtifactKey<A>`
 * compile-time type through `PropType`, and validates the ` $fragments` marker at runtime.
 */
import type { PropType } from 'vue';
import {
  fragmentKey,
  isFragmentRef,
  type Artifact,
  type ArtifactKey,
} from '@flamme-graphql/runtime';

import { isRecord } from './keys.js';

/** Runtime prop descriptor produced by {@link fragmentProp}. */
export interface FragmentPropDescriptor<TProp, TRequired extends boolean> {
  readonly type: PropType<TProp>;
  readonly required: TRequired;
  readonly validator: (value: unknown) => boolean;
}

/** Options for {@link fragmentProp}. */
export interface FragmentPropOptions {
  /** Allow `null` alongside the fragment key (e.g. while a parent query is pending). */
  readonly nullable?: boolean;
  /** Whether the prop is required (`true` by default). */
  readonly required?: boolean;
}

/** Checks that `value` carries a valid ` $fragments[name]` marker entry. */
function hasFragmentKey(value: unknown, name: string): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const marker = value[fragmentKey];
  if (!isRecord(marker)) {
    return false;
  }
  const entry = marker[name];
  return entry === undefined ? name in marker : isFragmentRef(entry);
}

/**
 * Builds a Vue runtime prop descriptor for a fragment artifact's masked `$key` prop.
 *
 * Works with any prop name, nullable/optional props, and direct `.gql` imports under both
 * `@vue/compiler-sfc` and Vize without requiring generated `.d.ts` files on disk.
 */
export function fragmentProp<A extends Artifact<'fragment'>>(
  artifact: A,
  options?: { readonly nullable?: false; readonly required?: true },
): FragmentPropDescriptor<ArtifactKey<A>, true>;
export function fragmentProp<A extends Artifact<'fragment'>>(
  artifact: A,
  options: { readonly nullable: true; readonly required?: true },
): FragmentPropDescriptor<ArtifactKey<A> | null, true>;
export function fragmentProp<A extends Artifact<'fragment'>>(
  artifact: A,
  options: { readonly nullable?: false; readonly required: false },
): FragmentPropDescriptor<ArtifactKey<A> | undefined, false>;
export function fragmentProp<A extends Artifact<'fragment'>>(
  artifact: A,
  options: { readonly nullable: true; readonly required: false },
): FragmentPropDescriptor<ArtifactKey<A> | null | undefined, false>;
export function fragmentProp<A extends Artifact<'fragment'>>(
  artifact: A,
  options?: FragmentPropOptions,
): FragmentPropDescriptor<ArtifactKey<A> | null | undefined, boolean> {
  const nullable = options?.nullable === true;
  const required = options?.required ?? true;
  const name = artifact.name;
  return {
    type: (nullable ? [Object, null] : Object) as PropType<ArtifactKey<A> | null | undefined>,
    required,
    validator(value: unknown): boolean {
      if (value === undefined) {
        return !required;
      }
      if (value === null) {
        return nullable;
      }
      return hasFragmentKey(value, name);
    },
  };
}
