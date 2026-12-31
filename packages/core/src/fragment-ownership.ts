/**
 * Enforces 1:1 fragment-to-component or composable ownership (`FLM1075`, `FLM1076`).
 *
 * A fragment belongs to one Vue component or TypeScript composable — never a shared "fragments/"
 * folder and never a unit of text reuse. Accepted layouts:
 *
 * 1. **Component subfolder (recommended default):** a directory with a single `.vue` file
 *    (`components/Sprite/Sprite.vue` + `SpriteInfo.gql`, or `components/Card/index.vue` + `Card.gql`)
 *    owns every fragment `.gql` file in that directory.
 * 2. **Flat sibling pair or prefix:** in a directory with multiple `.vue` files or `.ts`/`.tsx`
 *    composables, a fragment `.gql` file is owned by the sibling matching its filename stem
 *    (`DexRow.gql` → `DexRow.vue`, `useRelevantRun.gql` → `useRelevantRun.ts`) or prefix
 *    (`GlobalProjectCard_Details.gql` → `GlobalProjectCard.vue`,
 *    `useRelevantRun_Summary.gql` → `useRelevantRun.ts`).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

import { createDiagnostic, formatDiagnostic } from './diagnostics.js';
import { toPosix } from './offsets.js';

/** Controls fragment-to-component ownership checks (`FLM1075` / `FLM1076`). */
export type FragmentOwnershipMode = 'auto' | 'component' | 'off';

function isComposableOwnerFilename(name: string): boolean {
  if (!name.endsWith('.ts') && !name.endsWith('.tsx')) {
    return false;
  }
  if (name.endsWith('.d.ts') || /\.d\.[^.]+\.ts$/u.test(name)) {
    return false;
  }
  return !/\.(?:test|spec|test-d)\.tsx?$/u.test(name);
}

function ownerStemOf(filePath: string): string {
  const name = basename(filePath);
  if (name.endsWith('.vue')) {
    return name.slice(0, -4);
  }
  if (name.endsWith('.tsx')) {
    return name.slice(0, -4);
  }
  if (name.endsWith('.ts')) {
    return name.slice(0, -3);
  }
  return basename(filePath, extname(filePath));
}

function findMatchingOwner(
  fragmentStem: string,
  candidates: readonly string[],
  caseInsensitive: boolean,
): string | undefined {
  const fragmentLower = caseInsensitive ? fragmentStem.toLowerCase() : fragmentStem;
  let best: string | undefined;
  let bestLen = 0;
  for (const candidate of candidates) {
    const ownerStem = ownerStemOf(candidate);
    if (ownerStem.length === 0) {
      continue;
    }
    const ownerKey = caseInsensitive ? ownerStem.toLowerCase() : ownerStem;
    const matched = fragmentLower === ownerKey || fragmentLower.startsWith(`${ownerKey}_`);
    if (matched && ownerStem.length > bestLen) {
      best = candidate;
      bestLen = ownerStem.length;
    }
  }
  return best;
}

/**
 * Resolves the owning `.vue` component or `.ts`/`.tsx` composable file path for `fragmentFile`
 * given the sibling files in the same directory, or `undefined` when no single owner can be
 * identified.
 */
export function resolveFragmentOwner(
  fragmentFile: string,
  siblingFiles: readonly string[],
): string | undefined {
  const vueFiles = siblingFiles.filter((candidate) => candidate.endsWith('.vue'));
  const tsFiles = siblingFiles.filter((candidate) =>
    isComposableOwnerFilename(basename(candidate)),
  );
  const stem = basename(fragmentFile, extname(fragmentFile));

  const exactVue = findMatchingOwner(stem, vueFiles, false);
  if (exactVue !== undefined) {
    return exactVue;
  }
  const exactTs = findMatchingOwner(stem, tsFiles, false);
  if (exactTs !== undefined) {
    return exactTs;
  }
  const foldedVue = findMatchingOwner(stem, vueFiles, true);
  if (foldedVue !== undefined) {
    return foldedVue;
  }
  const foldedTs = findMatchingOwner(stem, tsFiles, true);
  if (foldedTs !== undefined) {
    return foldedTs;
  }
  if (vueFiles.length === 1) {
    return vueFiles[0];
  }
  return undefined;
}

