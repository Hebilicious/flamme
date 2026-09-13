/**
 * The query atom.
 *
 * One atom per `(artifact, variables)` (see {@link queryKey}), so two components asking for the same
 * document share one atom, one `DocumentStore` and one request. The read is the runtime's own store:
 * the atom seeds synchronously from the cache (`client.readQuery`, exactly what `useQuery` does at
 * setup) and then follows the store's cache subscription, so a write to any record the document read
 * re-renders the components that read this atom and nothing else.
 *
 * The atom is deliberately **not** a second fetch path. It creates no store the loader would not
 * have created anyway, it issues no request when the cache can answer (`CacheOrNetwork` and a
 * complete read is a cache hit), and it keeps the loader's result: a page whose loader ran during
 * navigation finds the cache entry it wrote rather than a second round trip.
 *
 * The value is the runtime's `QueryResult` wrapped in the atom's `AsyncResult`. The wrapper never
 * fails for a request failure: GraphQL and transport errors land in `QueryResult.errors`, which is
 * where `useQuery` reports them. Use {@link queryData} / {@link queryErrors} / {@link queryFetching}
 * for the three reads a component usually wants.
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import * as Option from 'effect/Option';

import type {
  Artifact,
  CachePolicy,
  Client,
  DocumentStore,
  GraphQLResponseError,
  QueryResult,
  Variables,
} from '@flamme/runtime';

import type { FlammeError } from '../errors.js';
import { queryKey } from './keys.js';

/**
 * One query as an atom. The value is always a success: `QueryResult` carries `data`, `errors`,
 * `fetching`, `partial` and `stale`, and a failure of the request itself is committed to `errors` by
 * the runtime's cache plugin, exactly as it is for `useQuery`.
 *
 * The atom is writable with `void`: writing it (`useAtom`'s setter, or `registry.set(atom, undefined)`)
 * re-sends the request with `NetworkOnly`. That is the atom equivalent of `useQuery`'s `refetch`.
 */
export type QueryAtom<TData> = Atom.Writable<
  AsyncResult.AsyncResult<QueryResult<TData>, FlammeError>,
  void
>;

/** What a query atom accepts besides the document and its variables. */
export interface QueryAtomOptions {
  /** Overrides the artifact's baked cache policy for every request this atom makes. */
  readonly policy?: CachePolicy | undefined;
  /**
   * `false` reads the cache and never sends: the atom stays a live view of what the cache holds.
   * Defaults to `true`.
   */
  readonly enabled?: boolean | undefined;
}

/**
 * One store snapshot, wrapped once. The store replaces its state object only when the result
 * changes, so wrapping by identity means an unchanged state produces the identical atom value and
 * the registry has nothing to notify: the guarantee that a fragment-level change re-renders only the
 * components that read it starts here.
 */
interface Snapshot<TData> {
  readonly result: QueryResult<TData>;
  readonly wrapped: AsyncResult.AsyncResult<QueryResult<TData>, FlammeError>;
}

/** Wraps one store state, reusing the previous wrapper while the state object is unchanged. */
function snapshots<TData>(): (
  result: QueryResult<TData>,
) => AsyncResult.AsyncResult<QueryResult<TData>, FlammeError> {
  let last: Snapshot<TData> | null = null;
  return (result) => {
    if (last === null || last.result !== result) {
      last = { result, wrapped: AsyncResult.success(result) };
    }
    return last.wrapped;
  };
}

/**
 * Builds one query atom over a client.
 *
 * `variables` are the atom's own (already marshalled by {@link queryKey}'s caller when the atom is
 * shared); the store marshals them again against the artifact's defaults, which is idempotent.
 */
