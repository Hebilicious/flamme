/**
 * Client ownership (`spec/spec.md` §4.10): which client a document belongs to.
 *
 * The binding is a build input that already exists - the file tree - so this module adds no syntax:
 * a document is owned by the client whose `include` globs match its path and whose `exclude` globs
 * do not. A file that matches two clients, or none, is a diagnostic rather than a silent
 * precedence rule, because the wrong resolution is a document validated against the wrong schema.
 *
 * The check runs on **document surfaces**, not on every source file: a component outside every
 * client's globs that contains no `graphql()` is ordinary code, and reporting it would make the
 * convention unusable. A component that does contain one is a surface, and the run fails.
 */

import { createDiagnostic, type Diagnostic } from './diagnostics.js';
import {
  clientRuntimeDirName,
  clientsOf,
  defaultInclude,
  documentExtensionsOf,
  hasDocumentExtension,
  runtimeDirRelative,
  type ResolvedConfig,
} from './config.js';
import { matchesAny, walkFiles } from './glob.js';
import { pageModuleRole } from './page-module.js';
import { toPosix } from './offsets.js';

/** The diagnostic code a document that no client claims reports. */
export const NO_CLIENT_CODE = 'FLM2006' as const;

/** The diagnostic code a document that two or more clients claim reports. */
export const MANY_CLIENTS_CODE = 'FLM2007' as const;

/** One file that may carry a document, and whether the extraction found one in it. */
export interface DocumentCandidate {
  /** Posix path relative to `projectDir`. */
  readonly relativePath: string;
  /**
   * `true` when the file carries a document (a `.gql`/`.graphql` file, or a scanned `.vue`/`.ts`
   * whose `graphql()` tag, SFC script or page module holds one).
   */
  readonly document: boolean;
}

/**
 * The clients whose globs claim `relativePath`, in declaration order.
 *
 * A path is claimed when any `include` glob matches it and no `exclude` glob does. The rules are the
 * glob matcher the discovery walk uses, so a file the walk finds is exactly a file this function can
 * attribute; the two cannot drift.
 */
export function claimingClients(config: ResolvedConfig, relativePath: string): readonly string[] {
  const path = toPosix(relativePath);
  return clientsOf(config)
    .filter((client) => matchesAny(client.include, path) && !matchesAny(client.exclude, path))
    .map((client) => client.name);
}

/**
 * The ownership diagnostics of every candidate: a surface no client claims (`FLM2006`) and a surface
 * several clients claim (`FLM2007`). A file whose `document` flag is `false` is ordinary source and
 * is never reported.
 */
export function clientOwnershipDiagnostics(
  config: ResolvedConfig,
  candidates: readonly DocumentCandidate[],
): readonly Diagnostic[] {
  if (config.clients === undefined) {
    return [];
  }
  const diagnostics: Diagnostic[] = [];
  const reported = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate.document || reported.has(candidate.relativePath)) {
      continue;
    }
    reported.add(candidate.relativePath);
    const owners = claimingClients(config, candidate.relativePath);
    if (owners.length === 1) {
      continue;
    }
    const location = { file: candidate.relativePath, line: 1, column: 1, length: 1 };
    if (owners.length === 0) {
      diagnostics.push(
        createDiagnostic({
          code: NO_CLIENT_CODE,
          severity: 'error',
          message:
            `No client claims "${candidate.relativePath}": its document would be validated against ` +
            'no schema at all. Add the file to one client\'s "include" globs, for example ' +
            "`include: ['src/shop/**', 'src/pages/dashboard/shop.gql']`.",
          hint: 'every document belongs to exactly one client',
          location,
        }),
      );
      continue;
    }
    diagnostics.push(
      createDiagnostic({
        code: MANY_CLIENTS_CODE,
        severity: 'error',
        message:
          `Clients ${owners.map((name) => `"${name}"`).join(' and ')} both claim ` +
          `"${candidate.relativePath}": a document is validated against exactly one schema, so the ` +
          'clients\' "include" globs have to be disjoint.',
        hint: 'narrow one client\'s "include", or move the file out of both client trees',
        location,
      }),
    );
  }
  return diagnostics;
}

/**
 * The files a run has to attribute.
 *
 * The walk covers the project's own source shape (`src/**\/*.{vue,ts,tsx,<document extensions>}`,
 * whatever `routing.documentExtensions` makes it), so a component outside every client's globs is
 * still seen. What each candidate *is* is decided without parsing: a file whose extension the
 * project treats as a document is one, a page module's `Page` export is one by convention, and every
 * other file is one exactly when the caller's extraction (`documents`) found a document in it.
 */
export async function documentCandidatesOf(
  config: ResolvedConfig,
  documents: readonly string[] = [],
): Promise<readonly DocumentCandidate[]> {
  const extensions = documentExtensionsOf(config.routing);
  const include = defaultInclude(extensions);
  const exclude = [
    ...new Set([
      ...config.exclude,
      `${runtimeDirRelative(config)}/**`,
      ...clientsOf(config).map((client) => `${clientRuntimeDirName(config, client.name)}/**`),
    ]),
  ];
  const discovered = await walkFiles(config.projectDir, include, exclude, [], 'flamme.config.ts');
  const candidates = new Map<string, DocumentCandidate>();
  const found = new Set(documents.map((path) => toPosix(path)));
  for (const file of discovered) {
    const relativePath = toPosix(file.relative);
    candidates.set(relativePath, {
      relativePath,
      document:
        hasDocumentExtension(relativePath, extensions) ||
        pageModuleRole(relativePath) !== undefined ||
        found.has(relativePath),
    });
  }
  // A document the extraction found in a file the default include does not match (a `.gql` a
  // client's own globs reach but the project shape does not) still has to be attributed.
  for (const path of found) {
    if (!candidates.has(path)) {
      candidates.set(path, { relativePath: path, document: true });
    }
  }
  return [...candidates.values()].toSorted((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );
}
