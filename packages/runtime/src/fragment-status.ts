/**
 * Per-client fragment request and error tracking (FLM-130 / FLM-162).
 *
 * Tracks which `(recordId, fragmentName, boundVariables)` targets are covered by an in-flight
 * query request (`pending`) and remembers the latest settled outcome (`errors`) keyed by monotonic
 * request id so a child mounting after a failed request still reads `errors`, newer requests
 * supersede older ones, aborted requests never clobber settled errors, and excluded spreads are
 * neither pending nor errored.
 */
import type {
  Artifact,
  FieldSpec,
  FragmentAliasSpec,
  FragmentReference,
  FragmentSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { Cache } from './cache.js';
import type { GraphQLResponseError } from './client.js';
import { isDeferActive, isIncluded, whenSatisfied } from './directives.js';
import { evaluateKey, isRecord } from './cache/keys.js';
import { evaluateArguments } from './cache/read.js';
import { ROOT_RECORD } from './reader.js';

/** Reactive status exposed to `useFragment` for one `(parent, fragment, variables)` target. */
export interface FragmentStatus {
  /** `true` while an active query request covers this fragment on this record with these arguments. */
  readonly pending: boolean;
  /** The latest settled errors attributed to this fragment target, or `null`. */
  readonly errors: readonly GraphQLResponseError[] | null;
}

const IDLE_STATUS: FragmentStatus = Object.freeze({ pending: false, errors: null });

interface CoveredEntry {
  readonly fragmentName: string;
  readonly paths: (readonly (string | number)[])[];
}

type CoveredTargetsMap = Map<string, CoveredEntry>;

interface ActiveRequest {
  readonly requestId: number;
  readonly targets: CoveredTargetsMap;
}

interface SettledEntry {
  readonly requestId: number;
  readonly path: readonly (string | number)[];
  readonly hasData: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}

function pathKeyOf(path: readonly (string | number)[]): string {
  return path.length === 0 ? '' : JSON.stringify(path);
}

function addTargetPath(
  out: CoveredTargetsMap,
  key: string,
  fragmentName: string,
  path: readonly (string | number)[],
): void {
  let entry = out.get(key);
  if (entry === undefined) {
    entry = { fragmentName, paths: [path] };
    out.set(key, entry);
    return;
  }
  const pk = pathKeyOf(path);
  if (!entry.paths.some((existing) => pathKeyOf(existing) === pk)) {
    entry.paths.push(path);
  }
}

export interface FinishFragmentRequestOutcome {
  readonly aborted: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly hasData: boolean;
}

/** Canonical key matching `(parent, fragmentName, boundVariables)`. */
export function fragmentTargetKey(
  parent: RecordId,
  fragmentName: string,
  variables: Variables,
): string {
  return `${parent}\0${fragmentName}\0${canonicalVariables(variables)}`;
}

/** Per-client tracker with zero module-level state (safe across concurrent SSR requests). */
export class FragmentStatusTracker {
  #nextId = 0;
  readonly #active = new Map<number, ActiveRequest>();
  readonly #settled = new Map<string, SettledEntry>();
  readonly #settledByPath = new Map<string, SettledEntry>();
  readonly #listeners = new Map<string, Set<() => void>>();

  /** Starts tracking an in-flight query request across all currently reachable fragment spreads. */
  startRequest(cache: Cache, artifact: Artifact, variables: Variables): number {
    const requestId = ++this.#nextId;
    const targets = collectCoveredTargets(cache, artifact.selection, ROOT_RECORD, variables);
    this.#active.set(requestId, { requestId, targets });
    this.#notifyKeys(targets.keys());
    return requestId;
  }

  /** Settles or cancels a previously started request, attributing errors per covered target. */
  finishRequest(
    requestId: number,
    cache: Cache,
    artifact: Artifact,
    variables: Variables,
    outcome: FinishFragmentRequestOutcome,
  ): void {
    const active = this.#active.get(requestId);
    if (active === undefined) {
      return;
    }
    this.#active.delete(requestId);

    if (outcome.aborted) {
      this.#notifyKeys(active.targets.keys());
      return;
    }

    const postTargets: CoveredTargetsMap = outcome.hasData
      ? collectCoveredTargets(cache, artifact.selection, ROOT_RECORD, variables)
      : new Map();
    const allTargets: CoveredTargetsMap = new Map();
    for (const [key, entry] of active.targets) {
      for (const path of entry.paths) {
        addTargetPath(allTargets, key, entry.fragmentName, path);
      }
    }
    for (const [key, entry] of postTargets) {
      for (const path of entry.paths) {
        addTargetPath(allTargets, key, entry.fragmentName, path);
      }
    }

    const errors = outcome.errors ?? [];
    for (const [key, entry] of allTargets) {
      const existing = this.#settled.get(key);
      if (existing !== undefined && requestId < existing.requestId) {
        continue;
      }
      const firstPath = entry.paths[0] ?? [];
      const fallbackAttributed = attributeFragmentErrors(
        errors,
        firstPath,
        outcome.hasData,
        undefined,
      );
      this.#settled.set(key, {
        requestId,
        path: firstPath,
        hasData: outcome.hasData,
        errors: fallbackAttributed.length === 0 ? null : Object.freeze([...fallbackAttributed]),
      });
      for (const path of entry.paths) {
        const attributed = attributeFragmentErrors(errors, path, outcome.hasData, undefined);
        this.#settledByPath.set(`${key}\0${pathKeyOf(path)}`, {
          requestId,
          path,
          hasData: outcome.hasData,
          errors: attributed.length === 0 ? null : Object.freeze([...attributed]),
        });
      }
    }

    this.#notifyKeys(allTargets.keys());
  }

  status(
    fragmentName: string,
    reference: FragmentReference | null | undefined,
    cache?: Cache,
  ): FragmentStatus {
    if (reference === null || reference === undefined) {
      return IDLE_STATUS;
    }
    return this.#statusForKey(
      fragmentTargetKey(reference.parent, fragmentName, reference.variables),
      fragmentName,
      reference.deferredOccurrence?.path,
      cache,
    );
  }

  /** Subscribes to status changes for one fragment reference; does not fire synchronously. */
  subscribe(
    fragmentName: string,
    reference: FragmentReference,
    listener: (status: FragmentStatus) => void,
    cache?: Cache,
  ): () => void {
    const key = fragmentTargetKey(reference.parent, fragmentName, reference.variables);
    const occurrencePath = reference.deferredOccurrence?.path;
    const notify = (): void => {
      listener(this.#statusForKey(key, fragmentName, occurrencePath, cache));
    };
    let bucket = this.#listeners.get(key);
    if (bucket === undefined) {
      bucket = new Set();
      this.#listeners.set(key, bucket);
    }
    bucket.add(notify);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      const current = this.#listeners.get(key);
      if (current === undefined) {
        return;
      }
      current.delete(notify);
      if (current.size === 0) {
        this.#listeners.delete(key);
      }
    };
  }

  /** Clears all in-flight and settled entries (called on `cache.clearData()`). */
  clear(): void {
    const affected = new Set<string>(this.#listeners.keys());
    this.#active.clear();
    this.#settled.clear();
    this.#settledByPath.clear();
    this.#notifyKeys(affected);
  }

  #statusForKey(
    key: string,
    fragmentName: string,
    occurrencePath?: readonly (string | number)[],
    cache?: Cache,
  ): FragmentStatus {
    let pending = false;
    for (const request of this.#active.values()) {
      if (request.targets.has(key)) {
        pending = true;
        break;
      }
    }
    const settled =
      occurrencePath !== undefined
        ? (this.#settledByPath.get(`${key}\0${pathKeyOf(occurrencePath)}`) ??
          this.#settled.get(key))
        : this.#settled.get(key);
    let errors = settled?.errors ?? null;
    if (errors !== null && settled !== undefined && cache !== undefined) {
      const selection = cache.fragmentSelection(fragmentName);
      if (selection !== undefined) {
        const filtered = attributeFragmentErrors(errors, settled.path, settled.hasData, selection);
        errors = filtered.length === 0 ? null : Object.freeze([...filtered]);
      }
    }
    if (!pending && errors === null) {
      return IDLE_STATUS;
    }
    return Object.freeze({ pending, errors });
  }

  #notifyKeys(keys: Iterable<string>): void {
    for (const key of keys) {
      const bucket = this.#listeners.get(key);
      if (bucket === undefined || bucket.size === 0) {
        continue;
      }
      for (const notify of Array.from(bucket)) {
        notify();
      }
    }
  }
}

