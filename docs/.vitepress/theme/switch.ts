/**
 * The syntax switch: the state behind the control the nav bar renders.
 *
 * The panels are emitted by `plugins/switch.mjs` during the build: per example group, a
 * `[role="group"]` whose panels each carry `data-style`, the first visible and the rest `hidden`.
 * That is the whole no-JavaScript story. Without any client script the first variant of every group
 * is what a reader sees, and the other variants are still in the HTML for a search engine or for a
 * reader who saves the page.
 *
 * Three things live here rather than in the component, because two instances of the component exist
 * (the nav bar's control and the one inside the mobile menu) and they have to agree:
 *
 *   - the stored preference, read from `localStorage` under `STORAGE_KEY`;
 *   - the mirror of the choice on `<html data-flamme-style="...">`, which `switch.css` reads to
 *     select the panel before the bundle runs. A one-line script in the document head sets it from
 *     `localStorage` before the first paint, which is what stops a reader who chose the module
 *     spelling from seeing the document-file variant flash on the next page;
 *   - the shared `currentStyle` ref, so a click in one control moves the pressed state in both.
 *
 * The runtime only moves `hidden` and the pressed state, so a selected variant is always a real
 * code block from the built HTML; nothing is re-rendered and nothing is fetched. A group that does
 * not carry the chosen style (a one-variant example, which is what a fragment example is) keeps its
 * own first variant rather than rendering nothing.
 */

import { ref, type Ref } from 'vue';

import { STYLE_LABELS, STYLE_ORDER } from '../plugins/switch.mjs';

/** The stored preference key. One key for the whole site: the choice is a reading style. */
export const STORAGE_KEY = 'flamme-doc-style';

/** The attribute `switch.css` selects on; also what keeps the pre-paint choice out of the DOM diff. */
export const STYLE_ATTRIBUTE = 'flammeStyle';

/** The styles a stored value may name, so a hand-edited `localStorage` cannot hide a page. */
const KNOWN_STYLES = new Set<string>(STYLE_ORDER);

/** The styles the control offers, in order, with the label each button shows. */
export const STYLES: readonly { readonly style: string; readonly label: string }[] = STYLE_ORDER.map(
  (style: string) => ({ style, label: STYLE_LABELS[style] ?? style }),
);

/** The style the reader has chosen. Shared by every control instance. */
export const currentStyle: Ref<string> = ref(STYLE_ORDER[0] ?? 'gql');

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
    const panels = [...element.querySelectorAll<HTMLElement>('.flamme-switch-panel')].map(
      (panel) => ({
        style: panel.dataset.style ?? '',
        element: panel,
      }),
    );
    if (panels.length > 0) found.push({ element, panels });
  }
  return found;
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
 * Applies a style to the whole page: every group, and the `<html>` attribute the CSS reads.
 *
 * The attribute is the pre-paint half of the same decision, so it is written here too: a selection
 * made in this session and one restored from storage must leave the page in exactly one state.
 */
export function applyStyle(style: string): void {
  for (const group of switchGroups()) selectGroup(group, style);
  document.documentElement.dataset[STYLE_ATTRIBUTE] = style;
}

/** Applies the stored preference, or keeps the current one, and records it. Safe to call repeatedly. */
export function applyStoredStyle(): void {
  const style = readStoredStyle() ?? currentStyle.value;
  currentStyle.value = style;
  applyStyle(style);
}

/** Selects and stores a style: what a click on one of the control's buttons does. */
export function selectStyle(style: string): void {
  if (!KNOWN_STYLES.has(style)) return;
  currentStyle.value = style;
  storeStyle(style);
  applyStyle(style);
}
