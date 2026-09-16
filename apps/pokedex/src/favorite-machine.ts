/**
 * The favourite's state machine, one entry per species.
 *
 * ## Why a machine
 *
 * The version this replaces had no state at all: the star rendered `species.favorite` (a boolean in
 * the cache) and the click sent `!current.favorite`. The server's `toggleFavorite` **flipped its own
 * set**, so the two sides held two different values with nothing to reconcile them, and the drawer's
 * membership came from a third source (the `FavoriteSpecies` list). Reported: *the star is untoggled
 * while the Pokémon sits in the favourites drawer*. Any divergence at all — a stale read, a double
 * click, an offline write replayed after a reload, a second tab — left the star showing the opposite
 * of reality.
 *
 * The model is now explicit and small. Per species there is one state:
 *
 * | state | the star shows | meaning |
 * | --- | --- | --- |
 * | `syncedOff` / `syncedOn` | off / on | the server's answer, as last read or confirmed |
 * | `writing(favorite)` | `favorite` | the write is on the wire; the answer is not in |
 * | `queued(favorite)` | `favorite` | the local store took the write durably; the server has not answered |
 * | `failed(favorite, reason)` | `favorite` | the server refused it; the reader's intent is parked with a retry |
 *
 * The transitions are named, and every one of them is a function of the state and the event:
 *
 * - **request**: the reader asked for a value → `writing(favorite)`. A request for the value the
 *   machine already holds is not a write (the caller is told so), which is what makes a double click
 *   stop at one request instead of two flips.
 * - **confirm**: the server answered with its state → `syncedOn`/`syncedOff` **of that answer**. This
 *   is the reconcile: an answer that differs from the request is adopted rather than overwritten by
 *   the optimistic value.
 * - **queue**: the local store took ownership (offline) → `queued(favorite)`.
 * - **reject**: the server refused → `failed(favorite, reason)`. The optimistic value stays: flipping
 *   the star back under the reader is what the machine exists to stop.
 * - **retry**: the reader asked again for the parked value → `writing(favorite)`.
 * - **reconcile**: a read answered → a `synced` entry adopts it; an entry with local intent keeps it.
 *
 * Two more rules make the machine safe against the store's own timing, and both are tested: every
 * request carries a sequence number, so an answer for a request a newer one has superseded is ignored
 * (the store can answer the second write before the first call returns), and every transition carries
 * the epoch it was made in, so a write that was in flight across a page load cannot land in the new
 * store.
 *
 * ## Both the star and the drawer read it
 *
 * {@link favoriteValue} is what a star renders and {@link inFavorites} is what the drawer's list
 * filters with, so the two cannot disagree: a species the drawer shows is one the star shows as
 * favourite. The membership list is also what a **stale** per-species boolean cannot override — a
 * `favorite: false` read for a species the favourites list holds is ignored, because the list is the
 * membership truth and the boolean is the stale one (that is the reported bug's shape exactly).
 */
import { reactive } from 'vue';

/** The committed server state, the two in-flight states, and the parked one. */
export type FavoriteStatus = 'syncedOff' | 'syncedOn' | 'writing' | 'queued' | 'failed';

/** One species' favourite state. */
export interface FavoriteState {
  readonly status: FavoriteStatus;
  /** The value a star renders and the drawer's membership derives from. */
  readonly favorite: boolean;
  /** Why the server refused, while `failed`; `null` in every other state. */
  readonly reason: string | null;
  /** The local queue's entry id while `failed`, so a retry can drop the parked entry. */
  readonly entryId: string | null;
}

/** A transition's event. */
export type FavoriteEvent =
  | { readonly type: 'request'; readonly favorite: boolean }
  | { readonly type: 'confirm'; readonly favorite: boolean }
  | { readonly type: 'queue' }
  | { readonly type: 'reject'; readonly reason: string; readonly entryId: string | null }
  | { readonly type: 'retry' }
  | { readonly type: 'reconcile'; readonly favorite: boolean };

/** The states whose value is the reader's intent rather than a server answer. */
function isLocal(status: FavoriteStatus): boolean {
  return status === 'writing' || status === 'queued' || status === 'failed';
}

/** `syncedOn` for `true`, `syncedOff` for `false`. */
function synced(favorite: boolean): FavoriteState {
  return { status: favorite ? 'syncedOn' : 'syncedOff', favorite, reason: null, entryId: null };
}

/**
 * The pure transition function: one state and one event make the next state.
 *
 * Pure on purpose: the transitions below are the machine, and a test can read all of them without a
 * component, a store or a request.
 */
