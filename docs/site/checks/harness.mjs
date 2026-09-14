#!/usr/bin/env node
/**
 * The shared helpers every check module in this directory runs its assertions through.
 *
 * A check module exports `run(harness)` and receives this module's namespace: the readers that
 * take a served page apart (`read`, `contentOf`, `codeBlocks`, `decode`, `decoded`, `articleText`,
 * `tagFreeText`), the assertion helpers that count failures (`has`, `ok`, `fail`, `failures`), the
 * section heading (`section`), and the site facts the checks compare against (`PAGES`, `SITE`,
 * `docsDir`, `distDir`, `assetDir`, `cssFiles`, `OWNED_PAGES`).
 *
 * Two environment variables keep concurrent work out of each other's way:
 *
 *   - `FLAMME_DOCS_OUT` is read by `docs/.vitepress/config.ts` and moves the build's output
 *     directory;
 *   - `FLAMME_DOCS_DIST` is read here and moves the directory the checks read.
 *
 * Unset, both stay where they have always been: `docs/site/dist`. The recipe is in
 * `docs/site/README.md`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGES, SITE, docsDir } from '../../.vitepress/site.mjs';

/**
 * The pages whose per-page assertions have a module of their own (`index.mjs`, `concepts.mjs`).
 *
 * Their lines would otherwise be scattered through several concern sections, so those sections skip
 * these pages and the page module prints them under its own heading. Every concern that aggregates
 * over `PAGES` still reads these pages: the set decides who prints a page's line, not what is
 * checked.
 */
export const OWNED_PAGES = new Set(['index.html', 'concepts.html']);

const here = dirname(fileURLToPath(import.meta.url));
const configuredDist = process.env.FLAMME_DOCS_DIST;

export const distDir =
  configuredDist === undefined || configuredDist === '' ? join(here, '..', 'dist') : configuredDist;

export const read = (name) => readFileSync(join(distDir, name), 'utf8');

/** One page's article: from the content container to the end of `<main>`. */
export function contentOf(name) {
  const html = read(name);
  const start = html.indexOf('class="vp-doc');
  const from = start === -1 ? 0 : html.indexOf('>', start) + 1;
  const end = html.lastIndexOf('</main>');
  return html.slice(from, end === -1 ? undefined : end);
}

/** One code block's text, with its highlighted spans taken out. */
export const codeBlocks = (name) =>
  [...contentOf(name).matchAll(/<div class="code-block"[^>]*>([\s\S]*?)<\/div>/g)].map((match) =>
    match[1].replace(/<[^>]*>/g, ''),
  );

/** The entities a page uses for ordinary characters, back to those characters. */
export const decode = (text) =>
  text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&middot;/g, '·')
    .replace(/&#123;/g, '{')
    .replace(/&#36;/g, '$')
    .replace(/&amp;/g, '&');

export const decoded = (name) => decode(contentOf(name));

/** The page's text with the tags taken out, for prose that spans inline markup. */
export const articleText = (name) =>
  decode(contentOf(name).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The page's text with the tags removed and nothing put in their place.
 *
 * A `<code>` span in a table cell must not split the sentence it sits in, which is why this is not
 * `articleText`: "the CLI adds `explain`, `refs` and `init`" has to read as one run of text.
 */
export const tagFreeText = (name) => decode(contentOf(name).replace(/<[^>]*>/g, ''));

export const count = (text, re) => (text.match(re) ?? []).length;

/** A `<table>`'s rows as flat text, which two pages parse their tables with. */
export const rowsOf = (table) =>
  [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) =>
    match[1]
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );

const state = { failed: 0 };

/** How many assertions have failed, for the runner's total line. */
export const failures = () => state.failed;

/** A section heading. `lead` is false only for the first one, which the script opens with. */
export const section = (title, lead = true) => console.log(`${lead ? '\n' : ''}--- ${title} ---`);

/** A `FAIL` line the assertion helpers cannot express, counted like any other failure. */
export const fail = (message) => {
  state.failed += 1;
  console.log(`FAIL ${message}`);
};

export const has = (label, text, needle) => {
  const ok = text.includes(needle);
  if (!ok) state.failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) console.log(`     missing: ${JSON.stringify(needle.slice(0, 120))}`);
};

export const ok = (label, condition, detail = '') => {
  if (!condition) state.failed += 1;
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition && detail !== '') console.log(`     ${detail}`);
};

/** The built assets directory and the stylesheets in it, as `assets/<name>.css` paths. */
export const assetDir = join(distDir, 'assets');
export const cssFiles = readdirSync(assetDir)
  .filter((name) => name.endsWith('.css'))
  .map((name) => join('assets', name));

export { PAGES, SITE, docsDir };
