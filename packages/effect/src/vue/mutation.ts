/**
 * The mutation atom.
 *
 * A mutation is an action, not a value, so it is an `AtomResultFn`: writing it runs one mutation
 * through the Effect service (`mutate`, the same function a Node program uses) and its value is the
 * `AsyncResult` of that run. `AsyncResult.isWaiting` is the pending flag, so
 * `useAtom(mutation, { mode: 'promise' })` gets both a promise and a pending state from one atom.
 *
 * The runtime's mutation plugin writes the response into the cache, so every query and fragment atom
 * that read a record the mutation touched re-renders on its own: no invalidation keys, no refetch
 * call, and the loaded page stays on screen while it happens.
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import type * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';

import type { Artifact, QueryResult } from '@flamme/runtime';

import type { FlammeError } from '../errors.js';
import { mutate } from '../fns.js';
import type { Flamme } from '../service.js';
import { asVariables } from './keys.js';

/** What a mutation atom is written with: its variables and, optionally, an optimistic payload. */
export interface MutationInput<TInput> {
  /** The mutation's variables, marshalled by the runtime against the artifact's defaults. */
  readonly variables: TInput;
  /** Written into the runtime's optimistic layer before the request and rolled back on failure. */
  readonly optimistic?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * One mutation as an atom: an `AtomResultFn` whose write is {@link MutationInput} and whose value is
 * the `AsyncResult` of the run. `mutate` is the Effect it runs, so interrupting the fiber (or
 * disposing the registry) aborts the request.
 */
export type MutationAtom<TData, TInput> = Atom.AtomResultFn<
  MutationInput<TInput>,
  QueryResult<TData>,
  FlammeError
>;

/** Builds the mutation atom for one artifact. */
export function mutationAtom<TData, TInput>(
  runtime: Atom.AtomRuntime<Flamme>,
  artifact: Artifact<'mutation', TData, TInput>,
): MutationAtom<TData, TInput> {
  return runtime.fn(
    (input: MutationInput<TInput>): Effect.Effect<QueryResult<TData>, FlammeError, Flamme> =>
      mutate<TData>(artifact, {
        variables: asVariables(input.variables),
        ...(input.optimistic === undefined ? {} : { optimistic: input.optimistic }),
      }),
  );
}

/** `true` while the mutation is in flight, `false` before the first write and after it settles. */
export function mutationPending<TData, TInput>(
  atom: MutationAtom<TData, TInput>,
): Atom.Atom<boolean> {
  return Atom.map(atom, (value) => AsyncResult.isWaiting(value));
}

/** The failure of the last write, or `null` when the last run succeeded (or never ran). */
export function mutationError<TData, TInput>(
  atom: MutationAtom<TData, TInput>,
): Atom.Atom<FlammeError | null> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.error(value)));
}
