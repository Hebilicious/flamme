/**
 * `useMutation` (§8.5).
 *
 * The handle owns the four things a mutation view needs: `mutate`, `fetching` (aliased as `pending`,
 * the spec's name), `errors` and `data`. The optimistic layer, the list operations and the rollback are
 * the client's job (`MutationOptions.optimistic`), so this composable only tracks the request's
 * lifetime and turns the response's errors into either a rejection or a `null` result.
 */
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  GraphQLResponseError,
} from '@houdini-vue/runtime';

import { useHoudini } from './client.js';
import { asVariables, isRecord } from './keys.js';

/** The recursive optional form of a mutation result, used for `optimistic` (§8.5). */
export type DeepPartial<T> = T extends readonly (infer U)[]
  ? readonly DeepPartial<U>[]
  : T extends object
    ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** One `mutate` call's options. */
export interface MutateOptions<TData, TInput> {
  /** The mutation's variables. */
  readonly variables: TInput;
  /** Written as an optimistic layer before the request; rolled back on error. */
  readonly optimistic?: DeepPartial<TData>;
  /** Reject instead of resolving with `null` data when the response carries errors. Default `true`. */
  readonly throwOnError?: boolean;
}

/** The reactive mutation handle of §8.5. */
export interface MutationHandle<TData, TInput> {
  /** Sends the mutation and resolves with its data, or `null` when it carried only errors. */
  mutate(options: MutateOptions<TData, TInput>): Promise<TData | null>;
  /** A request is in flight (the spec's name for {@link MutationHandle.fetching}). */
  readonly pending: ComputedRef<boolean>;
  /** A request is in flight. */
  readonly fetching: ComputedRef<boolean>;
  /** The GraphQL errors of the last response, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** The last response's data, or `null`. */
  readonly data: ShallowRef<TData | null>;
}

/** `true` when a value looks like a GraphQL response error. */
function isResponseError(value: unknown): value is GraphQLResponseError {
  return isRecord(value) && typeof value['message'] === 'string';
}

/** The GraphQL errors a rejection carries, when it carries any (the client may attach its result). */
function errorsOf(error: unknown): readonly GraphQLResponseError[] | null {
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

/** The optimistic payload as the `MutationOptions.optimistic` record the client expects. */
function toOptimistic<TData>(
  value: DeepPartial<TData> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  return value !== undefined && isRecord(value) ? value : undefined;
}

/** Runs `artifact` and tracks the request's lifetime, result and errors. */
export function useMutation<A extends Artifact<'mutation'>>(
  artifact: A,
): MutationHandle<ArtifactData<A>, ArtifactInput<A>> {
  type TData = ArtifactData<A>;
  type TInput = ArtifactInput<A>;

  const client = useHoudini();
  // The generated document is `Artifact<'mutation', TData, TInput>`; the generic `A` only guarantees
  // the constraint, so it is re-typed once at this boundary (§3.1).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'mutation', TData, TInput>;
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  // seeded in two steps: `shallowRef` cannot pick an overload for a deferred conditional type
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  const inFlight = shallowRef(0);

  async function mutate(options: MutateOptions<TData, TInput>): Promise<TData | null> {
    inFlight.value += 1;
    const optimistic = toOptimistic<TData>(options.optimistic);
    try {
      const result = await client.mutate<TData>(document, {
        variables: asVariables(options.variables),
        ...(optimistic === undefined ? {} : { optimistic }),
      });
      errors.value = result.errors;
      data.value = result.data;
      if (
        options.throwOnError !== false &&
        result.data === null &&
        result.errors !== null &&
        result.errors.length > 0
      ) {
        throw new Error(result.errors[0]?.message ?? 'the mutation failed');
      }
      return result.data;
    } catch (error) {
      const reported = errorsOf(error);
      if (reported !== null) {
        errors.value = reported;
      }
      if (options.throwOnError === false) {
        return null;
      }
      throw error;
    } finally {
      inFlight.value -= 1;
    }
  }

  const fetching = computed(() => inFlight.value > 0);
  return { mutate, pending: fetching, fetching, errors, data };
}