function collectCoveredTargets(
  cache: Cache,
  selection: SubscriptionSelection,
  recordId: RecordId,
  variables: Variables,
): CoveredTargetsMap {
  const targets: CoveredTargetsMap = new Map();
  const visited = new Set<string>();
  walkCovered(cache, selection, recordId, variables, [], visited, targets);
  return targets;
}

function walkCovered(
  cache: Cache,
  selection: SubscriptionSelection,
  recordId: RecordId,
  variables: Variables,
  path: readonly (string | number)[],
  visited: Set<string>,
  out: CoveredTargetsMap,
): void {
  if (!cache.storage.hasRecord(recordId)) {
    return;
  }

  const spreads = selection.fragments;
  if (spreads !== undefined) {
    for (const name in spreads) {
      if (!Object.hasOwn(spreads, name)) {
        continue;
      }
      const spread = spreads[name]!;
      if (spread.when !== undefined && !whenSatisfied(spread.when, variables)) {
        continue;
      }
      if (!isIncluded(spread, variables)) {
        continue;
      }
      if (spread.defer?.client === true && isDeferActive(spread.defer, variables)) {
        continue;
      }
      const boundVars = evaluateSpreadArgs(variables, spread);
      const key = fragmentTargetKey(recordId, name, boundVars);
      addTargetPath(out, key, name, path);
      const visitKey = `${key}\0${JSON.stringify(path)}`;
      if (!visited.has(visitKey)) {
        visited.add(visitKey);
        const fragmentSelection = cache.fragmentSelection(name);
        if (fragmentSelection !== undefined) {
          walkCovered(
            cache,
            fragmentSelection,
            recordId,
            mergeSpreadVars(variables, spread),
            path,
            visited,
            out,
          );
        }
      }
    }
  }

  const aliases = selection.fragmentAliases;
  if (aliases !== undefined) {
    for (const alias in aliases) {
      if (!Object.hasOwn(aliases, alias)) {
        continue;
      }
      const spec = aliases[alias]!;
      if (!isIncluded(spec, variables)) {
        continue;
      }
      const boundVars = evaluateSpreadArgs(variables, spec);
      const key = fragmentTargetKey(recordId, spec.fragment, boundVars);
      addTargetPath(out, key, spec.fragment, path);
    }
  }

  const fields = selection.fields;
  if (fields === undefined) {
    return;
  }
  for (const name in fields) {
    if (!Object.hasOwn(fields, name)) {
      continue;
    }
    const spec = fields[name]!;
    if (!isIncluded(spec, variables)) {
      continue;
    }
    if (spec.selection === undefined && spec.abstractFields === undefined) {
      continue;
    }
    const fieldPath = [...path, name];
    if (spec.list !== undefined && !spec.list.connection) {
      const ids = cache.lists.knownIds(spec.list.name);
      if (ids !== null) {
        for (let index = 0; index < ids.length; index += 1) {
          walkLinked(cache, spec, ids[index]!, variables, [...fieldPath, index], visited, out);
        }
      }
      continue;
    }
    const fieldKey = evaluateKey(spec.keyRaw, variables);
    const resolved = cache.storage.resolve(recordId, fieldKey);
    if (!resolved.found || resolved.value === null) {
      continue;
    }
    if (Array.isArray(resolved.value)) {
      for (let index = 0; index < resolved.value.length; index += 1) {
        const entry = resolved.value[index];
        if (typeof entry === 'string') {
          walkLinked(cache, spec, entry, variables, [...fieldPath, index], visited, out);
        } else if (isRecord(entry)) {
          walkInlineLinks(cache, spec, entry, variables, [...fieldPath, index], visited, out);
        }
      }
      continue;
    }
    if (resolved.link && typeof resolved.value === 'string') {
      walkLinked(cache, spec, resolved.value, variables, fieldPath, visited, out);
    } else if (!resolved.link && isRecord(resolved.value)) {
      walkInlineLinks(cache, spec, resolved.value, variables, fieldPath, visited, out);
    }
  }
}

