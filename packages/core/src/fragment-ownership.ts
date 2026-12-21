/**
 * Enforces 1:1 fragment-to-component ownership (`FLM1075`, `FLM1076`).
 *
 * A fragment belongs to one Vue component — never a shared "fragments/" folder and never a unit of
 * text reuse. Both layouts are accepted:
 *
 * 1. **Component subfolder (recommended default):** a directory with a single `.vue` file
 *    (`components/Sprite/Sprite.vue` + `SpriteInfo.gql`, or `components/Card/index.vue` + `Card.gql`)
 *    owns every fragment `.gql` file in that directory.
 * 2. **Flat sibling pair:** in a directory with multiple `.vue` files, a fragment `.gql` file is
 *    owned by the `.vue` file sharing its filename stem (`DexRow.gql` → `DexRow.vue`).
 */

import { readdirSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

import { createDiagnostic, formatDiagnostic } from './diagnostics.js';
import { toPosix } from './offsets.js';

/** Controls fragment-to-component ownership checks (`FLM1075` / `FLM1076`). */
export type FragmentOwnershipMode = 'auto' | 'component' | 'off';

/**
 * Resolves the owning `.vue` file path for `fragmentFile` given the sibling `.vue` files in the
 * same directory, or `undefined` when no single owning component can be identified.
 */
export function resolveFragmentOwner(
  fragmentFile: string,
  siblingVueFiles: readonly string[],
): string | undefined {
  if (siblingVueFiles.length === 1) {
    return siblingVueFiles[0];
  }
  if (siblingVueFiles.length > 1) {
    const stem = basename(fragmentFile, extname(fragmentFile));
    const expected = `${stem}.vue`;
    return siblingVueFiles.find((candidate) => basename(candidate) === expected);
  }
  return undefined;
}

/** Sorted `.vue` filenames in `dir`, or `undefined` when `dir` cannot be read. */
function listSiblingVueFiles(dir: string): string[] | undefined {
  try {
    return readdirSync(dir)
      .filter((entry) => entry.endsWith('.vue'))
      .toSorted();
  } catch {
    return undefined;
  }
}

/** Reads sibling `.vue` files from disk next to `fragmentFile` and resolves its owning component. */
export function resolveFragmentOwnerFromDisk(fragmentFile: string): string | undefined {
  const dir = dirname(fragmentFile);
  const entries = listSiblingVueFiles(dir);
  if (entries === undefined) {
    return undefined;
  }
  const owner = resolveFragmentOwner(
    fragmentFile,
    entries.map((entry) => join(dir, entry)),
  );
  return owner === undefined ? undefined : resolve(owner);
}

/** `true` when `filePath` is a test file (exempt from cross-component fragment import blocks). */
function isTestFile(projectDir: string, filePath: string): boolean {
  const rel = toPosix(relative(projectDir, filePath));
  return (
    rel.startsWith('test/') ||
    rel.includes('/test/') ||
    rel.includes('/__tests__/') ||
    /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/u.test(rel)
  );
}

/**
 * Returns the formatted `FLM1076` error message when `importer` imports a fragment `.gql` file
 * owned by a different Vue component, or `undefined` when the import is permitted.
 */
export function fragmentImportViolation(options: {
  readonly projectDir: string;
  readonly fragmentName: string;
  readonly fragmentFile: string;
  readonly importer: string;
  readonly mode: FragmentOwnershipMode;
}): string | undefined {
  if (options.mode === 'off') {
    return undefined;
  }
  const cleanImporter = resolve(options.importer.split('?', 1)[0] ?? options.importer);
  if (isTestFile(options.projectDir, cleanImporter)) {
    return undefined;
  }
  const dir = dirname(options.fragmentFile);
  const siblingVues = listSiblingVueFiles(dir);
  if (siblingVues === undefined) {
    return undefined;
  }
  const owner = resolveFragmentOwner(
    options.fragmentFile,
    siblingVues.map((entry) => join(dir, entry)),
  );
  if (owner === undefined) {
    return undefined;
  }
  const resolvedOwner = resolve(owner);
  if (cleanImporter === resolvedOwner) {
    return undefined;
  }
  if (siblingVues.length === 1 && dirname(cleanImporter) === resolve(dir)) {
    return undefined;
  }
  const ownerRel = toPosix(relative(options.projectDir, resolvedOwner));
  const importerRel = toPosix(relative(options.projectDir, cleanImporter));
  const diagnostic = createDiagnostic({
    code: 'FLM1076',
    severity: 'error',
    message:
      `Fragment "${options.fragmentName}" is owned by "${ownerRel}" and cannot be imported ` +
      `from "${importerRel}". Reuse "${ownerRel}" or declare a separate fragment for ` +
      `"${importerRel}"; fragments are not a unit of text reuse.`,
    location: { file: importerRel, line: 1, column: 1, length: 1 },
  });
  return formatDiagnostic(diagnostic);
}
