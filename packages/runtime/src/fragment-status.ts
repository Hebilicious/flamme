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

interface CoveredTarget {
  readonly key: string;
  readonly path: readonly (string | number)[];
}

interface ActiveRequest {
  readonly requestId: number;
  readonly targets: Map<string, readonly (string | number)[]>;
}

interface SettledEntry {
  readonly requestId: number;
  readonly errors: readonly GraphQLResponseError[] | null;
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
  readonly #listeners = new Map<string, Set<(status: FragmentStatus) => void>>();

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

    const postTargets = outcome.hasData
      ? collectCoveredTargets(cache, artifact.selection, ROOT_RECORD, variables)
      : new Map<string, readonly (string | number)[]>();
    const allTargets = new Map<string, readonly (string | number)[]>(active.targets);
    for (const [key, path] of postTargets) {
      allTargets.set(key, path);
    }

    const errors = outcome.errors ?? [];
    for (const [key, path] of allTargets) {
      const existing = this.#settled.get(key);
      if (existing !== undefined && requestId < existing.requestId) {
        continue;
      }
      const attributed = attributeFragmentErrors(errors, path, outcome.hasData);
      this.#settled.set(key, {
        requestId,
        errors: attributed.length === 0 ? null : Object.freeze([...attributed]),
      });
    }

    this.#notifyKeys(allTargets.keys());
  }

  /** Reads the current status for one fragment reference. */
  status(fragmentName: string, reference: FragmentReference | null | undefined): FragmentStatus {
    if (reference === null || reference === undefined) {
      return IDLE_STATUS;
    }
    return this.#statusForKey(
      fragmentTargetKey(reference.parent, fragmentName, reference.variables),
    );
  }

  /** Subscribes to status changes for one fragment reference; does not fire synchronously. */
  subscribe(
    fragmentName: string,
    reference: FragmentReference,
    listener: (status: FragmentStatus) => void,
  ): () => void {
    const key = fragmentTargetKey(reference.parent, fragmentName, reference.variables);
    let bucket = this.#listeners.get(key);
    if (bucket === undefined) {
      bucket = new Set();
      this.#listeners.set(key, bucket);
    }
    bucket.add(listener);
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
      current.delete(listener);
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
    this.#notifyKeys(affected);
  }

  #statusForKey(key: string): FragmentStatus {
    let pending = false;
    for (const request of this.#active.values()) {
      if (request.targets.has(key)) {
        pending = true;
        break;
      }
    }
    const errors = this.#settled.get(key)?.errors ?? null;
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
      const next = this.#statusForKey(key);
      for (const listener of Array.from(bucket)) {
        listener(next);
      }
    }
  }
}

function collectCoveredTargets(
  cache: Cache,
  selection: SubscriptionSelection,
  recordId: RecordId,
  variables: Variables,
): Map<string, readonly (string | number)[]> {
  const targets = new Map<string, readonly (string | number)[]>();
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
  out: Map<string, readonly (string | number)[]>,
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
      const target: CoveredTarget = {
        key: fragmentTargetKey(recordId, name, boundVars),
        path,
      };
      if (!out.has(target.key)) {
        out.set(target.key, target.path);
      }
      const visitKey = `${target.key}\0${JSON.stringify(path)}`;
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
      if (!out.has(key)) {
        out.set(key, path);
      }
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
  out: Map<string, readonly (string | number)[]>,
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
  out: Map<string, readonly (string | number)[]>,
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
    if (pathIntersects(targetPath, errPath)) {
      matched.push(error);
    }
  }
  return matched;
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
