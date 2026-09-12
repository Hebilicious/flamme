#!/usr/bin/env node
/**
 * Post-build verification of `docs/site/dist`.
 *
 * `build.mjs` checks each page against its own markdown source while it renders. This script
 * checks the directory that was actually written, which is the thing a reader loads: no leftover
 * renderer artefacts, no remote asset, no broken internal link, no page without the chrome.
 *
 * Usage:  node docs/site/verify.mjs       (run by `pnpm docs:site` after the build)
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, 'dist');
const assetsDir = join(distDir, 'assets');

/** Rejected outright: a page that contains one of these never reaches a reader. */
const POISON = [
  ['an unresolved promise', '[object Promise]'],
  ['an unresolved code slot', 'code-slot'],
  ['an unrendered directive', ':::'],
  ['a raw markdown link', 'href="./index.md"'],
];

/** Remote asset references, which would break the offline guarantee. */
const REMOTE = [
  /<script[^>]+src=["'](?:https?:)?\/\//i,
  /<link[^>]+href=["'](?:https?:)?\/\//i,
  /<img[^>]+src=["'](?:https?:)?\/\//i,
  /@import\s+(?:url\()?["']?(?:https?:)?\/\//i,
  /url\(\s*["']?(?:https?:)?\/\//i,
];

const failures = [];
const html = readdirSync(distDir).filter((name) => name.endsWith('.html'));
const pages = new Set(html);

for (const name of html) {
  const text = readFileSync(join(distDir, name), 'utf8');
  for (const [label, needle] of POISON) {
    if (text.includes(needle)) failures.push(`${name}: contains ${label} (${JSON.stringify(needle)})`);
  }
  for (const pattern of REMOTE) {
    const match = pattern.exec(text);
    if (match !== null) failures.push(`${name}: remote asset ${JSON.stringify(match[0].slice(0, 70))}`);
  }
  for (const required of ['class="sidebar"', 'class="toc"', 'class="pager"', 'class="topbar"']) {
    if (!text.includes(required)) failures.push(`${name}: missing ${required}`);
  }
  if (!/<h1[ >]/.test(text)) failures.push(`${name}: no <h1>`);
  if (!text.includes('class="theme-toggle"')) failures.push(`${name}: no theme toggle`);
  if (!text.includes('class="heading-anchor"') && name !== 'index.html') {
    failures.push(`${name}: no heading anchors`);
  }

  // Internal links must resolve to a file that exists.
  for (const match of text.matchAll(/href="\.\/([^"#?]+)(?:[#?][^"]*)?"/g)) {
    const target = match[1];
    if (!pages.has(target) && !existsSync(join(distDir, target))) {
      failures.push(`${name}: link to a missing file: ${target}`);
    }
  }
}

// Every code block must carry a highlighted body or be a deliberate plain block.
for (const name of html) {
  // A figure's ASCII body is a Shiki-highlighted `<pre>` too, so it is removed before counting
  // code blocks: the count is about `.code-block` wrappers, which are what carry a copy button.
  const text = readFileSync(join(distDir, name), 'utf8').replace(
    /<figure class="diagram"[\s\S]*?<\/figure>/g,
    '',
  );
  const blocks = (text.match(/class="code-block"/g) ?? []).length;
  // `<pre>` only: Shiki also stamps its theme classes onto the inner `<code>`.
  const shiki = (text.match(/<pre class="shiki /g) ?? []).length;
  const plain = (text.match(/<pre class="code-plain"/g) ?? []).length;
  if (blocks !== shiki + plain) {
    failures.push(`${name}: ${blocks} code blocks but ${shiki + plain} rendered bodies`);
  }
  const copies = (text.match(/class="code-copy"/g) ?? []).length;
  if (copies !== blocks) {
    failures.push(`${name}: ${blocks} code blocks but ${copies} copy buttons`);
  }
  if (shiki > 0 && !text.includes('--shiki-dark:')) {
    failures.push(`${name}: highlighted code without a dark theme`);
  }
}

// The assets the pages reference must exist, and the stylesheet must declare both themes.
for (const asset of ['style.css', 'site.js', 'search-index.json']) {
  if (!existsSync(join(assetsDir, asset))) failures.push(`assets/${asset}: missing`);
}
const css = readFileSync(join(assetsDir, 'style.css'), 'utf8');
for (const [label, needle] of [
  ['a dark theme block', "[data-theme='dark']"],
  ['a light token set on :root', '--bg:'],
  ['a Shiki light rule', "--shiki-light"],
  ['a Shiki dark rule', "--shiki-dark"],
]) {
  if (!css.includes(needle)) failures.push(`assets/style.css: no ${label}`);
}
for (const pattern of REMOTE) {
  const match = pattern.exec(css);
  if (match !== null) failures.push(`assets/style.css: remote asset ${JSON.stringify(match[0])}`);
}
const js = readFileSync(join(assetsDir, 'site.js'), 'utf8');
if (/\bimport\s*\(/.test(js)) failures.push('assets/site.js: dynamic import (would need the network)');

const index = JSON.parse(readFileSync(join(assetsDir, 'search-index.json'), 'utf8'));
if (!Array.isArray(index) || index.length < html.length) {
  failures.push(`assets/search-index.json: ${index.length} entries for ${html.length} pages`);
}

if (failures.length > 0) {
  console.error('docs site verification FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log(
    `docs site verified: ${html.length} pages, ${index.length} search entries, all assets local`,
  );
}
