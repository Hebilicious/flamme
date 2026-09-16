/**
 * The transition, guarded at the source level.
 *
 * `scripts/transition-check.ts` is the proof: it drives a browser, captures the sidebar's pixels frame
 * by frame and fails if the chrome is ever painted from a snapshot. This file is the cheap half that
 * runs in CI on every commit, and it exists because the failure it guards against is a *reintroduced*
 * one: the app used to name the top bar, the sidebar, the footer and the content area for the View
 * Transitions API, and a name is what puts an element into a bitmap. A scroll container in that bitmap
 * is shown at the scroll offset it had when the snapshot was taken, which is a page that jumps.
 *
 * So: nothing is named, nothing is snapshotted, and the only animation is the content fade in
 * `src/navigation.ts`. Each assertion below is a line a future change would have to add on purpose.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILD_PLACEHOLDER } from '../src/sw-protocol.js';
import { appDir } from '../scripts/build-content.ts';

/**
 * The code of a source file, with its comments removed.
 *
 * The guards below are about what the app *does*, and this app documents why it does not use view
 * transitions: a substring of a comment is not a declaration. Stripping comments is what keeps the
 * explanation ("no `view-transition-name`, and here is why") from failing the check it explains.
 */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replaceAll(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(/(^|\s)\/\/[^\n]*/g, '$1');
}

/** Every source file the app ships, as paths relative to `apps/docs`. */
function sourceFiles(dir = resolve(appDir, 'src')): readonly string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.isFile() && /\.(ts|vue|css)$/.test(entry.name) ? [full] : [];
  });
}

describe('nothing is snapshotted for a route change', () => {
  it('names no element for a view transition, anywhere in the app', () => {
    const named = sourceFiles().filter((file) => code(file).includes('view-transition-name'));
    expect(named).toEqual([]);
  });

  it('has no view transition rule left in the stylesheet', () => {
    const css = code(resolve(appDir, 'src/styles.css'));
    expect(css).not.toContain('view-transition');
    expect(css).not.toContain('@view-transition');
  });

  it('never starts a view transition', () => {
    const starting = sourceFiles().filter((file) => code(file).includes('startViewTransition'));
    expect(starting).toEqual([]);
  });

  it('animates the content area and nothing else', () => {
    // The fade is the only animation on the navigation path: one element, one property, one call.
    const navigation = code(resolve(appDir, 'src/navigation.ts'));
    expect(navigation).toContain("document.getElementById('content')");
    expect(navigation).toContain('fadeContentIn');
    expect(navigation).toContain('opacity');
    expect(navigation).not.toContain('transform');
  });
});

describe('a page knows which build it is', () => {
  it('carries the build tag placeholder in the shell', () => {
    // `scripts/prerender.ts` fills it in; `src/sw.ts` compares it with its controller's version, which
    // is how a page that booted with older markup reloads instead of running two builds at once.
    const shell = readFileSync(resolve(appDir, 'index.html'), 'utf8');
    expect(shell).toContain(`<meta name="flamme-build" content="${BUILD_PLACEHOLDER}" />`);
    const worker = readFileSync(resolve(appDir, 'src/sw.ts'), 'utf8');
    expect(worker).toContain("meta[name=\"flamme-build\"]");
    expect(worker).toContain('BUILD_PLACEHOLDER');
  });
});