/** Sorted `.vue` and composable `.ts`/`.tsx` filenames in `dir`, or `undefined` when unreadable. */
function listSiblingOwnerFiles(dir: string): string[] | undefined {
  try {
    return readdirSync(dir)
      .filter((entry) => entry.endsWith('.vue') || isComposableOwnerFilename(entry))
      .toSorted();
  } catch {
    return undefined;
  }
}

/** Reads sibling owner files from disk next to `fragmentFile` and resolves its owning module. */
export function resolveFragmentOwnerFromDisk(fragmentFile: string): string | undefined {
  const dir = dirname(fragmentFile);
  const entries = listSiblingOwnerFiles(dir);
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
 * `true` when `source` contains a top-level GraphQL operation (`query`, `mutation`,
 * `subscription`, or shorthand `{ ... }`), independent of `graphql-js` version or
 * parameterized-fragment syntax.
 */
function sourceDefinesOperation(source: string): boolean {
  let index = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let inFragmentHeader = false;
  const len = source.length;
  while (index < len) {
    const ch = source[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',') {
      index += 1;
      continue;
    }
    if (ch === '#') {
      while (index < len && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (ch === '"') {
      if (source.startsWith('"""', index)) {
        index += 3;
        while (index < len && !source.startsWith('"""', index)) {
          index += source[index] === '\\' ? 2 : 1;
        }
        index += 3;
      } else {
        index += 1;
        while (index < len && source[index] !== '"' && source[index] !== '\n') {
          index += source[index] === '\\' ? 2 : 1;
        }
        index += 1;
      }
      continue;
    }
    if (ch === '{') {
      if (braceDepth === 0 && parenDepth === 0) {
        if (!inFragmentHeader) {
          return true;
        }
        inFragmentHeader = false;
      }
      braceDepth += 1;
      index += 1;
      continue;
    }
    if (ch === '}') {
      if (braceDepth > 0) {
        braceDepth -= 1;
      }
      index += 1;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      index += 1;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) {
        parenDepth -= 1;
      }
      index += 1;
      continue;
    }
    if (ch !== undefined && /[A-Za-z_]/u.test(ch)) {
      const start = index;
      while (index < len && /[A-Za-z0-9_]/u.test(source[index] ?? '')) {
        index += 1;
      }
      if (braceDepth === 0 && parenDepth === 0 && !inFragmentHeader) {
        const word = source.slice(start, index);
        if (word === 'query' || word === 'mutation' || word === 'subscription') {
          return true;
        }
        if (word === 'fragment') {
          inFragmentHeader = true;
        }
      }
      continue;
    }
    index += 1;
  }
  return false;
}

/** `true` when `filePath` is a `.gql`/`.graphql` file that declares an operation alongside helper fragments. */
function fileDefinesOperation(filePath: string): boolean {
  try {
    return sourceDefinesOperation(readFileSync(filePath, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Returns the formatted `FLM1076` error message when `importer` imports a fragment `.gql` file
 * owned by a different Vue component or composable, or `undefined` when the import is permitted.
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
  const siblingOwners = listSiblingOwnerFiles(dir);
  if (siblingOwners === undefined) {
    return undefined;
  }
  const owner = resolveFragmentOwner(
    options.fragmentFile,
    siblingOwners.map((entry) => join(dir, entry)),
  );
  if (owner === undefined) {
    return undefined;
  }
  const resolvedOwner = resolve(owner);
  if (cleanImporter === resolvedOwner) {
    return undefined;
  }
  if (fileDefinesOperation(options.fragmentFile)) {
    return undefined;
  }
  const siblingVueCount = siblingOwners.filter((entry) => entry.endsWith('.vue')).length;
  if (
    siblingVueCount === 1 &&
    resolvedOwner.endsWith('.vue') &&
    dirname(cleanImporter) === resolve(dir)
  ) {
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
