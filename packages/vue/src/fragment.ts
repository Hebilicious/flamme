/**
 * `useFragment` (§8.4, D3).
 *
 * The parent hands the child its own masked object; the child reads
 * ``reference[' $fragments'][<Name>]`` and subscribes at **fragment** granularity, keyed on the parent
 * record and the fragment's own hash. The read is synchronous at setup, which is what makes SSR and
 * hydration one pass, and the reference is watched so a different record (or different fragment
 * arguments) re-reads and re-registers.
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
} from 'vue';
import {
  MissingFragmentSpreadError,
  fragmentKey,
  isFragmentRef,
  isPending,
  type Artifact,
  type ArtifactData,
  type ArtifactKey,
  type FragmentReference,
  type QueryResult,
} from '@flamme/runtime';

import { useFlamme } from './client.js';
import { warnOnce } from './dev.js';
import { isRecord, sameVariables } from './keys.js';

/** The reactive fragment handle: the fragment's own data and its parent's pending state. */
export interface FragmentHandle<TData> {
  /** The fragment's masked selection, or `null` when the parent did not spread the fragment. */
  readonly data: ComputedRef<TData | null>;
  /** The parent's frame for this fragment is a placeholder, or the read produced a loading frame. */
  readonly pending: ComputedRef<boolean>;
  /**
   * Some of the fragment's fields are absent from the cache (§5.4). This is the signal a
   * `@defer`ed fragment reports before its patch lands: the reference exists, the fields do not, and
   * `data` is an object with them missing rather than `null`.
   */
  readonly partial: ComputedRef<boolean>;
}

/** Reads the ` $fragments` entry a masked parent carries for one fragment (§3.2, D3). */
function spreadOf(value: unknown, name: string): FragmentReference | null {
  if (!isRecord(value)) {
    return null;
  }
  const marker = value[fragmentKey];
  if (!isRecord(marker)) {
    return null;
  }
  const entry = marker[name];
  return isFragmentRef(entry) ? entry : null;
}

/** `true` when two references address the same record with the same variables. */
function sameReference(left: FragmentReference, right: FragmentReference): boolean {
  return left.parent === right.parent && sameVariables(left.variables, right.variables);
}

/** A parent record id for the diagnostic, or `unknown` when the value carries none. */
function parentOf(value: unknown): string {
  if (isRecord(value) && typeof value['id'] === 'string') {
    return value['id'];
  }
  if (isRecord(value) && typeof value['id'] === 'number') {
    return String(value['id']);
  }
  return 'unknown';
}

/**
 * Subscribes to one fragment of one parent record. Returns `null` data (and `pending: false`) when the
 * parent did not spread the fragment: the type system makes that a compile error, so the runtime
 * warning is the only signal left (§8.4, FLM4002).
 */
export function useFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
): FragmentHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useFlamme();
  // The generated document is `Artifact<'fragment', TData, never, TKey>`; the generic `A` only
  // guarantees the constraint, so it is re-typed once at this boundary (§3.1).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const result = shallowRef<QueryResult<TData> | null>(null);
  let current: FragmentReference | null = null;
  let unsubscribe: (() => void) | null = null;

  function detach(): void {
    unsubscribe?.();
    unsubscribe = null;
    current = null;
  }

  /** Re-reads and re-registers whenever the reference (or its variables) changes. */
  function update(incoming: unknown): void {
    const next = spreadOf(incoming, artifact.name);
    if (next === null) {
      detach();
      result.value = null;
      if (incoming !== null && incoming !== undefined) {
        const error = new MissingFragmentSpreadError(
          `useFragment(${artifact.name}) was handed a parent without a \`${artifact.name}\` spread; ` +
            'add `...' +
            artifact.name +
            '` to the parent document or guard the prop with `isLoaded`',
          artifact.name,
          parentOf(incoming),
        );
        warnOnce(`missing-spread:${artifact.name}`, `${error.message} (${error.code})`);
      }
      return;
    }
    if (current !== null && sameReference(current, next)) {
      return;
    }
    detach();
    current = next;
    result.value = client.readFragment<TData, ArtifactKey<A>>(document, next);
    unsubscribe = client.subscribeFragment<TData, ArtifactKey<A>>(document, next, (value) => {
      result.value = value;
    });
  }

  const stopReference = watch(() => toValue(reference), update, { immediate: true, flush: 'pre' });

  function dispose(): void {
    stopReference();
    detach();
  }

  // `getCurrentScope()` is `undefined` (not `null`) outside a scope, so the check is truthiness
  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    warnOnce(
      'detached-use',
      'useFragment() was called outside a component scope (a plain function, a test or a route loader); ' +
        'the subscription is retained by the client and disposed with it (D6, §8.10).',
    );
  }

  const data = computed(() => result.value?.data ?? null);
  const pending = computed(() => {
    const value = toValue(reference);
    if (value !== null && value !== undefined && isPending(value)) {
      return true;
    }
    return data.value !== null && isPending(data.value);
  });

  return { data, pending, partial: computed(() => result.value?.partial ?? false) };
}
