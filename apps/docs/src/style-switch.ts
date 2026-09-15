/**
 * The syntax switch, client side: the control the build emits around a run of `{style=...}` fences.
 *
 * The panels and the buttons are in the prerendered HTML (`scripts/build-content.ts`), so the page
 * reads without JavaScript: the first panel is visible and the tabs are inert until this module
 * installs. What it adds is the choice: one `data-flamme-style` attribute on `<html>`, one
 * `localStorage` key, and a click handler. The attribute is also what the stylesheet reads, so the
 * switch costs no render.
 *
 * The key and the attribute are the retired VitePress site's (`flamme-doc-style`,
 * `html[data-flamme-style]`), kept so a reader who set the preference on that site still has it here.
 * `index.html` reads the key before the first paint, which is why the panels do not flash.
 */

/** The storage key and the attribute the retired site used, kept on purpose. */
export const STYLE_KEY = 'flamme-doc-style';
export const STYLE_ATTRIBUTE = 'flammeStyle';

/** The styles the switch knows, in the order the control lists them. */
export const STYLES = ['gql', 'ts'] as const;

/** The style the page is showing. */
export function currentStyle(): string {
  const value = document.documentElement.dataset[STYLE_ATTRIBUTE];
  return value === undefined || value === '' ? 'gql' : value;
}

/** Shows one style: the attribute, the pressed state of every tab, and the stored preference. */
export function applyStyle(style: string): void {
  document.documentElement.dataset[STYLE_ATTRIBUTE] = style;
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.style-switch-tab')) {
    tab.setAttribute('aria-pressed', String(tab.dataset['style'] === style));
  }
  try {
    localStorage.setItem(STYLE_KEY, style);
  } catch {
    // A reader in private mode still gets the switch for this page; only the preference is lost.
  }
}

/**
 * Installs the click handler. One listener on the document, so panels that arrive with a client-side
 * navigation (the content HTML is rendered per page) are covered without re-installing.
 */
export function installStyleSwitch(): () => void {
  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLElement>('.style-switch-tab');
    const style = tab?.dataset['style'];
    if (style !== undefined) {
      applyStyle(style);
    }
  };
  document.addEventListener('click', onClick);
  applyStyle(currentStyle());
  return () => document.removeEventListener('click', onClick);
}
