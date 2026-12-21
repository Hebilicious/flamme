/**
 * Local-first reactive store for the 6-slot Battle Party and per-species Trainer Field Notes.
 *
 * Persists immediately to `localStorage` so offline edits survive hard reloads, while synchronizing
 * cleanly with the Pokédex GraphQL API (`setParty` / `setNote`) whenever online.
 */
import { computed, ref } from 'vue';
import { DEX_SIZE } from '../shared/dex-search.js';

const PARTY_STORAGE_KEY = 'flamme.pokedex.party.v1';
const NOTES_STORAGE_KEY = 'flamme.pokedex.notes.v1';

/** Maximum number of Pokémon allowed in an active Battle Party. */
export const MAX_PARTY_SLOTS = 6;

function readStoredParty(): number[] | null {
  try {
    const raw = globalThis.localStorage?.getItem(PARTY_STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return null;
    }
    const unique: number[] = [];
    for (const item of parsed) {
      if (
        typeof item === 'number' &&
        Number.isInteger(item) &&
        item >= 1 &&
        item <= DEX_SIZE &&
        !unique.includes(item) &&
        unique.length < MAX_PARTY_SLOTS
      ) {
        unique.push(item);
      }
    }
    return unique;
  } catch {
    return null;
  }
}

function readStoredNotes(): Record<number, string> {
  try {
    const raw = globalThis.localStorage?.getItem(NOTES_STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<number, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key);
      if (Number.isInteger(id) && id >= 1 && typeof value === 'string') {
        result[id] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

const restoredParty = readStoredParty();
let initialized = restoredParty !== null;
const partySaved = ref(true);
const partyIds = ref<readonly number[]>(restoredParty ?? []);
const notesById = ref<Readonly<Record<number, string>>>(readStoredNotes());

function persistParty(next: readonly number[]): void {
  try {
    globalThis.localStorage.setItem(PARTY_STORAGE_KEY, JSON.stringify(next));
    partySaved.value = true;
  } catch {
    partySaved.value = false;
  }
}

function persistNotes(next: Readonly<Record<number, string>>): boolean {
  try {
    globalThis.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/** Replaces the Battle Party with up to 6 unique valid species IDs. */
export function setPartyIds(ids: readonly number[]): void {
  const next: number[] = [];
  for (const id of ids) {
    if (
      Number.isInteger(id) &&
      id >= 1 &&
      id <= DEX_SIZE &&
      !next.includes(id) &&
      next.length < MAX_PARTY_SLOTS
    ) {
      next.push(id);
    }
  }
  initialized = true;
  partyIds.value = next;
  persistParty(next);
}

/** Adds or removes one species from the 6-slot Battle Party. Returns whether it is now in the party. */
export function togglePartyMember(id: number): boolean {
  const current = partyIds.value;
  if (current.includes(id)) {
    setPartyIds(current.filter((entry) => entry !== id));
    return false;
  }
  if (current.length >= MAX_PARTY_SLOTS) {
    return false;
  }
  setPartyIds([...current, id]);
  return true;
}

/** Removes one species from the Battle Party. */
export function removePartyMember(id: number): void {
  setPartyIds(partyIds.value.filter((entry) => entry !== id));
}

/** Clears all slots in the Battle Party. */
export function clearParty(): void {
  setPartyIds([]);
}

/** Reads the Trainer Field Note for one species. */
export function trainerNoteOf(id: number): string {
  return notesById.value[id] ?? '';
}

/** Saves or clears a Trainer Field Note for one species. */
export function saveTrainerNote(id: number, text: string): boolean {
  const trimmed = text.slice(0, 1000);
  const next = { ...notesById.value };
  if (trimmed.trim().length === 0) {
    next[id] = '';
  } else {
    next[id] = trimmed;
  }
  notesById.value = next;
  return persistNotes(next);
}

/** Resets party and notes state (used in tests). */
export function resetPartyStore(): void {
  initialized = false;
  partyIds.value = [];
  notesById.value = {};
  persistParty([]);
  persistNotes({});
}

/** Reactive access to the Battle Party and Trainer Field Notes. */
export function usePartyStore() {
  const isFull = computed(() => partyIds.value.length >= MAX_PARTY_SLOTS);
  const count = computed(() => partyIds.value.length);

  return {
    partyIds,
    partySaved,
    seedParty(ids: readonly number[]) {
      if (!initialized) setPartyIds(ids);
    },
    notesById,
    count,
    isFull,
    inParty: (id: number): boolean => partyIds.value.includes(id),
    setParty: setPartyIds,
    toggleMember: togglePartyMember,
    removeMember: removePartyMember,
    clearParty,
    noteOf: trainerNoteOf,
    saveNote: saveTrainerNote,
  };
}
