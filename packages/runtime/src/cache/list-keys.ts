/**
 * Synthetic `@list` record key constants and pure selection predicates (§6.7).
 *
 * Kept separate from `./lists.js` so `storage`, `read`, `subscriptions`, and `mutationPlugin` can
 * read list keys and check whether an artifact declares `@list` metadata without pulling the full
 * `ListManager` into bundles that never use `@list`.
 */
import type { Artifact, ListSpec, RecordId, SubscriptionSelection } from '../artifact.js';

/** The synthetic record prefix: `List:FavoriteSpecies` (§6.7). */
const LIST_PREFIX = 'List:';

/** The synthetic field the membership array lives under on `List:<name>`. */
export const LIST_IDS_FIELD = 'ids';

export const LIST_PENDING_FIRST_FIELD = 'pendingFirst';

export const LIST_PENDING_LAST_FIELD = 'pendingLast';

export const LIST_PENDING_DROPPED_FIRST_FIELD = 'pendingDroppedFirst';

export const LIST_PENDING_DROPPED_LAST_FIELD = 'pendingDroppedLast';

/** The record id of a named list. */
export function listRecordId(name: string): RecordId {
  return `${LIST_PREFIX}${name}`;
}

/** The list name a `List:<name>` record id holds, or `null` when the id is not a list record. */
export function listNameOf(recordId: RecordId): string | null {
  return recordId.startsWith(LIST_PREFIX) ? recordId.slice(LIST_PREFIX.length) : null;
}

/**
 * The opaque id `@includeListID` exposes as `__id` and `@listID(value:)` accepts: the record that
 * holds the list field plus the list name (`User:1::All_Items`).
 */
export function opaqueListID(parentId: RecordId, name: string): string {
  return `${parentId}::${name}`;
}

/** The `ListSpec` a selection declares for a list name, or `null` when nothing declares it. */
export function listSpecFor(selection: SubscriptionSelection, name: string): ListSpec | null {
  for (const field of Object.values(selection.fields ?? {})) {
    if (field.list?.name === name) {
      return field.list;
    }
    if (field.selection === undefined) {
      continue;
    }
    const nested = listSpecFor(field.selection, name);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

function selectionHasLists(selection: SubscriptionSelection): boolean {
  for (const field of Object.values(selection.fields ?? {})) {
    if (
      field.list !== undefined ||
      (field.operations !== undefined && field.operations.length > 0)
    ) {
      return true;
    }
    if (field.selection !== undefined && selectionHasLists(field.selection)) {
      return true;
    }
    if (field.abstractFields !== undefined) {
      for (const branch of Object.values(field.abstractFields)) {
        if (selectionHasLists(branch)) {
          return true;
        }
      }
    }
  }
  if (selection.abstractFields !== undefined) {
    for (const branch of Object.values(selection.abstractFields)) {
      if (selectionHasLists(branch)) {
        return true;
      }
    }
  }
  return false;
}

const listPresenceCache = new WeakMap<Artifact, boolean>();

/** `true` when `artifact` declares any `@list` field or `@list` mutation operation. */
export function artifactHasLists(artifact: Artifact): boolean {
  const cached = listPresenceCache.get(artifact);
  if (cached !== undefined) {
    return cached;
  }
  const found =
    (artifact.operations !== undefined && artifact.operations.length > 0) ||
    selectionHasLists(artifact.selection);
  listPresenceCache.set(artifact, found);
  return found;
}
