/**
 * Hardware theme and type-reactive ambient aura state for the Pokédex OS shell.
 */
import { ref } from 'vue';

/** Supported Pokédex hardware finishes (Light Crimson and Dark Obsidian). */
export type HardwareTheme = 'crimson' | 'obsidian';

const STORAGE_KEY = 'flamme.pokedex.theme.v1';
const THEMES: readonly HardwareTheme[] = ['crimson', 'obsidian'];

function readInitialTheme(): HardwareTheme {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    return THEMES.find((theme) => theme === stored) ?? 'crimson';
  } catch {
    return 'crimson';
  }
}

const currentTheme = ref<HardwareTheme>(readInitialTheme());

/** Applies `theme` to the document root and persists the preference. */
export function setHardwareTheme(theme: HardwareTheme): void {
  currentTheme.value = theme;
  const root = globalThis.document?.documentElement;
  root?.setAttribute('data-changing-theme', '');
  initHardwareTheme();
  root?.removeAttribute('data-changing-theme');
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    return;
  }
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
  };
}

export const hardwareFinishes = [
  { id: 'crimson', name: 'Light · Crimson Field' },
  { id: 'obsidian', name: 'Dark · Rotom Obsidian' },
] as const;
