/**
 * Hardware theme and type-reactive ambient aura state for the Pokédex OS shell.
 */
import { ref } from 'vue';

/** Supported Pokédex hardware finishes. */
export type HardwareTheme = 'crimson' | 'obsidian' | 'olive';

const STORAGE_KEY = 'flamme.pokedex.theme.v1';
const VALID_THEMES = new Set<string>(['crimson', 'obsidian', 'olive']);

function readInitialTheme(): HardwareTheme {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (stored !== null && stored !== undefined && VALID_THEMES.has(stored)) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded by VALID_THEMES.has
      return stored as HardwareTheme;
    }
  } catch {
    return 'crimson';
  }
  return 'crimson';
}

const currentTheme = ref<HardwareTheme>(readInitialTheme());

/** Applies `theme` to the document root and persists the preference. */
export function setHardwareTheme(theme: HardwareTheme): void {
  currentTheme.value = theme;
  initHardwareTheme();
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    return;
  }
}

/** Cycles through the three hardware skins (`crimson` -> `obsidian` -> `olive`). */
export function cycleHardwareTheme(): HardwareTheme {
  const order: readonly HardwareTheme[] = ['crimson', 'obsidian', 'olive'];
  const next = order[(order.indexOf(currentTheme.value) + 1) % order.length] ?? 'crimson';
  setHardwareTheme(next);
  return next;
}

/** Applies the initial theme attribute to `<html>` on boot. */
export function initHardwareTheme(): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset['theme'] = currentTheme.value;
    const housing = getComputedStyle(root).getPropertyValue('--housing').trim();
    if (housing) {
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', housing);
    }
  }
}

/** Reactive handle to the current Pokédex hardware finish. */
export function useHardwareTheme() {
  return {
    theme: currentTheme,
    setTheme: setHardwareTheme,
    cycleTheme: cycleHardwareTheme,
  };
}

export const hardwareFinishes = [
  { id: 'crimson', name: 'Crimson Field OS' },
  { id: 'obsidian', name: 'Rotom Obsidian' },
  { id: 'olive', name: 'Classic Olive LCD' },
] as const;