export function queryAtom<TData>(
  client: Client,
  artifact: Artifact<'query', TData>,
  variables: Variables,
  options: QueryAtomOptions = {},
): QueryAtom<TData> {
  const snapshot = snapshots<TData>();
  /** The store of the current read, so a write (a refetch) reaches the request that is on screen. */
  let live: DocumentStore<TData> | null = null;

  return Atom.writable<AsyncResult.AsyncResult<QueryResult<TData>, FlammeError>, void>(
    (get) => {
      const store = client.observe<TData>({
        artifact,
        variables,
        initialValue: client.readQuery<TData>(artifact, variables).data,
        ...(options.policy === undefined ? {} : { policy: options.policy }),
      });
      live = store;
      // `DocumentStore.subscribe` delivers the current result immediately and starts the store's
      // setup pass (a cache read and a cache subscription, never a request)
      const off = store.subscribe((result) => {
        get.setSelf(snapshot(result));
      });
      get.addFinalizer(() => {
        live = null;
        off();
        store.cleanup();
      });
      if (options.enabled !== false) {
        // The rejection is already in the store's `errors`; nothing here has to rethrow it, and the
        // store's own lifecycle is what aborts the request when the atom is disposed.
        void store.send({ variables }).catch(() => undefined);
      }
      return snapshot(store.state);
    },
    () => {
      // a store that is not live yet (the atom was never read) has nothing to refetch; the read
      // that follows sends its own request
      void live?.send({ variables, policy: 'NetworkOnly' }).catch(() => undefined);
    },
  );
}

/** The query atom of one `(artifact, variables)` pair, created on first use and shared after that. */
export function sharedQueryAtom<TData>(
  family: Map<string, unknown>,
  client: Client,
  artifact: Artifact<'query', TData>,
  variables: Variables,
  options: QueryAtomOptions = {},
): QueryAtom<TData> {
  const key = `${queryKey(artifact, variables)}|${options.policy ?? ''}|${options.enabled === false ? 'off' : 'on'}`;
  const existing = family.get(key);
  if (existing !== undefined && isAtomFor<TData>(existing)) {
    return existing;
  }
  const created = queryAtom(client, artifact, variables, options);
  family.set(key, created);
  return created;
}

/**
 * `true` for a value this family stored for the caller's key. The family is keyed by the artifact's
 * hash and its marshalled variables, so the atom under a key is that document's own atom and the
 * caller's `TData` is that document's data type; the check is `Atom.isAtom`, and the type parameter
 * is the caller's own key.
 */
export function isAtomFor<TData>(value: unknown): value is QueryAtom<TData> {
  return Atom.isAtom(value);
}

/** The query's masked data, or `null` before the cache holds any. */
export function queryData<TData, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
): Atom.Atom<TData | null> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.value(value))?.data ?? null);
}

/** The GraphQL and transport errors of the last response, or `null` when there are none. */
export function queryErrors<TData, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
): Atom.Atom<readonly GraphQLResponseError[] | null> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.value(value))?.errors ?? null);
}

/** A request is in flight for the atom's variables. */
export function queryFetching<TData, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
): Atom.Atom<boolean> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.value(value))?.fetching ?? false);
}

/** Some of the document's selected fields are absent from the cache. */
export function queryPartial<TData, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
): Atom.Atom<boolean> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.value(value))?.partial ?? false);
}

/** The runtime `QueryResult` the atom currently carries, or `null` before the first read. */
export function queryResult<TData, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
): Atom.Atom<QueryResult<TData> | null> {
  return Atom.map(atom, (value) => Option.getOrNull(AsyncResult.value(value)));
}

/**
 * One part of a query atom's data, as an atom.
 *
 * This is how a fragment atom gets its parent record without a Vue `computed` in between: the
 * selection runs off the query atom's own value, so structural sharing decides whether the derived
 * atom changes, and a parent that re-rendered for its own reasons does not re-render the fragment.
 *
 * ```ts
 * const species = querySelect(atoms.query(SpeciesInfo, { id }), (data) => data?.species ?? null)
 * const badge = atoms.fragment(FavouriteBadge, species)
 * ```
 */
export function querySelect<TData, TValue, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<QueryResult<TData>, E>>,
  select: (data: TData | null) => TValue,
): Atom.Atom<TValue> {
  return Atom.map(atom, (value) =>
    select(Option.getOrNull(AsyncResult.value(value))?.data ?? null),
  );
}