export function reduceFavorite(
  state: FavoriteState | null,
  event: FavoriteEvent,
): FavoriteState | null {
  switch (event.type) {
    case 'request':
      // the caller has already established that this is not the value the machine holds
      return { status: 'writing', favorite: event.favorite, reason: null, entryId: null };
    case 'confirm':
      // the server's answer wins, whatever the request was
      return synced(event.favorite);
    case 'queue':
      return state === null || state.status === 'writing'
        ? { status: 'queued', favorite: state?.favorite ?? false, reason: null, entryId: null }
        : state;
    case 'reject':
      return {
        status: 'failed',
        favorite: state?.favorite ?? false,
        reason: event.reason,
        entryId: event.entryId,
      };
    case 'retry':
      return state !== null && state.status === 'failed'
        ? { status: 'writing', favorite: state.favorite, reason: null, entryId: null }
        : state;
    case 'reconcile':
      // a read cannot outrank a write in flight or a parked intent
      return state !== null && isLocal(state.status) ? state : synced(event.favorite);
    default: {
      // every event is handled above: this is the exhaustiveness claim, checked by the compiler
      const unhandled: never = event;
      return unhandled;
    }
  }
}

/**
 * How many times the store has been emptied. A page load starts a new module, so no transition can
 * outlive the store it was made against; `resetFavoriteState()` is that page load in a test, and a
 * write that was in flight when it happened must not land in the new one. Every transition carries
 * the epoch it was made in, and a stale one is ignored.
 */
let epoch = 0;

/**
 * The per-species store, reactive so a star re-renders from it.
 *
 * It is module-level rather than provided: the star of a row, the star of the species screen and the
 * drawer are three components on two screens, and "the two cannot disagree" is only true if they
 * hold one object. A page load starts it empty, and the server's reads seed it.
 */
const states = reactive(new Map<number, FavoriteState>());

/** The ids the favourites list held at its last answer: the membership truth, not a render input. */
const membership = reactive(new Set<number>());

/**
 * The last request made for each species.
 *
 * Two writes can be in the air at once — a same-tick double click makes two — and the local store
 * answers them in the order it delivers them, which is not necessarily the order the calls return in:
 * the first call's `confirmed` can arrive after the second call's `queued`. Without a sequence number
 * the older answer would settle the newer intent, which is the inversion this whole change is about,
 * so every outcome carries the request it belongs to and an answer for a superseded request is
 * ignored. The superseding write's own answer (or the next read) settles the state.
 */
const sequences = new Map<number, number>();

/** The sequence number of the next request for one species. */
function nextSequence(id: number): number {
  const next = (sequences.get(id) ?? 0) + 1;
  sequences.set(id, next);
  return next;
}

/**
 * The epoch the store is in. A caller that made a transition and then awaited something reports back
 * with the epoch it started in (`requestFavorite` answers it), and a caller that only has to decide
 * whether it is still current compares against this.
 */
export function favoriteEpoch(): number {
  return epoch;
}

/** The current state of one species, or `null` when the machine has no opinion. */
export function favoriteStateOf(id: number): FavoriteState | null {
  return states.get(id) ?? null;
}

/**
 * The value a star renders: the machine's value where it has one, the read's otherwise.
 *
 * The fallback is `undefined`-safe because a row's fragment can be a loading frame: a caller with no
 * read passes `false`, and the machine's entry (a click, a confirm) outranks it.
 */
export function favoriteValue(id: number, read: boolean): boolean {
  return states.get(id)?.favorite ?? read;
}

/**
 * `true` while this species has a write in flight. The star disables itself on this, not on the
 * queue-wide pending count, which a delivery pass or another species' entry keeps up.
 */
export function favoriteBusy(id: number): boolean {
  return states.get(id)?.status === 'writing';
}

/** The parked failure of one species, for a retry affordance and the status strip. */
export function favoriteFailure(id: number): FavoriteState | null {
  const state = states.get(id);
  return state !== null && state !== undefined && state.status === 'failed' ? state : null;
}

/**
 * `true` when the drawer should render this species: the membership it was given, minus what the
 * machine says is off. The drawer is a view of the machine, not a second source of membership.
 */
export function inFavorites(id: number): boolean {
  return favoriteValue(id, membership.has(id));
}

/** The ids the last membership read held; exposed for the tests and the drawer's own bookkeeping. */
export function favoriteMembership(): readonly number[] {
  return [...membership];
}

/**
 * Applies one event for one species, unless it was made in an earlier epoch (a page load) or belongs
 * to a request a newer one has already superseded.
 */
