/**
 * The per-page syntax switch: the state machine behind the markup the build wrote.
 *
 * The markup is emitted by `plugins/switch.mjs` during the build: a `[role="tablist"]` of
 * buttons, then one `[role="tabpanel"]` per variant with the first visible and the rest `hidden`.
 * That is the whole no-JavaScript story: without any client script the first variant is what a
 * reader sees, and the other variants are still in the HTML for a search engine or for a reader
 * who saves the page.
 *
 * The runtime only moves `hidden` and `aria-selected`, so a selected variant is always a real
 * code block from the built HTML; nothing is re-rendered and nothing is fetched. The behaviour
 * lives here, apart from the Vue component, because the listeners are delegated from `document`:
 * one listener for the whole site beats one per switch per client-side navigation, and the
 * markdown-rendered HTML has no component of its own to bind to.
 */

/** The stored preference key. One key for the whole site: the choice is a reading style. */
export const STORAGE_KEY = 'flamme-doc-style';

interface SwitchGroup {
  tabs: HTMLButtonElement[];
  panels: Map<string, HTMLElement>;
}

/** Every switch in the given tree, in document order. */
export function switchGroups(scope: ParentNode = document): SwitchGroup[] {
  const found: SwitchGroup[] = [];
  for (const element of scope.querySelectorAll<HTMLElement>('.flamme-switch')) {
    const tabs = [...element.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const panels = new Map<string, HTMLElement>();
    for (const panel of element.querySelectorAll<HTMLElement>('[role="tabpanel"]')) {
      panels.set(panel.dataset.style ?? '', panel);
    }
    if (tabs.length > 0) found.push({ tabs, panels });
  }
  return found;
}

export function readStoredStyle(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeStyle(style: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, style);
  } catch {
    /* storage is unavailable: the choice lasts for this page view only */
  }
}

/**
 * Selects one style inside one group.
 *
 * `hidden` is written on every panel rather than toggled, so a panel the build marked `hidden`
 * and one an earlier selection hid end up in the same state.
 */
function select(group: SwitchGroup, style: string, moveFocus: boolean): void {
  const target = group.panels.has(style) ? style : (group.tabs[0]?.dataset.style ?? style);
  for (const [name, panel] of group.panels) panel.hidden = name !== target;
  for (const tab of group.tabs) {
    const selected = tab.dataset.style === target;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && moveFocus) tab.focus();
  }
}

function groupOf(tab: HTMLButtonElement): SwitchGroup | undefined {
  return switchGroups().find((entry) => entry.tabs.includes(tab));
}

/** Applies the stored preference to every switch on the page. Safe to call repeatedly. */
export function applyStoredStyle(): void {
  const stored = readStoredStyle();
  if (stored === null) return;
  for (const group of switchGroups()) select(group, stored, false);
}

/** Selects and stores a style, in the group the tab belongs to. */
export function selectStyle(tab: HTMLButtonElement): void {
  const group = groupOf(tab);
  const style = tab.dataset.style;
  if (group === undefined || style === undefined) return;
  select(group, style, false);
  storeStyle(style);
}

/** Moves selection and focus by `delta` tabs, or to an absolute index when one is given. */
export function stepStyle(tab: HTMLButtonElement, delta: number, absolute?: number): void {
  const group = groupOf(tab);
  if (group === undefined) return;
  const from = group.tabs.indexOf(tab);
  const index = absolute ?? (from + delta + group.tabs.length) % group.tabs.length;
  const style = group.tabs[index]?.dataset.style;
  if (style === undefined) return;
  select(group, style, true);
}

/** The tab a keyboard event is aimed at, or `undefined` when the event is not a tab keypress. */
export function tabFromEvent(event: Event): HTMLButtonElement | undefined {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return undefined;
  const tab = target.closest<HTMLButtonElement>('[role="tab"]');
  return tab ?? undefined;
}

/**
 * The keyboard behaviour `role="tablist"` promises: arrows move within the strip, Home and End
 * jump to its ends, and Enter or Space takes the tab under the focus.
 */
export function onSwitchKeydown(event: KeyboardEvent): void {
  const tab = tabFromEvent(event);
  if (tab === undefined) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault();
    stepStyle(tab, 1);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault();
    stepStyle(tab, -1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    stepStyle(tab, 0, 0);
  } else if (event.key === 'End') {
    const group = groupOf(tab);
    if (group !== undefined) {
      event.preventDefault();
      stepStyle(tab, 0, group.tabs.length - 1);
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    selectStyle(tab);
  }
}
