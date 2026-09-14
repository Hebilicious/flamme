/**
 * Markdown coverage: every `.md` under `docs/` is either a page or explicitly excluded.
 *
 * `docs/.vitepress/config.ts` hands `SRC_EXCLUDE` to VitePress's `srcExclude`. A stray markdown file
 * that is in neither `PAGES` nor that set is either built as an orphan page with no sidebar entry or
 * dropped from the site silently, and both outcomes are the kind of drift the checks exist to catch.
 * `docs/site/` is the tooling around the site, not its content, so it is not walked.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { SRC_EXCLUDE } from '../../.vitepress/site.mjs';

/** Every `.md` under `docs/`, as posix paths relative to `docs/`, with `docs/site/` left out. */
function markdownFiles(docsDir) {
  const found = [];
  const walk = (dir, top) => {
    for (const entry of readdirSync(dir)) {
      if (top && entry === 'site') continue;
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        walk(path, false);
      } else if (entry.endsWith('.md')) {
        found.push(relative(docsDir, path).split(sep).join('/'));
      }
    }
  };
  walk(docsDir, true);
  return found;
}

export function run({ docsDir, PAGES, ok, section }) {
  section('markdown coverage (docs/ against PAGES and SRC_EXCLUDE)');
  const found = markdownFiles(docsDir);
  const listed = new Set([...PAGES.map((page) => page.file), ...SRC_EXCLUDE]);
  const unlisted = found.filter((file) => !listed.has(file)).toSorted();
  ok(
    `every markdown file under docs/ is a page or in SRC_EXCLUDE (${found.length} files)`,
    unlisted.length === 0,
    unlisted.length === 0 ? '' : `not in PAGES or SRC_EXCLUDE: ${unlisted.join(', ')}`,
  );
  const missing = [...listed]
    .filter((file) => !existsSync(join(docsDir, file)))
    .toSorted();
  ok(
    'every PAGES and SRC_EXCLUDE entry exists on disk',
    missing.length === 0,
    missing.length === 0 ? '' : `listed but not found: ${missing.join(', ')}`,
  );
}
