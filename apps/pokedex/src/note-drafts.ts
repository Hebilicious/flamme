/** The Trainer Field Notes as they are typed, kept on the device until the reader saves them. */
import { ref } from 'vue';

const NOTES_STORAGE_KEY = 'flamme.pokedex.notes.v1';
const MAX_NOTE_LENGTH = 1000;

function readDrafts(): Readonly<Record<number, string>> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTES_STORAGE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([key, value]) =>
          Number.isInteger(Number(key)) && Number(key) >= 1 && typeof value === 'string',
      ),
    );
  } catch {
    return {};
  }
}

const drafts = ref(readDrafts());

/** The draft for one species, or `undefined` when nobody typed one. */
export function noteDraft(id: number): string | undefined {
  return drafts.value[id];
}

/** Keeps a draft; `false` when the browser refuses to store it. */
export function saveNoteDraft(id: number, text: string): boolean {
  const draft = text.trim() === '' ? '' : text.slice(0, MAX_NOTE_LENGTH);
  drafts.value = { ...drafts.value, [id]: draft };
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(drafts.value));
    return true;
  } catch {
    return false;
  }
}

/** Forgets every draft (used in tests). */
export function resetNoteDrafts(): void {
  drafts.value = {};
  localStorage.removeItem(NOTES_STORAGE_KEY);
}
