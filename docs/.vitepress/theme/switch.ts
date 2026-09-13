/**
 * The per-page syntax switch: the state machine behind the markup the build wrote.
 *
 * The markup is emitted by `plugins/switch.mjs` during the build: ONE sticky control for the page
 * (a `[role="tablist"]` of three buttons) and then, per example group, a `[role="tabpanel"]` per
 * variant with the first visible and the rest `hidden`. That is the whole no-JavaScript story:
 * without any client script the first variant of every group is what a reader sees, and the other
 * variants are still in the HTML for a search engine or for a reader who saves the page.
 *
 * The runtime only moves `hidden` and `aria-selected`, so a selected variant is always a real code
 * block from the built HTML; nothing is re-rendered and nothing is fetched. One click on the page
 * control selects that style in every group on the page; a group that does not carry the chosen
 * style (a two-style example) keeps its own first variant rather than rendering nothing.
 *
 * The behaviour lives here, apart from the Vue component, because the listeners are delegated from
 * `document`: one listener for the whole site beats one per control per client-side navigation, and
 * the markdown-rendered HTML has no component of its own to bind to.
 *
 * The chosen style is also mirrored onto `<html data-flamme-style="...">`, which `switch.css` reads
 * to select the panel before the bundle runs, and which a one-line script in the document head sets
 * from `localStorage` before the first paint. Without that, a reader who chose a style on one page
 * would see the document-file variant flash on the next one.
 */

/** The stored preference key. One key for the whole site: the choice is a reading style. */
export const STORAGE_KEY = 'flamme-doc-style';

/** The attribute `switch.css` selects on; also what keeps the pre-paint choice out of the DOM diff. */
export const STYLE_ATTRIBUTE = 'flammeStyle';

/** The styles a stored value may name, so a hand-edited `localStorage` cannot hide a page. */
const KNOWN_STYLES = new Set(['gql', 'ts', 'inline']);

interface SwitchPanel {
  readonly style: string;
  readonly element: HTMLElement;
}

interface SwitchGroup {
  readonly element: HTMLElement;
  readonly panels: readonly SwitchPanel[];
}

/** Every variant group in the given tree, in document order. */
export function switchGroups(scope: ParentNode = document): SwitchGroup[] {
  const found: SwitchGroup[] = [];
  for (const element of scope.querySelectorAll<HTMLElement>('.flamme-switch')) {
    const panels = [...element.querySelectorAll<HTMLElement>('[role="tabpanel"]')].map((panel) => ({
      style: panel.dataset.style ?? '',
      element: panel,
    }));
    if (panels.length > 0) found.push({ element, panels });
  }
  return found;
}

/** The tabs of the page control, in author order, or an empty list on a page with no examples. */
export function styleBarTabs(scope: ParentNode = document): HTMLButtonElement[] {
  const bar = scope.querySelector<HTMLElement>('[data-flamme-stylebar]');
  if (bar === null) return [];
  return [...bar.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

export function readStoredStyle(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored !== null && KNOWN_STYLES.has(stored) ? stored : null;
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
 * Selects one style in one group: the chosen variant when the group has it, its first variant
 * otherwise.
 *
 * `hidden` is written on every panel rather than toggled, so a panel the build marked `hidden`
 * and one an earlier selection hid end up in the same state.
 */
function selectGroup(group: SwitchGroup, style: string): void {
  const target = group.panels.some((panel) => panel.style === style)
    ? style
    : (group.panels[0]?.style ?? style);
  for (const panel of group.panels) panel.element.hidden = panel.style !== target;
}

/**
 * Applies a style to the whole page: every group, and the page control's own selected tab.
 *
 * The `<html>` attribute is the pre-paint half of the same decision (`switch.css` reads it), so it
 * is written here too: a selection made in this session and one restored from storage must leave
 * the page in exactly one state.
 */
export function applyStyle(style: string, moveFocus = false): void {
  const groups = switchGroups();
  for (const group of groups) selectGroup(group, style);
  const tabs = styleBarTabs();
  // A stored style this page does not offer selects the control's first tab, so the control never
  // claims a variant the page cannot show.
  const offered = tabs.some((tab) => tab.dataset.style === style);
  const shown = offered ? style : (tabs[0]?.dataset.style ?? style);
  if (groups.length > 0 || tabs.length > 0) {
    document.documentElement.dataset[STYLE_ATTRIBUTE] = shown;
  }
  for (const tab of tabs) {
    const selected = tab.dataset.style === shown;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && moveFocus) tab.focus();
  }
}

/** Applies the stored preference to the whole page. Safe to call repeatedly. */
export function applyStoredStyle(): void {
  const stored = readStoredStyle();
  if (stored === null) return;
  applyStyle(stored);
}

/** Selects and stores a style, from the page control's tab. */
export function selectStyle(tab: HTMLButtonElement): void {
  const style = tab.dataset.style;
  if (style === undefined) return;
  applyStyle(style);
  storeStyle(style);
}

/** Moves selection and focus by `delta` tabs, or to an absolute index when one is given. */
export function stepStyle(tab: HTMLButtonElement, delta: number, absolute?: number): void {
  const tabs = styleBarTabs();
  const from = tabs.indexOf(tab);
  if (from === -1) return;
  const index = absolute ?? (from + delta + tabs.length) % tabs.length;
  const style = tabs[index]?.dataset.style;
  if (style === undefined) return;
  applyStyle(style, true);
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
    const tabs = styleBarTabs();
    if (tabs.length > 0) {
      event.preventDefault();
      stepStyle(tab, 0, tabs.length - 1);
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    selectStyle(tab);
  }
}