function walkLinked(
  cache: Cache,
  spec: FieldSpec,
  recordId: RecordId,
  variables: Variables,
  path: readonly (string | number)[],
  visited: Set<string>,
  out: CoveredTargetsMap,
): void {
  if (spec.abstractFields !== undefined) {
    const typename = cache.storage.get(recordId, '__typename');
    if (typeof typename === 'string') {
      const branch = spec.abstractFields[typename] ?? spec.abstractFields['%other'];
      if (branch !== undefined) {
        walkCovered(cache, branch, recordId, variables, path, visited, out);
      }
    }
  }
  if (spec.selection !== undefined) {
    walkCovered(cache, spec.selection, recordId, variables, path, visited, out);
  }
}

function walkInlineLinks(
  cache: Cache,
  spec: FieldSpec,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
  path: readonly (string | number)[],
  visited: Set<string>,
  out: CoveredTargetsMap,
): void {
  const selection = spec.selection;
  if (selection?.fields === undefined) {
    return;
  }
  for (const [name, childSpec] of Object.entries(selection.fields)) {
    if (!Object.hasOwn(value, name) || !isIncluded(childSpec, variables)) {
      continue;
    }
    if (childSpec.selection === undefined && childSpec.abstractFields === undefined) {
      continue;
    }
    const entry = value[name];
    const childPath = [...path, name];
    if (typeof entry === 'string') {
      walkLinked(cache, childSpec, entry, variables, childPath, visited, out);
    } else if (Array.isArray(entry)) {
      for (let index = 0; index < entry.length; index += 1) {
        const item = entry[index];
        if (typeof item === 'string') {
          walkLinked(cache, childSpec, item, variables, [...childPath, index], visited, out);
        } else if (isRecord(item)) {
          walkInlineLinks(cache, childSpec, item, variables, [...childPath, index], visited, out);
        }
      }
    } else if (isRecord(entry)) {
      walkInlineLinks(cache, childSpec, entry, variables, childPath, visited, out);
    }
  }
}

