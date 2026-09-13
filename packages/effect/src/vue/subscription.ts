/**
 * The subscription atom.
 *
 * `subscribe` is the Effect `Stream` of a subscription's payloads, and the atom is that stream's
 * current value: `Stream` maps onto the atom API directly, so a component reads a subscription with
 * the same `useAtomValue` it uses for a query, and unmounting the component interrupts the stream,
 * which closes the transport.
 *
 * The error channel is `FlammeError | NoSuchElementError` because that is what an atom built from a
 * stream reports: `NoSuchElementError` is the "the stream ended without ever emitting" case, which a
 * subscription only reaches when the transport completes before its first payload.
 */
import type * as Atom from 'effect/unstable/reactivity/Atom';
import type * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import type * as Cause from 'effect/Cause';

import type { Artifact, QueryResult, Variables } from '@flamme/runtime';

import type { FlammeError } from '../errors.js';
import { subscribe } from '../fns.js';
import type { Flamme } from '../service.js';

/** One subscription as an atom: the `AsyncResult` of its current payload. */
export type SubscriptionAtom<TData> = Atom.Atom<
  AsyncResult.AsyncResult<QueryResult<TData>, FlammeError | Cause.NoSuchElementError>
>;

/** Builds the subscription atom for one artifact. */
export function subscriptionAtom<TData>(
  runtime: Atom.AtomRuntime<Flamme>,
  artifact: Artifact<'subscription', TData>,
  variables: Variables,
): SubscriptionAtom<TData> {
  return runtime.atom(subscribe<TData>(artifact, { variables }));
}
