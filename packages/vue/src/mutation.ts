/**
 * `useMutation` (§8.5), local-first when the app has a local store.
 *
 * The handle owns the four things a mutation view needs: `mutate`, `fetching` (aliased as `pending`,
 * the spec's name), `errors` and `data`, plus `outcome`, which says whether the call was confirmed
 * or queued. The optimistic layer, the list operations and the rollback are the client's job
 * (`MutationOptions.optimistic`), so this composable only tracks the request's lifetime and turns the
 * response's errors into either a rejection or a `null` result.
 *
 * With `createFlamme({ local })` the same call is **local-first**: it is written into an optimistic
 * layer first, queued durably, and delivered when the queue reaches it. The handle's shape does not
 * change, and the component code does not either; only the meaning of the wait does. The one
 * difference a caller can see is that a parked write (a GraphQL rejection, which stays queued for
 * `retry()`/`discard()`) resolves instead of rejecting unless the caller asks for the rejection with
 * `throwOnError: true`.
 */
import { computed, inject, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  Client,
  GraphQLResponseError,
} from '@flamme-graphql/runtime';
import { useClientFor } from './client.js';
import { asVariables, isRecord, LOCAL_KEY, localFirstKey } from './keys.js';
import type { LocalError, LocalFirst, LocalMutationOutcome } from './local-types.js';

declare const FLAMME_CAP_LOCAL: boolean | undefined;
declare const FLAMME_CAP_MULTI_CLIENT: boolean | undefined;

const CAP_LOCAL: boolean = typeof FLAMME_CAP_LOCAL === 'undefined' || FLAMME_CAP_LOCAL;
const CAP_MULTI_CLIENT: boolean =
  typeof FLAMME_CAP_MULTI_CLIENT === 'undefined' || FLAMME_CAP_MULTI_CLIENT;

/** The recursive optional form of a mutation result, used for `optimistic` (§8.5). */
export type DeepPartial<T> = T extends readonly (infer U)[]
  ? readonly DeepPartial<U>[]
  : T extends object
    ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** Composable-level options accepted by {@link useMutation}. */