function attributeFragmentErrors(
  errors: readonly GraphQLResponseError[],
  targetPath: readonly (string | number)[],
  hasData: boolean,
  selection: SubscriptionSelection | undefined,
): readonly GraphQLResponseError[] {
  if (errors.length === 0) {
    return [];
  }
  if (!hasData) {
    return errors;
  }
  const matched: GraphQLResponseError[] = [];
  for (const error of errors) {
    const errPath = error.path;
    if (errPath === undefined || errPath.length === 0) {
      matched.push(error);
      continue;
    }
    if (!pathIntersects(targetPath, errPath)) {
      continue;
    }
    if (
      selection !== undefined &&
      errPath.length > targetPath.length &&
      !selectionMatchesRelativePath(selection, errPath.slice(targetPath.length))
    ) {
      continue;
    }
    matched.push(error);
  }
  return matched;
}

function selectionMatchesRelativePath(
  selection: SubscriptionSelection,
  relativePath: readonly (string | number)[],
): boolean {
  let current: SubscriptionSelection | undefined = selection;
  for (const step of relativePath) {
    if (typeof step === 'number') {
      continue;
    }
    const spec: FieldSpec | undefined = findFieldInSelection(current, step);
    if (spec === undefined) {
      return false;
    }
    if (spec.selection === undefined && spec.abstractFields === undefined) {
      return true;
    }
    current = spec.selection;
    if (current === undefined) {
      return true;
    }
  }
  return true;
}

function findFieldInSelection(
  selection: SubscriptionSelection,
  name: string,
): FieldSpec | undefined {
  const direct = selection.fields?.[name];
  if (direct !== undefined) {
    return direct;
  }
  if (selection.abstractFields !== undefined) {
    for (const branch of Object.values(selection.abstractFields)) {
      const found = branch.fields?.[name];
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/** `true` when `targetPath` is a prefix of `errPath` (error inside fragment) or `errPath` is a prefix of `targetPath` (ancestor failed). */
function pathIntersects(
  targetPath: readonly (string | number)[],
  errPath: readonly (string | number)[],
): boolean {
  const shared = Math.min(targetPath.length, errPath.length);
  for (let index = 0; index < shared; index += 1) {
    if (targetPath[index] !== errPath[index]) {
      return false;
    }
  }
  return true;
}

function evaluateSpreadArgs(
  variables: Variables,
  spread: Pick<FragmentSpec | FragmentAliasSpec, 'arguments' | 'defaults'>,
): Variables {
  return evaluateArguments(spread.arguments, variables, spread.defaults);
}

function mergeSpreadVars(
  variables: Variables,
  spread: Pick<FragmentSpec | FragmentAliasSpec, 'arguments' | 'defaults' | 'unbound'>,
): Variables {
  const unbound = spread.unbound ?? [];
  if (Object.keys(spread.arguments).length === 0 && unbound.length === 0) {
    return variables;
  }
  const cleared = Object.fromEntries(unbound.map((name) => [name, undefined]));
  return {
    ...variables,
    ...cleared,
    ...evaluateArguments(spread.arguments, variables, spread.defaults),
  };
}

function canonicalVariables(variables: Variables): string {
  const keys = Object.keys(variables);
  if (keys.length === 0) {
    return '{}';
  }
  const sorted: Record<string, unknown> = {};
  for (const key of keys.toSorted()) {
    sorted[key] = variables[key];
  }
  return JSON.stringify(sorted);
}
