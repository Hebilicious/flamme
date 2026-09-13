/**
 * The fragment atom.
 *
 * A fragment read must re-render only the components that read **that** fragment, so it gets its own
 * atom: subscribed at fragment granularity (`client.subscribeFragment`, keyed on the parent record
 * and the fragment's hash) and wrapped once per distinct result, so a parent that re-rendered for
 * its own reasons does not re-render this fragment's readers. That is `useFragment`'s contract,
 * expressed as an atom: the parent hands its masked object down, the atom finds the ` $fragments`
 * entry for this fragment, and a write to an unrelated record notifies nobody.
 *
 * The value is the runtime's `QueryResult`; `data` is `null` when the parent did not spread the
 * fragment (the type system already makes that a compile error at the call site).
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';

import { fragmentKey, isFragmentRef } from '@flamme/runtime';
import type { Artifact, Client, FragmentReference, QueryResult } from '@flamme/runtime';

import type { FlammeError } from '../errors.js';
import { isRecord } from './keys.js';

/** One fragment as an atom: the `AsyncResult` of its masked read. */
export type FragmentAtom<TData> = Atom.Atom<
  AsyncResult.AsyncResult<QueryResult<TData>, FlammeError>
>;

/** The ` $fragments` entry a parent record carries for one fragment (§3.2), or `null`. */
export function fragmentReferenceOf(value: unknown, name: string): FragmentReference | null {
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

/** One fragment read, wrapped once per distinct result. */
interface Snapshot<TData> {
  readonly data: unknown;
  readonly partial: boolean;
  readonly wrapped: AsyncResult.AsyncResult<QueryResult<TData>, FlammeError>;
}

/**
 * Reads one fragment of the record `parent` holds.
 *
 * `parent` is the masked parent value (the object a query atom's `data` carries), not the reference
 * itself: the atom performs the same ` $fragments` lookup `useFragment` does. Each read owns exactly
 * one cache subscription and the previous read's finalizer releases it, which is the atom
 * equivalent of `useFragment`'s reference watcher.
 */
export function fragmentAtom<TData>(
  client: Client,
  artifact: Artifact<'fragment', TData>,
  parent: Atom.Atom<unknown>,
): FragmentAtom<TData> {
  let snapshot: Snapshot<TData> | null = null;

  /** Reuses the previous wrapper while the read produced the same data: the re-render guarantee. */
  function wrap(
    result: QueryResult<TData>,
  ): AsyncResult.AsyncResult<QueryResult<TData>, FlammeError> {
    if (snapshot === null || snapshot.data !== result.data || snapshot.partial !== result.partial) {
      snapshot = {
        data: result.data,
        partial: result.partial,
        wrapped: AsyncResult.success(result),
      };
    }
    return snapshot.wrapped;
  }

  return Atom.readable((get) => {
    const incoming = fragmentReferenceOf(get(parent), artifact.name);
    if (incoming === null) {
      return wrap(client.readFragment<TData, unknown>(artifact, null));
    }
    const value = wrap(client.readFragment<TData, unknown>(artifact, incoming));
    // the immediate first delivery re-reads the same cache entry and hits the wrapper above, so a
    // subscription that finds nothing new notifies nobody
    const off = client.subscribeFragment<TData, unknown>(artifact, incoming, (result) => {
      get.setSelf(wrap(result));
    });
    get.addFinalizer(off);
    return value;
  });
}