export interface UseMutationOptions {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client;
  /**
   * Route mutations through the installed local-first queue when available. Default `true`.
   * Set `false` for device-local or non-queued mutations that should execute directly via
   * `client.mutate` without entering the offline sync queue.
   */
  readonly local?: boolean;
  /** Default per-operation metadata bag forwarded to `RequestContext` and `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Default per-operation HTTP headers forwarded to `RequestContext` and `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** One `mutate` call's options: `variables` is optional when `TInput` has no required keys. */
export type MutateOptions<TData, TInput> = {
  /** Written as an optimistic layer before the request; rolled back on error. */
  readonly optimistic?: DeepPartial<TData>;
  /**
   * Reject instead of resolving when the response carries errors.
   *
   * Default `true`, except with a local store installed: there a parked write is a **state**, not a
   * failed call (the entry is queued and `retry()`/`discard()` decide what happens to it), so the
   * default is `false` and `errors`/`outcome` report it. `true` opts back into the rejection.
   */
  readonly throwOnError?: boolean;
  /** Per-call metadata bag merged over `UseMutationOptions.context` (call keys win). */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-call HTTP headers merged over `UseMutationOptions.headers` (call keys win, case-insensitively). */
  readonly headers?: Readonly<Record<string, string>>;
} & (Record<string, never> extends TInput
  ? { readonly variables?: TInput }
  : { readonly variables: TInput });

/** Argument tuple for `mutate` and `mutateOutcome`: omits `options` when `TInput` has no required keys. */
export type MutateArgs<TData, TInput> =
  Record<string, never> extends TInput
    ? [options?: MutateOptions<TData, TInput>]
    : [options: MutateOptions<TData, TInput>];

/**
 * What the last call through a handle did.
 *
 * `confirmed` and `queued` are the local-first distinction a caller needs: the server took the
 * write during this call, or it is durable in the queue and will be delivered later. `parked` is a
 * GraphQL rejection that is still queued, with the failure the server reported.
 */
export type MutationOutcome<TData> =
  /** The server answered during this call; `data` is its payload. */
  | { readonly status: 'confirmed'; readonly data: TData | null }
  /** The write is queued durably and visible locally; `id` is its entry (see `discard`). */
  | { readonly status: 'queued'; readonly id: string }
  /** The server rejected it; the entry stays queued until `retry()` or `discard()`. */
  | { readonly status: 'parked'; readonly id: string; readonly error: LocalError }
  /** A non-queued mutation failed while `throwOnError: false` suppressed throwing. */
  | { readonly status: 'failed'; readonly errors: readonly GraphQLResponseError[] };

/** The reactive mutation handle of §8.5. */
export interface MutationHandle<TData, TInput> {
  /** Sends the mutation and resolves with its data, or `null` when it carried only errors. */
  mutate(...args: MutateArgs<TData, TInput>): Promise<TData | null>;
  /**
   * Sends the mutation and returns this call's own {@link MutationOutcome} directly so concurrent
   * callers never overwrite each other's shared `outcome` ref.
   */
  mutateOutcome(...args: MutateArgs<TData, TInput>): Promise<MutationOutcome<TData>>;
  /**
   * Discards a queued or parked local-first entry by id (`outcome.id`). No-op when no local store
   * is active or `local: false` was passed.
   */
  discard(entryId: string): Promise<void>;
  /** A request is in flight (the spec's name for {@link MutationHandle.fetching}). */
  readonly pending: ComputedRef<boolean>;
  /** A request is in flight. */
  readonly fetching: ComputedRef<boolean>;
  /** The GraphQL errors of the last response, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** The last response's data, or `null`. */
  readonly data: ShallowRef<TData | null>;
  /**
   * What the last call through this handle did, or `null` before any call.
   *
   * Always `null` without a local store: `queued` and `parked` are the queue's states, and there is
   * no queue. A caller that reads it must therefore treat `null` as "no local store".
   */
  readonly outcome: ShallowRef<MutationOutcome<TData> | null>;
}

/** `true` when a value looks like a GraphQL response error. */
function isResponseError(value: unknown): value is GraphQLResponseError {
  return isRecord(value) && typeof value['message'] === 'string';
}

/** The GraphQL errors a rejection carries, whether thrown directly as an array or attached to an object. */
function errorsOf(error: unknown): readonly GraphQLResponseError[] | null {
  if (Array.isArray(error)) {
    const found = error.filter(isResponseError);
    return found.length === 0 ? null : found;
  }
  if (!isRecord(error)) {
    return null;
  }
  const errors = error['errors'];
  if (!Array.isArray(errors)) {
    return null;
  }
  const found = errors.filter(isResponseError);
  return found.length === 0 ? null : found;
}

/** Merges hook-level and call-level context bags (call keys win). */
function mergeContext(
  base: Readonly<Record<string, unknown>> | undefined,
  override: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (base === undefined) {
    return override;
  }
  if (override === undefined) {
    return base;
  }
  return { ...base, ...override };
}

/** Merges hook-level and call-level HTTP headers (call keys win case-insensitively). */
function mergeHeaders(
  base: Readonly<Record<string, string>> | undefined,
  override: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined {
  if (base === undefined) {
    return override;
  }
  if (override === undefined) {
    return base;
  }
  const overrideLower = new Set(Object.keys(override).map((key) => key.toLowerCase()));
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (!overrideLower.has(key.toLowerCase())) {
      merged[key] = value;
    }
  }
  return { ...merged, ...override };
}

/** The optimistic payload as the `MutationOptions.optimistic` record the client expects. */
function toOptimistic<TData>(
  value: DeepPartial<TData> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  return value !== undefined && isRecord(value) ? value : undefined;
}

/** Runs `artifact` and tracks the request's lifetime, result and errors. */
export function useMutation<A extends Artifact<'mutation'>>(
  artifact: A,
  mutationOptions?: UseMutationOptions,
): MutationHandle<ArtifactData<A>, ArtifactInput<A>> {
  type TData = ArtifactData<A>;
  type TInput = ArtifactInput<A>;

  const client = useClientFor(artifact, mutationOptions?.client);
  const local =
    !CAP_LOCAL || mutationOptions?.local === false || mutationOptions?.client !== undefined
      ? null
      : inject(
          !CAP_MULTI_CLIENT || artifact.client === undefined
            ? LOCAL_KEY
            : localFirstKey(artifact.client),
          null,
        );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'mutation', TData, TInput>;
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  const outcome = shallowRef<MutationOutcome<TData> | null>(null);
  const inFlight = shallowRef(0);
  let latestCallId = 0;

  /** The local-first call: the store queues the write and reports what became of it. */
  async function mutateLocally(
    store: LocalFirst,
    options: MutateOptions<TData, TInput> | undefined,
    callId: number,
  ): Promise<MutationOutcome<TData>> {
    const optimistic = toOptimistic<TData>(options?.optimistic);
    const result: LocalMutationOutcome<TData> = await store.mutate<TData>(document, {
      variables: asVariables(options?.variables),
      ...(optimistic === undefined ? {} : { optimistic }),
    });
    if (result.status === 'confirmed') {
      if (callId === latestCallId) {
        outcome.value = result;
        errors.value = null;
        data.value = result.data;
      }
      return result;
    }
    if (result.status === 'queued') {
      if (callId === latestCallId) {
        outcome.value = result;
        errors.value = null;
        data.value = null;
      }
      return result;
    }
    const reported = result.error.errors ?? [{ message: result.error.message }];
    if (callId === latestCallId) {
      outcome.value = result;
      errors.value = reported;
      data.value = null;
    }
    if (options?.throwOnError === true) {
      throw result.error.errors ?? new Error(result.error.message);
    }
    return result;
  }

  /** The plain §8.5 call, against the client's own cache and transport. */
  async function mutateRemotely(
    options: MutateOptions<TData, TInput> | undefined,
    callId: number,
  ): Promise<MutationOutcome<TData>> {
    const optimistic = toOptimistic<TData>(options?.optimistic);
    const context = mergeContext(mutationOptions?.context, options?.context);
    const headers = mergeHeaders(mutationOptions?.headers, options?.headers);
    try {
      const result = await client.mutate<TData>(document, {
        variables: asVariables(options?.variables),
        ...(optimistic === undefined ? {} : { optimistic }),
        ...(context === undefined ? {} : { context }),
        ...(headers === undefined ? {} : { headers }),
      });
      if (callId === latestCallId) {
        errors.value = result.errors;
        data.value = result.data;
      }
      if (result.data === null && result.errors !== null && result.errors.length > 0) {
        if (options?.throwOnError !== false) {
          const failure = result.errors.find((entry) => entry instanceof Error);
          throw failure ?? result.errors;
        }
        return { status: 'failed', errors: result.errors };
      }
      return { status: 'confirmed', data: result.data };
    } catch (error) {
      const reported: readonly GraphQLResponseError[] = errorsOf(error) ?? [
        error instanceof Error ? error : { message: String(error) },
      ];
      if (callId === latestCallId) {
        errors.value = reported;
        data.value = null;
      }
      if (options?.throwOnError === false) {
        return {
          status: 'failed',
          errors: reported,
        };
      }
      throw error;
    }
  }

  async function mutateOutcome(
    ...args: MutateArgs<TData, TInput>
  ): Promise<MutationOutcome<TData>> {
    const options = args[0];
    const callId = ++latestCallId;
    errors.value = null;
    inFlight.value += 1;
    try {
      return CAP_LOCAL && local !== null
        ? await mutateLocally(local, options, callId)
        : await mutateRemotely(options, callId);
    } finally {
      inFlight.value -= 1;
    }
  }

  async function mutate(...args: MutateArgs<TData, TInput>): Promise<TData | null> {
    const settled = await mutateOutcome(...args);
    return settled.status === 'confirmed' ? settled.data : null;
  }

  async function discard(entryId: string): Promise<void> {
    if (CAP_LOCAL && local !== null) {
      await local.discard(entryId);
    }
  }

  const fetching = computed(() => inFlight.value > 0);
  return { mutate, mutateOutcome, discard, pending: fetching, fetching, errors, data, outcome };
}
