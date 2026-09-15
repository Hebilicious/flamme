/**
 * The Node half of the proof fixture: recompile the fixture project with the real compiler and compare
 * the modules it emits with the ones the browser drove.
 *
 * A committed fixture is only evidence while it is the compiler's output. The check that imports the
 * fixture calls this in CI (where the native backend exists), and a difference fails the claim with the
 * file names, so a compiler change that moves the emitted artifact cannot pass unnoticed. The browser
 * half cannot run it: it loads a native module. That is why this module is imported lazily and only
 * from a check that has already seen `environment === 'ci'`.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { compileFixtureTree, fixtureOutputDir } from '../../../scripts/proof-fixtures.js';

/** What the comparison found. */
export interface FixtureFreshness {
  readonly ok: boolean;
  readonly observed: string;
}

/** Recompiles the fixture project and compares every emitted module with the shipped one. */
export async function fixtureMatchesCompiler(): Promise<FixtureFreshness> {
  const tree = await compileFixtureTree();
  if (tree.diagnostics.length > 0) {
    return { ok: false, observed: `the project reports ${tree.diagnostics.join('; ')}` };
  }
  const differences: string[] = [];
  const names = [...tree.files.keys()];
  // Files only: the pinned directory also holds the `.graphql` fixture's tree, which the extension
  // proof compares against this one and which is not a module this project emits.
  const shippedNames = (await readdir(fixtureOutputDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .toSorted();
  differences.push(
    ...shippedNames
      .filter((entry) => !names.includes(entry))
      .map((entry) => `${entry} is not a document any more`),
  );
  const shipped = await Promise.all(
    names.map(async (name) => {
      try {
        return [name, await readFile(join(fixtureOutputDir, name), 'utf8')] as const;
      } catch {
        return [name, null] as const;
      }
    }),
  );
  for (const [name, text] of shipped) {
    if (text === null) {
      differences.push(`${name} is missing`);
    } else if (text !== tree.files.get(name)) {
      differences.push(`${name} differs`);
    }
  }
  return {
    ok: differences.length === 0,
    observed:
      differences.length === 0
        ? `${String(names.length)} artifact(s) match the compiler's current output`
        : differences.join(', '),
  };
}
