#!/usr/bin/env node
/**
 * Targeted assertions over the built site in `docs/site/dist`.
 *
 * This is the VitePress port of two scripts the hand-written generator owned:
 *
 *   - `checks.mjs`, which asserted that specific documented facts reached the served HTML, so a
 *     section could not be dropped by an edit that still built;
 *   - the parts of `verify.mjs` that are facts about the reader's copy rather than about a page:
 *     no remote asset, every referenced asset on disk, every code block whole, and the local
 *     search index.
 *
 * Both read the output of `vitepress build docs` and nothing else: a page is checked as it is
 * served, not as it was authored. Run it with `pnpm docs:site`, with `pnpm docs:checks`, or on its
 * own against an existing `docs/site/dist/`.
 *
 * This file is the runner. The assertions themselves live in `docs/site/checks/`, one module per
 * page or concern, each exporting `run(harness)`; `docs/site/checks/harness.mjs` holds the readers
 * and the failure counting they share. The modules run in the fixed order below, which is the order
 * their sections appear in the report.
 *
 * `index.mjs` and `concepts.mjs` come first because their assertions would otherwise be scattered
 * through the concern sections, which run over every page: those sections skip the two pages and the
 * page module prints their lines in one block. A page whose assertions live in one section keeps its
 * own module in that section's place: `directives.mjs`, `routing.mjs`, `parity.mjs` and the rest.
 *
 * Three details of the port are worth knowing when reading the assertions:
 *
 *   - VitePress slugifies a heading differently from the old generator: `_` becomes `-` and a
 *     leading digit is prefixed with `_`, so `#when_and_when_not` is `id="when-and-when-not"` and
 *     `## 8. Routing` is `id="_8-routing-and-data-loading"`. No page links to the old spellings.
 *   - Text and attributes arrive with entities (`&#39;` for an apostrophe, `&amp;` for an
 *     ampersand), so every page is read through `decoded()` and the assertions name the character
 *     a reader sees.
 *   - The content container is VitePress's `class="vp-doc"`, not the old `<article class="prose">`,
 *     and `contentOf()` stops at `</main>` so the sidebar and the footer cannot satisfy a
 *     content assertion.
 *
 * Usage:  node docs/site/checks.mjs
 *         node docs/site/checks.mjs --only routing
 *         node docs/site/checks.mjs --only index --only concepts
 *         node docs/site/checks.mjs --only routing,parity --only site
 */

import * as harness from './checks/harness.mjs';
import { run as index } from './checks/index.mjs';
import { run as concepts } from './checks/concepts.mjs';
import { run as directives } from './checks/directives.mjs';
import { run as limitations } from './checks/limitations.mjs';
import { run as routing } from './checks/routing.mjs';
import { run as fragments } from './checks/fragments.mjs';
import { run as gettingStarted } from './checks/getting-started.mjs';
import { run as agentsAndCi } from './checks/agents-and-ci.mjs';
import { run as types } from './checks/types.mjs';
import { run as figures } from './checks/figures.mjs';
import { run as syntaxSwitch } from './checks/syntax-switch.mjs';
import { run as parity } from './checks/parity.mjs';
import { run as site } from './checks/site.mjs';
import { run as coverage } from './checks/coverage.mjs';
import { run as composition } from './checks/composition.mjs';
import { run as effect } from './checks/effect.mjs';
import { run as localFirst } from './checks/local-first.mjs';
import { run as restore } from './checks/restore.mjs';
import { run as performance } from './checks/performance.mjs';
import { run as tutorial } from './checks/tutorial.mjs';

/** Every check module, in the order its section is printed. */
const CHECKS = [
  // The two pages whose assertions are not confined to one section: they print first, as one block.
  ['index', index],
  ['concepts', concepts],
  ['directives', directives],
  ['limitations', limitations],
  ['routing', routing],
  ['fragments', fragments],
  ['getting-started', gettingStarted],
  ['agents-and-ci', agentsAndCi],
  ['types', types],
  ['figures', figures],
  ['syntax-switch', syntaxSwitch],
  ['parity', parity],
  ['site', site],
  ['coverage', coverage],
  ['composition', composition],
  ['effect', effect],
  ['local-first', localFirst],
  ['restore', restore],
  ['performance', performance],
  ['tutorial', tutorial],
];

/** `--only <name>`, `--only <name>,<name>` or `--only=<name>`, repeatable. */
const only = new Set();
const problems = [];
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (argument === '--only' && process.argv[index + 1] !== undefined) {
    index += 1;
    for (const name of process.argv[index].split(',')) if (name !== '') only.add(name);
  } else if (argument.startsWith('--only=')) {
    for (const name of argument.slice('--only='.length).split(',')) if (name !== '') only.add(name);
  } else {
    problems.push(argument);
  }
}

const names = new Set(CHECKS.map(([name]) => name));
const unknown = [...only].filter((name) => !names.has(name));
if (problems.length > 0 || unknown.length > 0) {
  if (problems.length > 0) console.error(`unknown argument: ${problems.join(', ')}`);
  if (unknown.length > 0) console.error(`unknown check: ${unknown.join(', ')}`);
  console.error('usage: node docs/site/checks.mjs [--only <name>[,<name>...]]');
  console.error(`checks: ${[...names].join(', ')}`);
  process.exitCode = 1;
} else {
  for (const [name, check] of CHECKS) {
    if (only.size > 0 && !only.has(name)) continue;
    check(harness);
  }
  const failed = harness.failures();
  console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
  process.exitCode = failed === 0 ? 0 : 1;
}
