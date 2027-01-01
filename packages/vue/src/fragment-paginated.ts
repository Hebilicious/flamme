/**
 * `usePaginatedFragment` (§8.3, §6.8): page surface for a fragment that owns a `@paginate` field.
 *
 * A fragment that owns a `@paginate` field gets the page surface on top of `useFragment`: the
 * compiler emits a companion document (`<FragmentName>_Pagination_Query`) on
 * `artifact.paginationArtifact`, and `Client.fetchFragmentPage` lands a page on the **owner**
 * record. The new edges therefore arrive through `useFragment`'s own subscription, and the handle
 * here never owns a store.
 */
import {
  computed,
  shallowRef,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';
import {
  extractPageInfo,
  type Artifact,
  type ArtifactData,
  type ArtifactKey,
  type Client,
  type FragmentReference,
  type PageInfo,
  type Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';
import { useFragment } from './fragment.js';
import { spreadOf, type FragmentHandle } from './fragment-shared.js';
import { DEFERRED_RETRY_TARGETS, isRecord } from './keys.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** The reactive paginated-fragment handle of §8.3: the fragment handle plus the page surface. */
export interface PaginatedFragmentHandle<TData> extends FragmentHandle<TData> {
  /**
   * The connection's `pageInfo`, read off the fragment's own data at `artifact.refetch.path`, or
   * `null` when the artifact has no `refetch` spec **or** its method is `offset`.
   *
   * An offset list has no cursors and no `pageInfo` at all (Houdini never computes one), which is
   * also why `useQuery` has no `pageInfo` on that handle: `extractPageInfo` over a plain list would
   * report an all-false page that keeps an arrow alive.
   */
  readonly pageInfo: ComputedRef<PageInfo | null>;
  /** `pageInfo.hasNextPage` under the cursor guard; `false` for a fragment with no page surface. */
  readonly hasNextPage: ComputedRef<boolean>;
  /** `pageInfo.hasPreviousPage` under the cursor guard. Cursor pagination only. */
  readonly hasPreviousPage?: ComputedRef<boolean>;
  /** A next-page request is in flight. */
  readonly loadingNextPage: ComputedRef<boolean>;
  /** A previous-page request is in flight. Cursor pagination only. */
  readonly loadingPreviousPage?: ComputedRef<boolean>;
  /** Fetches the next page and merges it into the owner record; the fragment's read gains the edges. */
  loadNextPage(): Promise<void>;
  /** Fetches the previous page and merges it into the owner record. Cursor pagination only. */
  loadPreviousPage?(): Promise<void>;
}

/** The `usePaginatedFragment` options. */
export interface PaginatedFragmentOptions {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client;
  /**
   * `false` makes the page methods inert (no request, no loading flag). Default `true`. The read
   * surface (`data`, `pending`, `partial`, `pageInfo`) is unaffected.
   */
  readonly enabled?: MaybeRefOrGetter<boolean>;
}

/**
 * The page surface of a fragment that owns a `@paginate` field (§8.3, §6.8).
 *
 * The **method** the compiler recorded decides the surface, exactly as it does for `useQuery`: a
 * cursor connection gets `pageInfo` and both arrows, an offset list gets `loadNextPage` with
 * `limit`/`offset` and nothing cursor-shaped. A page request runs through
 * `Client.fetchFragmentPage`, which merges the companion's defaults, the owner record's key fields
 * and the fragment's own variables into the page input and writes the response to the **owner**
 * record, so `useFragment`'s subscription is what delivers the new edges.
 */
export function usePaginatedFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: PaginatedFragmentOptions,
): PaginatedFragmentHandle<ArtifactData<A>> {
  const client = useClientFor(artifact, options?.client);
  const fragment = useFragment(reference, artifact, options);
  const refetch = artifact.refetch;
  const method = refetch?.method ?? 'cursor';
  const pageSize = refetch?.pageSize ?? 0;
  const path = refetch?.path ?? [];
  const companion = artifact.paginationArtifact;
  const loadingNext = shallowRef(false);
  const loadingPrevious = shallowRef(false);

  const pageInfo = computed<PageInfo | null>(() => {
    if (refetch === undefined || method === 'offset') {
      return null;
    }
    const info = extractPageInfo(fragment.data.value, path);
    return {
      ...info,
      hasNextPage: info.hasNextPage && info.endCursor !== null,
      hasPreviousPage: info.hasPreviousPage && info.startCursor !== null,
    };
  });

  const hasNextPage = computed(() => pageInfo.value?.hasNextPage ?? false);

  function currentReference(): FragmentReference | null {
    return spreadOf(toValue(reference), artifact.name);
  }

  function enabled(): boolean {
    return options?.enabled === undefined ? true : toValue(options.enabled);
  }

  function loadedEntries(): number {
    let current: unknown = fragment.data.value;
    for (const field of path) {
      if (!isRecord(current)) {
        return 0;
      }
      current = current[field];
    }
    return Array.isArray(current) ? current.length : 0;
  }

  function warnMissingCompanion(): void {
    if (!DEV) {
      return;
    }
    warnOnce(
      `fragment-pagination:${artifact.name}`,
      `usePaginatedFragment(${artifact.name}) has no pagination artifact: the fragment has no ` +
        '`@paginate` field, or its generated module predates fragment pagination. Add `@paginate` ' +
        `to the fragment's connection field and regenerate (\`${artifact.name}_Pagination_Query\`); ` +
        'the page methods are a no-op.',
    );
  }

  async function requestPage(
    direction: 'forward' | 'backward',
    loading: ShallowRef<boolean>,
    input: () => Variables | null,
  ): Promise<void> {
    if (companion === undefined) {
      warnMissingCompanion();
      return;
    }
    if (!enabled() || fragment.pending.value) {
      return;
    }
    const target = currentReference();
    if (target === null) {
      return;
    }
    const pageVariables = input();
    if (pageVariables === null) {
      return;
    }
    loading.value = true;
    try {
      await client.fetchFragmentPage(companion, target, direction, pageVariables);
    } finally {
      loading.value = false;
    }
  }

  function cursorPageInput(direction: 'forward' | 'backward', info: PageInfo): Variables {
    return direction === 'forward'
      ? { first: pageSize, after: info.endCursor, last: null, before: null }
      : { last: pageSize, before: info.startCursor, first: null, after: null };
  }

  async function loadForwardPage(): Promise<void> {
    await requestPage('forward', loadingNext, () => {
      const info = pageInfo.value;
      return info !== null && info.hasNextPage ? cursorPageInput('forward', info) : null;
    });
  }

  async function loadBackwardPage(): Promise<void> {
    await requestPage('backward', loadingPrevious, () => {
      const info = pageInfo.value;
      return info !== null && info.hasPreviousPage ? cursorPageInput('backward', info) : null;
    });
  }

  async function loadOffsetPage(): Promise<void> {
    await requestPage('forward', loadingNext, () => ({
      offset: loadedEntries(),
      limit: pageSize,
    }));
  }

  const cursorSurface =
    method === 'offset'
      ? {}
      : {
          hasPreviousPage: computed(() => pageInfo.value?.hasPreviousPage ?? false),
          loadingPreviousPage: computed(() => loadingPrevious.value),
          loadPreviousPage: loadBackwardPage,
        };

  const paginatedHandle: PaginatedFragmentHandle<ArtifactData<A>> = {
    data: fragment.data,
    pending: fragment.pending,
    partial: fragment.partial,
    errors: fragment.errors,
    deferred: fragment.deferred,
    hasNext: fragment.hasNext,
    refetch: () => fragment.refetch(),
    pageInfo,
    hasNextPage,
    loadingNextPage: computed(() => loadingNext.value),
    ...cursorSurface,
    loadNextPage: method === 'offset' ? loadOffsetPage : loadForwardPage,
  };
  const retryTarget = DEFERRED_RETRY_TARGETS.get(fragment);
  if (retryTarget !== undefined) {
    DEFERRED_RETRY_TARGETS.set(paginatedHandle, retryTarget);
  }
  return paginatedHandle;
}
