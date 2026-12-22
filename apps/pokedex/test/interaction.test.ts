/**
 * The app's interaction language, as a test.
 *
 * The review found one `:hover` rule in the whole app (the dex row's band) and no `:active` anywhere:
 * no button, chip, slab, star or drawer entry answered the pointer. The rules themselves live next to
 * the components that own the control (a chip's hover is a chip's material), so what a source-reading
 * test can assert is that every control **has** them, and that they are the same kind of change:
 *
 * - a hover rule for the class (the material lights up);
 * - an active rule for the class, or the `NavLink` primitive's press, which every link in the app
 *   goes through (one pixel down);
 * - the global `:focus-visible` ring in `src/styles.css`, which no control overrides.
 *
 * What the browser actually paints under a real pointer is asserted in `test/browser-checks.ts`
 * (`HOVER_PROBE`): it hovers each control class and fails unless a computed style changed.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

/** Where a control's press comes from: its own file, or the `NavLink` primitive it renders as. */
type Press = 'own' | 'navlink';

/** One interactive control: its class, its stylesheet, and where its pressed state lives. */
interface Control {
  readonly name: string;
  readonly className: string;
  readonly file: string;
  readonly press: Press;
}

/**
 * Every control the review named, plus the two the drawer and the error screen own. The class is the
 * hook the browser check hovers, so the two lists have to agree.
 */
const CONTROLS: readonly Control[] = [
  { name: 'lid tab (dex)', className: 'nav-slab', file: 'src/pages/+layout.vue', press: 'navlink' },
  {
    name: 'lid title link',
    className: 'device-title',
    file: 'src/pages/+layout.vue',
    press: 'navlink',
  },
  {
    name: 'move arrow (up)',
    className: 'page-button',
    file: 'src/components/UpButton.vue',
    press: 'own',
  },
  {
    name: 'move arrow (down)',
    className: 'page-button',
    file: 'src/components/DownButton.vue',
    press: 'own',
  },
  {
    name: 'species slab',
    className: 'species-nav',
    file: 'src/components/MoveBrowser.vue',
    press: 'navlink',
  },
  {
    name: 'favourite star',
    className: 'favorite-button',
    file: 'src/components/SpeciesPanel.vue',
    press: 'own',
  },
  {
    name: 'row star',
    className: 'dex-row-favorite',
    file: 'src/components/DexRow/DexRow.vue',
    press: 'own',
  },
  {
    name: 'list row',
    className: 'dex-row',
    file: 'src/components/DexRow/DexRow.vue',
    press: 'navlink',
  },
  {
    name: 'type/generation chip',
    className: 'dex-chip',
    file: 'src/components/DexList.vue',
    press: 'own',
  },
  {
    name: 'clear button',
    className: 'dex-clear',
    file: 'src/components/DexList.vue',
    press: 'own',
  },
  {
    name: 'search box',
    className: 'dex-search-input',
    file: 'src/components/DexList.vue',
    press: 'own',
  },
  {
    name: 'tab bar tab',
    className: 'tab',
    file: 'src/components/MobileTabBar.vue',
    press: 'navlink',
  },
  {
    name: 'drawer entry',
    className: 'favorite-preview',
    file: 'src/components/FavoritePreview/FavoritePreview.vue',
    press: 'navlink',
  },
  {
    name: 'evolution slot',
    className: 'preview',
    file: 'src/components/SpeciesPreview/SpeciesPreview.vue',
    press: 'navlink',
  },
  { name: 'retry', className: 'retry', file: 'src/components/ErrorPanel.vue', press: 'own' },
];

/** A stylesheet with its comments removed: the parsing below is about rules, not prose. */
function stripComments(contents: string): string {
  return contents.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** The `<style>` blocks of one SFC, comments removed. */
function styles(contents: string): string {
  return stripComments(
    [...contents.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
      .map((match) => match[1] ?? '')
      .join('\n'),
  );
}

/** Every selector of every rule in one stylesheet. */
function selectors(css: string): string[] {
  return css
    .split('{')
    .map((chunk) => chunk.split('}').at(-1) ?? '')
    .flatMap((head) => head.split(','))
    .map((selector) => selector.trim())
    .filter((selector) => selector !== '');
}

/** `true` when some rule in `css` targets `className` and carries the pseudo-class. */
function hasRule(css: string, className: string, pseudo: string): boolean {
  const token = new RegExp(`\\.${className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  return selectors(css).some((selector) => token.test(selector) && selector.includes(pseudo));
}

describe('every control answers the pointer and the keyboard', () => {
  const globalStyles = stripComments(read('../src/styles.css'));
  const navLink = styles(read('../src/components/NavLink.vue'));

  for (const control of CONTROLS) {
    const own = styles(read(`../${control.file}`));

    it(`${control.name} (${control.className}) has a hover rule`, () => {
      expect(hasRule(own, control.className, ':hover')).toBe(true);
    });

    it(`${control.name} (${control.className}) has a pressed state`, () => {
      const pressed =
        control.press === 'own'
          ? hasRule(own, control.className, ':active')
          : hasRule(navLink, 'nav-link', ':active');
      expect(pressed).toBe(true);
    });
  }

  it('states the app’s one focus treatment globally, so no control can drift from it', () => {
    const focus = selectors(globalStyles).filter((selector) => selector.includes(':focus-visible'));
    expect(focus).toContain(':focus-visible');
    expect(globalStyles).toContain('outline: 3px solid var(--light-yellow)');
    for (const control of CONTROLS) {
      expect(styles(read(`../${control.file}`))).not.toContain(':focus-visible');
    }
  });
});
