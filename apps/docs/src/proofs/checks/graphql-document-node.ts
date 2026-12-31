/**
 * The Node half of the `.graphql` extension proof: recompile both fixture projects and compare them.
 *
 * The claim is about the compiler, and a compiler needs a process. In CI this recompiles
 * `fixtures/extensions-project` (the `.graphql` copy of the proof project) and compares the modules it
 * emits with the ones the browser drove, then compiles the `.gql` project and compares the two trees
 * with the provenance comment removed. The comment is the only line that may differ, because it names
 * the source file; nothing else about a document may depend on its extension.
 *
 * The module is imported lazily and only from a check that has already seen `environment === 'ci'`, so
 * the browser bundle never contains a `node:fs` import.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  compileExtensionsTree,
  compileFixtureTree,
  extensionsOutputDir,
  type FixtureTree,
} from '../../../scripts/proof-fixtures.js';

/** What the comparison found. */
export interface ExtensionFreshness {
  readonly ok: boolean;
  readonly observed: string;
}

/** Every emitted module of one tree, keyed by relative path (`artifacts/...`, `runtime/...`). */
async function shippedTree(directory: string): Promise<ReadonlyMap<string, string>> {
  const dirs = ['artifacts', 'runtime'] as const;
  const groups = await Promise.all(
    dirs.map(async (sub) => {
      const entries = (
        await readdir(join(directory, sub), { withFileTypes: true }).catch(() => [])
      ).filter((entry) => entry.isFile());
      return Promise.all(
        entries.map(
          async (entry) =>
            [
              `${sub}/${entry.name}`,
              await readFile(join(directory, sub, entry.name), 'utf8'),
            ] as const,
        ),
      );
    }),
  );
  return new Map(groups.flat());
}

/** One tree's text without its `// source:` provenance line. */
const withoutSource = (text: string): string => text.replace(/^\/\/ source:.*$/mu, '');

/** The differences between two trees, in the words the observation reports. */
function difference(
  left: ReadonlyMap<string, string>,
  right: ReadonlyMap<string, string>,
): string[] {
  const found: string[] = [];
  for (const name of left.keys()) {
    if (!right.has(name)) {
      found.push(`${name} is missing`);
    } else if (left.get(name) !== right.get(name)) {
      found.push(`${name} differs`);
    }
  }
  for (const name of right.keys()) {
    if (!left.has(name)) {
      found.push(`${name} is extra`);
    }
  }
  return found;
}

/** Recompiles both fixture projects and compares the emitted `.graphql` modules with the shipped ones. */
export async function extensionMatchesCompiler(): Promise<ExtensionFreshness> {
  const fresh = await compileExtensionsTree();
  if (fresh.diagnostics.length > 0) {
    return { ok: false, observed: `the .graphql project reports ${fresh.diagnostics.join('; ')}` };
  }
  const shipped = await shippedTree(extensionsOutputDir);
  const stale = difference(shipped, fresh.files);
  if (stale.length > 0) {
    return {
      ok: false,
      observed: `the compiled .graphql fixture is stale: ${stale.join(', ')}`,
    };
  }
  const revision = await fixtureDifferences();
  if (revision.length > 0) {
    return {
      ok: false,
      observed: `the two extensions do not compile alike: ${revision.join(', ')}`,
    };
  }
  return {
    ok: true,
    observed:
      `${String(fresh.files.size)} artifact(s) match the compiler and are identical to the \`.gql\` ` +
      'tree but for the provenance comment',
  };
}

/** The differences between the `.gql` and `.graphql` trees, ignoring the `// source:` line. */
async function fixtureDifferences(): Promise<readonly string[]> {
  const gql: FixtureTree = await compileFixtureTree();
  if (gql.diagnostics.length > 0) {
    return [`the .gql project reports ${gql.diagnostics.join('; ')}`];
  }
  const graphql = await compileExtensionsTree();
  if (graphql.diagnostics.length > 0) {
    return [`the .graphql project reports ${graphql.diagnostics.join('; ')}`];
  }
  const left = new Map([...gql.files].map(([name, text]) => [name, withoutSource(text)]));
  const right = new Map([...graphql.files].map(([name, text]) => [name, withoutSource(text)]));
  return difference(left, right);
}
