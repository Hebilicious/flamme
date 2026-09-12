/**
 * The persisted-query manifest (`research/answers-report.md` Q4, slice 1).
 *
 * The manifest is a flat, committed map from operation name to the sha256 id a
 * server registers the operation under, plus the exact body that id was taken
 * over. It is written next to the generated tree as `persisted.json` and
 * registered in `manifest.json`, but only when a driver explicitly asks for it
 * (`GenerateOptions.persisted`), so a plain generate stays byte-identical.
 *
 * The id rule is Flamme's existing `hash = sha256(raw)`:
 *
 * - `raw` is *printed from the AST*, so whitespace, indentation, line breaks and
 *   comments never reach it, and the fragment definitions it carries are always
 *   in name order. A formatting-only edit cannot change the id. (Reordering the
 *   selections of a document *does* change the printed text and the id, exactly
 *   as Apollo's rule does; only top-level definitions are order-insensitive.)
 * - the printed document is the body a client sends on an APQ miss, so a server
 *   that registers an operation by hashing the bytes it receives computes exactly
 *   the advertised id. Apollo's manifest rule (sha256 over the printed document
 *   with top-level definitions sorted, operations before fragments, then by name)
 *   would introduce a second id that disagrees with the retry body's hash.
 * - a semantic edit (a field, argument, directive or variable) changes the
 *   printed text and therefore the id.
 *
 * The file keeps Apollo's manifest member names (`format`, `version`,
 * `operations[].{id,name,type,body}`) so Apollo-shaped manifest loaders can read
 * it, with `idRule` stating which bytes were hashed.
 */
import type { ArtifactKind } from './contract.js';
import type { Diagnostic } from './diagnostics.js';
import type { IrDocument } from './ir.js';
import { compareNames } from './naming.js';

/** File name of the manifest inside `runtimeDir`. */
export const PERSISTED_MANIFEST_FILE = 'persisted.json';

/** How an id is derived; the only rule this compiler emits. */
export const PERSISTED_ID_RULE = 'sha256(raw)';

/** One persisted operation: the id plus the exact bytes it was taken over. */
export interface PersistedOperation {
  /** `sha256(document.raw)`, lowercase hex; identical to the artifact's `hash`. */
  readonly id: string;
  /** Operation name; the runtime looks the document up by artifact, the server by id. */
  readonly name: string;
  /** `query`, `mutation` or `subscription`; fragments are never operations. */
  readonly type: Exclude<ArtifactKind, 'fragment'>;
  /** The printed document (operation plus its transitive fragments), verbatim. */
  readonly body: string;
}

/** The committed manifest, in Apollo's member layout. */
export interface PersistedManifest {
  readonly format: 'flamme-persisted-query-manifest';
  readonly version: 1;
  /** Which bytes `id` hashes, so a reader never has to guess. */
  readonly idRule: typeof PERSISTED_ID_RULE;
  /** Compiler version that produced the manifest. */
  readonly compiler: string;
  readonly operations: readonly PersistedOperation[];
}

/** The id of one compiled document: its `hash`, never re-derived here. */
export function persistedIdOf(document: IrDocument): string {
  return document.hash;
}

/** The manifest of every operation in a compiled project, sorted by name. */
export function buildPersistedManifest(
  documents: readonly IrDocument[],
  compiler: string,
): PersistedManifest {
  const operations = documents
    .filter((document): document is IrDocument & { kind: PersistedOperation['type'] } =>
      document.kind !== 'fragment',
    )
    .toSorted((a, b) => compareNames(a.name, b.name))
    .map((document) => ({
      id: persistedIdOf(document),
      name: document.name,
      type: document.kind,
      body: document.raw,
    }));
  return {
    format: 'flamme-persisted-query-manifest',
    version: 1,
    idRule: PERSISTED_ID_RULE,
    compiler,
    operations,
  };
}

/** The manifest as the file's exact bytes: two-space JSON plus a trailing newline. */
export function emitPersistedManifest(documents: readonly IrDocument[], compiler: string): string {
  return `${JSON.stringify(buildPersistedManifest(documents, compiler), null, 2)}\n`;
}

/** The name → id view `manifest.json` registers. */
export function persistedIdMap(documents: readonly IrDocument[]): Readonly<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const document of [...documents].toSorted((a, b) => compareNames(a.name, b.name))) {
    if (document.kind !== 'fragment') {
      map[document.name] = persistedIdOf(document);
    }
  }
  return map;
}

/**
 * Operation names whose committed id differs from the compiled one, including
 * operations that were committed but no longer compile. A committed manifest
 * that is not readable JSON drifts for every compiled operation.
 */
export function persistedIdDrift(
  documents: readonly IrDocument[],
  committed: string | undefined,
): readonly string[] {
  const expected = persistedIdMap(documents);
  if (committed === undefined) {
    return Object.keys(expected).toSorted(compareNames);
  }
  const parsed = parseManifest(committed);
  if (parsed === null) {
    return Object.keys(expected).toSorted(compareNames);
  }
  const names = new Set<string>();
  for (const [name, id] of Object.entries(expected)) {
    if (parsed[name] !== id) {
      names.add(name);
    }
  }
  for (const name of Object.keys(parsed)) {
    if (expected[name] === undefined) {
      names.add(name);
    }
  }
  return [...names].toSorted(compareNames);
}

/** The operation map of a committed manifest, or `null` when it is not readable. */
function parseManifest(committed: string): Readonly<Record<string, string>> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(committed);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const operations = (parsed as { readonly operations?: unknown }).operations;
  if (!Array.isArray(operations)) {
    return null;
  }
  const map: Record<string, string> = {};
  for (const entry of operations) {
    const name = fieldOf(entry, 'name');
    const id = fieldOf(entry, 'id');
    if (typeof name === 'string' && typeof id === 'string') {
      map[name] = id;
    }
  }
  return map;
}

/** One member of a parsed JSON entry, or `undefined` when it is not an object. */
function fieldOf(entry: unknown, key: string): unknown {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return (entry as Record<string, unknown>)[key];
}

/**
 * The CI check: the diagnostic for a committed manifest that is missing or does
 * not match the compiled documents, or `undefined` when it is current. `path` is
 * the manifest's project-relative posix path, used as the diagnostic location.
 */
export function persistedManifestDiagnostic(
  documents: readonly IrDocument[],
  path: string,
  committed: string | undefined,
): Diagnostic | undefined {
  const location = { file: path, line: 1, column: 1, length: 1 };
  if (committed === undefined) {
    return {
      code: 'FLM1025',
      severity: 'error',
      message: `The persisted-query manifest "${path}" is missing.`,
      location,
      hint: 'run `flamme generate --persisted` and commit the result',
    };
  }
  // Member order and formatting are irrelevant: the ids are what CI enforces, so
  // a hand-reformatted but equivalent manifest is accepted.
  const drift = persistedIdDrift(documents, committed);
  if (drift.length === 0) {
    return undefined;
  }
  return {
    code: 'FLM1025',
    severity: 'error',
    message: `The persisted-query manifest "${path}" is stale: operation(s) ${drift
      .map((name) => `"${name}"`)
      .join(', ')} changed id.`,
    location,
    hint: 'run `flamme generate --persisted` and commit the result',
  };
}
