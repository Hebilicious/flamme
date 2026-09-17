/**
 * The species the reader looked at last, which is where the lid's `species` slab goes.
 *
 * The slab was hard-wired to `/1`, so leaving the species half of the device and coming back always
 * landed on Bulbasaur, however deep in the dex the reader had been. The device's own metaphor says
 * the slab reopens the section the reader was in, and the section is a species: the last one they
 * looked at.
 *
 * **sessionStorage**, not the URL and not memory. The URL is the wrong home for it: it is one value
 * per browser tab, not per history entry, and pushing it into every route would put a `species=742`
 * key on the list as well. Memory alone loses it on the reload the reader is most likely to do
 * (opening the app again on the same tab). sessionStorage is exactly "this tab, this session", it
 * survives a reload, and it is gone when the tab is closed — a new visit starts at the dex's first
 * species, which is the documented default.
 *
 * The ref is what the layout renders: the stored string is read once at module load, and every mount
 * of a species screen writes both the ref and the storage, so the slab follows the reader without a
 * reload in between.
 */
import { shallowRef } from 'vue';

import { DEX_SIZE } from '../shared/dex-search.js';
import { DEFAULT_SPECIES_ID } from './species-id.js';

/** The sessionStorage key: one species id, as a string, per tab. */
export const LAST_SPECIES_STORAGE_KEY = 'flamme.pokedex.last-species';

/** `true` when `value` is an id the dex can open. */
function openable(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 1 && value <= DEX_SIZE;
}

/** The stored id, or `null` when there is none (or the storage is not available). */
function readStored(): number | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(LAST_SPECIES_STORAGE_KEY) ?? null;
    const parsed = raw === null ? Number.NaN : Number(raw);
    return openable(parsed) ? parsed : null;
  } catch {
    // A browser that refuses storage (a blocked third-party context, a full quota) is not an error
    // the reader sees: the slab falls back to the default, which is where it always was.
    return null;
  }
}

/** The id the lid's `species` slab opens right now: the last species looked at, or `/1`. */
export const lastSpeciesId = shallowRef<number>(readStored() ?? DEFAULT_SPECIES_ID);

/**
 * Remembers the species on screen, as the species screen mounts and whenever the route's id changes.
 *
 * An id the dex cannot open (the fixture's out-of-range error page) is not remembered: the slab must
 * not carry the reader to an error screen.
 */
export function rememberSpecies(id: number): void {
  if (!openable(id)) {
    return;
  }
  lastSpeciesId.value = id;
  try {
    globalThis.sessionStorage?.setItem(LAST_SPECIES_STORAGE_KEY, String(id));
  } catch {
    // the in-memory ref is still right for this page load; persistence is a bonus
  }
}

/** Forgets the remembered species. Tests use it so one case cannot open where another left off. */
export function resetLastSpecies(): void {
  lastSpeciesId.value = DEFAULT_SPECIES_ID;
  try {
    globalThis.sessionStorage?.removeItem(LAST_SPECIES_STORAGE_KEY);
  } catch {
    // nothing to clear
  }
}
