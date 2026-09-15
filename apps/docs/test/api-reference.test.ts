/**
 * The API reference, checked against the packages it documents.
 *
 * The page is generated (`scripts/api-rows.mjs`), so a generator that dropped a row and a page that
 * was never regenerated are the same defect: a reader is shown a declaration the packages no longer
 * have, or no row at all for one they do. Two halves, as in the rest of this directory. The first
 * runs the generator's own check, which is the comparison the `api-reference` task runs in CI, so a
 * stale page fails here with the first differing line. The second reads the committed page as a
 * reader does: a section with rows for every entry point, and one row per documented symbol.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkPage, pagePath } from '../scripts/api-rows.mjs';
import { labeled } from './labeled.js';

/** The page as committed, which is what the shape assertions below read. */
const page = readFileSync(pagePath, 'utf8');

/** Every entry point the page has a section for: the eight package roots and the five subpaths. */
const ENTRIES = [
  '@flamme/core',
  '@flamme/runtime',
  '@flamme/vue',
  '@flamme/vite',
  '@flamme/cli',
  '@flamme/router',
  '@flamme/effect',
  '@flamme/local',
  '@flamme/core/sfc',
  '@flamme/router/auto',
  '@flamme/router/codegen',
  '@flamme/effect/vue',
  '@flamme/local/vue',
];

/** One row of the page, with the section it appears under. */
interface ApiRow {
  readonly section: string;
  readonly name: string;
  readonly kind: string;
  readonly file: string;
}

/**
 * Every table row of the page, in document order.
 *
 * A row's first cell is a backticked name and its second is the kind; the table's own header names
 * `Export` without backticks, so it cannot be mistaken for a row. The cells are padded, so the
 * separator between them is `\s+` rather than one space, and the section a row belongs to is the
 * last `##` heading above it. The file is the last cell, which is read from the end of the line
 * because a signature escapes the pipes it contains.
 */
function rowsOf(markdown: string): readonly ApiRow[] {
  const rows: ApiRow[] = [];
  let section = '';
  for (const line of markdown.split('\n')) {
    const heading = /^## `([^`]+)`\s*$/.exec(line);
    if (heading !== null) {
      section = heading[1] ?? '';
      continue;
    }
    const row = /^\| `([^`]+)`\s+\| ([a-z]+)\s+\|/.exec(line);
    if (row !== null) {
      const file = /\|\s*([^|]+?)\s*\|\s*$/.exec(line)?.[1] ?? '';
      rows.push({ section, name: row[1] ?? '', kind: row[2] ?? '', file });
    }
  }
  return rows;
}

/** Every row of the page, computed once: the rules below read the same list. */
const rows = rowsOf(page);

describe('the API reference', () => {
  it('is the page the packages generate', async () => {
    // The failure message is the generator's own report (the first line that differs, in both
    // directions), which is the difference between "stale" and a line to fix.
    const result = await checkPage();
    labeled('api-reference.md', () => {
      expect(result.difference).toBeNull();
      // A name that resolves to no declaration is a row the page would otherwise have lost.
      expect(result.unresolved).toEqual([]);
    });
  });

  it('has a section with rows for every package root and every subpath entry', () => {
    // A section with no row is an entry point the page documents by name only, and a reader who
    // imports it has nowhere to look. The subpaths are held to the same rule as the package roots.
    for (const entry of ENTRIES) {
      labeled(entry, () => {
        expect(rows.filter((row) => row.section === entry).length).toBeGreaterThan(0);
      });
    }
  });

  it('documents every symbol exactly once', () => {
    // A name re-exported by a second entry point is documented by the entry that declares it, and
    // the second section points at that row instead of repeating it, so a name seen twice means the
    // ownership rule broke and two sections now disagree about the same symbol.
    const names = rows.map((row) => row.name);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    expect([...new Set(repeated)].toSorted()).toEqual([]);
  });

  it('reads back every row the generator wrote', async () => {
    // The parser above is the subject: a cell that stopped matching it (a changed separator, a
    // second table shape) would make the assertions below pass over a fraction of the page.
    const result = await checkPage();
    expect(rows.length).toBe(result.rows);
  });

  it('resolves every row to a declaration or a named dependency', () => {
    // `unresolved` is the generator's own spelling for a name it could not follow to a declaration.
    // Such a row has no kind and no file, so it must not exist on a page the check accepts.
    const unresolved = rows.filter((row) => row.kind === 'unresolved').map((row) => row.name);
    expect(unresolved).toEqual([]);
  });

  it('documents the public methods of a class beside its class row', () => {
    // A class row alone cannot show `fetchFragmentPage`: the method rows name it, so a reader
    // looking for the paginated fragment read finds it in the runtime section by name.
    const method = rows.filter((row) => row.name === 'Client.fetchFragmentPage');
    expect(method).toHaveLength(1);
    labeled('Client.fetchFragmentPage', () => {
      expect(method[0]?.kind).toBe('method');
      expect(method[0]?.file).toBe('src/client.ts');
    });
  });

  it('reads the page the generator owns', () => {
    // `checkPage` compares the packages against one path. This asserts the suite read the same file.
    expect(pagePath.endsWith(resolve('content/api-reference.md'))).toBe(true);
    expect(page).toContain('title: "API reference"');
  });
});