function apply(id: number, event: FavoriteEvent, made = epoch, seq?: number): void {
  if (made !== epoch) {
    return;
  }
  if (seq !== undefined && seq < (sequences.get(id) ?? 0)) {
    return;
  }
  const next = reduceFavorite(states.get(id) ?? null, event);
  if (next === null) {
    states.delete(id);
    return;
  }
  states.set(id, next);
}

/**
 * The **request** transition, from a click. Answers `write: false` when the machine already holds the
 * value, which is what stops a double click from becoming two writes, and names the parked queue
 * entry the request supersedes so the caller can drop it before sending a fresh one.
 */
export interface FavoriteRequest {
  /** `true` when the caller has a write to send; the machine is already in `writing`. */
  readonly write: boolean;
  /** A parked queue entry this request replaces, to drop before writing; `null` when there is none. */
  readonly discard: string | null;
  /** The epoch the write belongs to; every outcome of it reports back with this one. */
  readonly epoch: number;
  /** Which request this is for the species; an answer for a superseded one is ignored. */
  readonly seq: number;
}

export function requestFavorite(id: number, favorite: boolean): FavoriteRequest {
  const state = states.get(id) ?? null;
  const seq = nextSequence(id);
  const parked = state !== null && state.status === 'failed' ? state.entryId : null;
  if (state !== null && state.favorite === favorite) {
    // the value is already the machine's (the server's answer, a write in flight, or a parked
    // intent): the reader's click asks for what is already shown, so there is nothing to send
    return { write: false, discard: null, epoch, seq };
  }
  apply(id, { type: 'request', favorite }, epoch, seq);
  return { write: true, discard: parked, epoch, seq };
}

/** The **confirm** transition: the server's answer, adopted whatever was requested. */
export function confirmFavorite(id: number, favorite: boolean, made = epoch, seq?: number): void {
  apply(id, { type: 'confirm', favorite }, made, seq);
}

/** The **queue** transition: the local store owns the write and the server has not answered. */
export function queueFavorite(id: number, made = epoch, seq?: number): void {
  apply(id, { type: 'queue' }, made, seq);
}

/** The **reject** transition: the server refused, and the intent is parked rather than undone. */
export function rejectFavorite(
  id: number,
  reason: string,
  entryId: string | null = null,
  made = epoch,
  seq?: number,
): void {
  apply(id, { type: 'reject', reason, entryId }, made, seq);
}

/**
 * The **retry** transition: re-arms the parked value for a new write and answers what to send (and
 * which parked entry to drop), or `null` when there is nothing parked.
 */
export function retryFavorite(
  id: number,
): {
  readonly favorite: boolean;
  readonly discard: string | null;
  readonly epoch: number;
  readonly seq: number;
} | null {
  const state = states.get(id);
  if (state === null || state === undefined || state.status !== 'failed') {
    return null;
  }
  const seq = nextSequence(id);
  apply(id, { type: 'retry' }, epoch, seq);
  return { favorite: state.favorite, discard: state.entryId, epoch, seq };
}

/**
 * The **reconcile** transition for one species' boolean read.
 *
 * A read that says "not a favourite" for a species the favourites list holds is ignored: the list is
 * the membership truth, and a per-species boolean that contradicts it is a stale read — which is the
 * shape of the reported bug (the star untoggled while the drawer showed the species).
 */
export function reconcileFavorite(id: number, favorite: boolean): void {
  const state = states.get(id) ?? null;
  if (!favorite && membership.has(id) && (state === null || !isLocal(state.status))) {
    return;
  }
  apply(id, { type: 'reconcile', favorite });
}

/**
 * The **reconcile** transition for the favourites list itself: the ids it holds are favourites, and
 * the ids the machine knows that it does not hold are not. Entries with local intent keep it, so an
 * optimistic write is never overwritten by the list's older answer.
 */
export function reconcileFavorites(ids: readonly number[]): void {
  const next = new Set(ids);
  membership.clear();
  for (const id of next) {
    membership.add(id);
  }
  for (const id of states.keys()) {
    if (!next.has(id)) {
      apply(id, { type: 'reconcile', favorite: false });
    }
  }
  for (const id of next) {
    apply(id, { type: 'reconcile', favorite: true });
  }
}

/** Forgets one species. The tests' seam: nothing in the app needs to unlearn a favourite. */
export function forgetFavorite(id: number): void {
  states.delete(id);
}

/**
 * Empties the machine, as a page load does: the module-level store starts with no opinion and is
 * seeded by the reads. The mount helpers call it so a test never inherits another test's favourites.
 */
export function resetFavoriteState(): void {
  epoch += 1;
  states.clear();
  membership.clear();
  sequences.clear();
}
