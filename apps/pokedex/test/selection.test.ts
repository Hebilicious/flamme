/**
 * The control/prose selection rule (`src/styles.css`).
 *
 * The owner's screenshot showed `NEXT` selected after a tap: a press on a control is a press, not a
 * text selection. The rule is one declaration block that lists the device's controls by class, and it
 * is deliberately **not** on `body`, on `.shell` or on `.device`: the flavour text, the move readout
 * and the counters are prose a reader may well want to copy.
 *
 * jsdom resolves no `user-select`, so the rule is asserted where it is written: the stylesheet is read
 * and parsed, and the selectors that carry `user-select: none` are checked against the app's two
 * lists. `test/browser-checks.ts` is the other half: it reads the **computed** style in the built app,
 * on both screens and at both viewports, where a cascade mistake would show up.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
/** The stylesheet with its comments removed, so a block's selector is only its selector. */
const stylesheet = readFileSync(resolve(here, '../src/styles.css'), 'utf8').replaceAll(
  /\/\*[\S\s]*?\*\//g,
  '',
);

/** The classes whose press must not start a selection: the device's whole set of controls. */
const CONTROLS = [
  '.nav-slab',
  '.device-title',
  '.tab',
  '.dex-chip',
  '.gen-chip',
  '.dex-clear',
  '.favorite-button',
  '.favorite-retry',
  '.dex-row',
  '.favorite-preview',
  '.favorite-entry',
  '.preview',
  '.preview-placeholder',
  '.species-nav a',
  '.species-nav [data-disabled=\'true\']',
  '.page-button',
  '.dpad',
  '.hinge',
  '.buttons',
  '.speaker',
  '.favorites',
] as const;

/** The prose, which stays selectable: the flavour text, the move readout, the counters. */
const PROSE = ['.flavor-text', '.move', '.move-counter', '.dex-count', '.dex-search-input'] as const;

/** Every declaration block of the stylesheet, as `{ selector, body }`. */
function blocks(): readonly { readonly selector: string; readonly body: string }[] {
  const found: { selector: string; body: string }[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match = pattern.exec(stylesheet);
  while (match !== null) {
    found.push({ selector: (match[1] ?? '').trim(), body: match[2] ?? '' });
    match = pattern.exec(stylesheet);
  }
  return found;
}

/** The selectors of every block that sets `user-select` (or its prefixed twin). */
function selectorsSettingUserSelect(): readonly string[] {
  return blocks()
    .filter((block) => /(^|[;\s])-?webkit-?user-select\s*:|(^|[;\s])user-select\s*:/.test(block.body))
    .flatMap((block) => block.selector.split(',').map((selector) => selector.trim()))
    .filter((selector) => selector !== '');
}

describe('the selection rule', () => {
  const selectors = selectorsSettingUserSelect();

  it('takes the selection away from every control class', () => {
    for (const control of CONTROLS) {
      expect(selectors, `${control} must be in the user-select rule`).toContain(control);
    }
  });

  it('sets it to none, not to text', () => {
    const unselectable = blocks().filter((block) => selectors.some((selector) => block.selector.includes(selector)));
    expect(unselectable.length).toBeGreaterThan(0);
    for (const block of unselectable) {
      expect(block.body).toMatch(/user-select:\s*none/);
      // the prefixed twin keeps older WebKit engines from selecting the label anyway
      expect(block.body).toMatch(/-webkit-user-select:\s*none/);
    }
  });

  it('leaves the prose alone', () => {
    for (const prose of PROSE) {
      expect(selectors, `${prose} is prose and must stay selectable`).not.toContain(prose);
    }
  });

  it('is on the controls, never on the page they sit in', () => {
    for (const blanket of ['body', '.shell', '.device', '*']) {
      expect(selectors, `${blanket} must not carry the rule`).not.toContain(blanket);
    }
  });
});
