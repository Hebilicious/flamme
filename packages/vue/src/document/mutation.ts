/**
 * Reactive `useMutation` composable for `@flamme-graphql/vue/document`.
 *
 * Mirrors `@flamme-graphql/vue`'s `useMutation` call signature, latest-call-wins (`latestCallId`)
 * ownership, and `$result`/`$input` type inference without local-first queueing or optimistic
 * entity-layer code, enabling a one-line `cacheMode` switch in `flamme.config.ts`.
 */
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  GraphQLResponseError,
} from '@flamme-graphql/runtime';

import { asVariables } from '../keys.js';
import {
  normalizeDocumentErrors,
  useDocumentClient,
  type DocumentClient,
  type DocumentRequestOptions,
} from './client.js';

/** Composable-level options accepted by {@link useMutation} in `@flamme-graphql/vue/document`. */
export interface DocumentUseMutationOptions extends DocumentRequestOptions {
  /** Explicit document client instance for calls outside a Vue `setup()` injection context. */
  readonly client?: DocumentClient;
}

/** Per-call options for `mutate` and `mutateOutcome` in `@flamme-graphql/vue/document`. */
export type DocumentMutateOptions<TInput> = DocumentRequestOptions & {
  /** Reject instead of resolving when the response carries errors. Defaults to `true`. */
  readonly throwOnError?: boolean;
} & (Record<string, never> extends TInput
    ? { readonly variables?: TInput }
    : { readonly variables: TInput });

/** Argument tuple for `mutate` and `mutateOutcome`: omits `options` when `TInput` has no required keys. */
export type DocumentMutateArgs<TInput> =
  Record<string, never> extends TInput
    ? [options?: DocumentMutateOptions<TInput>]
    : [options: DocumentMutateOptions<TInput>];

/** Outcome reported by `mutateOutcome` and tracked in {@link DocumentMutationHandle.outcome}. */
export type DocumentMutationOutcome<TData> =
  | { readonly status: 'confirmed'; readonly data: TData | null }
  | { readonly status: 'failed'; readonly errors: readonly GraphQLResponseError[] };

/** Reactive mutation handle returned by {@link useMutation} in `@flamme-graphql/vue/document`. */
export interface DocumentMutationHandle<TData, TInput> {
  /** Sends the mutation and resolves with its data, or `null` when suppressed errors occurred. */
  mutate(...args: DocumentMutateArgs<TInput>): Promise<TData | null>;
  /** Sends the mutation and returns this call's own {@link DocumentMutationOutcome}. */
  mutateOutcome(...args: DocumentMutateArgs<TInput>): Promise<DocumentMutationOutcome<TData>>;
  /** `true` while a mutation call is in flight (alias of {@link fetching}). */
  readonly pending: ComputedRef<boolean>;
  /** `true` while a mutation call is in flight. */
  readonly fetching: ComputedRef<boolean>;
  /** GraphQL or transport errors of the last response, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** Last confirmed mutation data, or `null`. */
  readonly data: ShallowRef<TData | null>;
  /** Outcome of the most recent call, or `null` before any call. */
  readonly outcome: ShallowRef<DocumentMutationOutcome<TData> | null>;
}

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

/** Runs a compiled Flamme mutation artifact against the injected (or explicit) {@link DocumentClient}. */
export function useMutation<A extends Artifact<'mutation'>>(
  artifact: A,
  mutationOptions?: DocumentUseMutationOptions,
): DocumentMutationHandle<ArtifactData<A>, ArtifactInput<A>> {
  type TData = ArtifactData<A>;
  type TInput = ArtifactInput<A>;

  const client = useDocumentClient(mutationOptions?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- phantom carriers are not reachable through the Artifact constraint
  const document = artifact as Artifact<'mutation', TData, TInput>;
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  const outcome = shallowRef<DocumentMutationOutcome<TData> | null>(null);
  const inFlight = shallowRef(0);
  let latestCallId = 0;

  async function mutateOutcome(
    ...args: DocumentMutateArgs<TInput>
  ): Promise<DocumentMutationOutcome<TData>> {
    const options = args[0];
    const context = mergeContext(mutationOptions?.context, options?.context);
    const headers = mergeHeaders(mutationOptions?.headers, options?.headers);
    const callId = ++latestCallId;
    errors.value = null;
    inFlight.value += 1;
    try {
      const result = await client.mutate<TData>(document, {
        variables: asVariables(options?.variables),
        ...(context !== undefined && { context }),
        ...(headers !== undefined && { headers }),
      });
      if (result.data === null && result.errors !== null && result.errors.length > 0) {
        const failed: DocumentMutationOutcome<TData> = { status: 'failed', errors: result.errors };
        if (callId === latestCallId) {
          errors.value = result.errors;
          data.value = null;
          outcome.value = failed;
        }
        if (options?.throwOnError !== false) {
          const failure = result.errors.find((entry) => entry instanceof Error);
          throw failure ?? result.errors;
        }
        return failed;
      }
      const confirmed: DocumentMutationOutcome<TData> = { status: 'confirmed', data: result.data };
      if (callId === latestCallId) {
        errors.value = result.errors;
        data.value = result.data;
        outcome.value = confirmed;
      }
      return confirmed;
    } catch (error) {
      const reported = normalizeDocumentErrors(error);
      const failed: DocumentMutationOutcome<TData> = { status: 'failed', errors: reported };
      if (callId === latestCallId) {
        errors.value = reported;
        data.value = null;
        outcome.value = failed;
      }
      if (options?.throwOnError === false) {
        return failed;
      }
      throw error;
    } finally {
      inFlight.value -= 1;
    }
  }

  async function mutate(...args: DocumentMutateArgs<TInput>): Promise<TData | null> {
    const settled = await mutateOutcome(...args);
    return settled.status === 'confirmed' ? settled.data : null;
  }

  const fetching = computed(() => inFlight.value > 0);
  return { mutate, mutateOutcome, pending: fetching, fetching, errors, data, outcome };
}
