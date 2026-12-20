/**
 * Missing-field recovery and client-mode `@defer` batching (`FLM-11`).
 *
 * Explicit state machine for tick-coalesced batching:
 *
 * - States: `'idle' | 'scheduled' | 'flushing'`.
 * - Enqueueing a missing-field read transitions `'idle' -> 'scheduled'` and schedules one
 *   microtask flush; enqueueing while `'flushing'` marks the next tick so nothing is dropped.
 * - Identical `(parent, artifact, variables, missingKeys)` requests in the same tick share one
 *   promise, and distinct records sharing the same target/selection batch into a single GraphQL
 *   request (`nodes(ids: $ids)` when the schema exposes it, otherwise aliased root fields).
 * - Loop prevention: any field still missing after a completed fetch is recorded in `#attempted`
 *   with a dev warning and never fetched again until `cache.clearData()` resets it.
 */
import type {
  Artifact,
  DeferredSpec,
  FieldSpec,
  FragmentReference,
  RecordId,
  RefetchTargetSpec,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { Cache } from './cache.js';
import { asRecord, evaluateKey, fieldNameOf, isRecord, keyFieldsForType } from './cache/keys.js';
import { evaluateArguments } from './cache/read.js';
import type { Client, GraphQLResponseError } from './client.js';
import { devWarn } from './dev.js';
import { evaluateValue, isIncluded } from './directives.js';
import { isPending } from './loading.js';
import { ROOT_RECORD } from './reader.js';
import { stableStringify } from './requests.js';
import { marshalVariableValue, mergeScalars, type ScalarCodecs } from './scalars.js';

const clientDeferredReferences = new WeakSet<FragmentReference>();

/** Tags a fragment reference produced by a client-mode `@defer` spread (`defer: 'client'`). */
export function markClientDeferredReference(reference: FragmentReference): FragmentReference {
  clientDeferredReferences.add(reference);
  return reference;
}

/** `true` when `reference` came from a client-mode `@defer` spread (`defer: 'client'`). */
export function isClientDeferredReference(reference: FragmentReference): boolean {
  return clientDeferredReferences.has(reference);
}

/** Missing subset of a fragment's selection for one cached record. */
export interface MissingSelection {
  readonly selection: SubscriptionSelection;
  readonly keys: readonly string[];
}

interface PendingEntry {
  readonly artifact: Artifact;
  readonly companion: Artifact<'query'>;
  readonly target: RefetchTargetSpec;
  readonly parent: RecordId;
  readonly keyValue: unknown;
  readonly variables: Variables;
  readonly missing: MissingSelection;
  readonly printed: string;
  readonly targetKey: string;
  readonly dedupeKey: string;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

type BatcherState = 'idle' | 'scheduled' | 'flushing';

/** Extracts the fragment's own selection from either a fragment artifact or its refetch companion. */
export function fragmentSelectionOf(artifact: Artifact): SubscriptionSelection {
  if (artifact.kind === 'fragment') {
    return artifact.selection;
  }
  const target = artifact.refetchTarget;
  if (target === undefined) {
    return artifact.selection;
  }
  const rootField = artifact.selection.fields?.[target.field];
  if (rootField === undefined) {
    return artifact.selection;
  }
  if (target.inlineFragment) {
    const branch = rootField.abstractFields?.[target.targetType];
    if (branch !== undefined) {
      return branch;
    }
  }
  return rootField.selection ?? artifact.selection;
}

/**
 * Walks `selection` against `cache.storage` for `(parent, variables)` and returns only the fields
 * missing from cache (plus `__typename` and key fields so the response normalizes onto `parent`).
 * Returns `null` when every included field is already cached.
 */
export function findMissingSelection(
  cache: Cache,
  selection: SubscriptionSelection,
  parent: RecordId,
  variables: Variables,
  excludedKeys?: ReadonlySet<string>,
): MissingSelection | null {
  const fields = selection.fields;
  if (fields === undefined) {
    return null;
  }
  const missingFields: Record<string, FieldSpec> = {};
  const keys: string[] = [];

  for (const [name, spec] of Object.entries(fields)) {
    if (name === '__typename') {
      continue;
    }
    if (!isIncluded(spec, variables)) {
      continue;
    }
    const fieldKey = evaluateKey(spec.keyRaw, variables);
    if (excludedKeys?.has(fieldKey) === true) {
      continue;
    }
    const resolved = cache.storage.resolve(parent, fieldKey);
    if (!resolved.found) {
      missingFields[name] = spec;
      keys.push(fieldKey);
      continue;
    }
    if (spec.selection !== undefined) {
      if (resolved.link && typeof resolved.value === 'string') {
        const sub = findMissingSelection(cache, spec.selection, resolved.value, variables);
        if (sub !== null) {
          missingFields[name] = { ...spec, selection: sub.selection };
          for (const subKey of sub.keys) {
            keys.push(`${fieldKey}.${subKey}`);
          }
        }
      } else if (resolved.link && Array.isArray(resolved.value)) {
        const merged = mergeArrayMissing(cache, spec.selection, resolved.value, variables);
        if (merged !== null) {
          missingFields[name] = { ...spec, selection: merged.selection };
          for (const subKey of merged.keys) {
            keys.push(`${fieldKey}[].${subKey}`);
          }
        }
      } else if (!resolved.link && isRecord(resolved.value)) {
        const sub = findMissingInline(spec.selection, resolved.value, variables);
        if (sub !== null) {
          missingFields[name] = { ...spec, selection: sub.selection };
          for (const subKey of sub.keys) {
            keys.push(`${fieldKey}.${subKey}`);
          }
        }
      }
    }
  }

  if (keys.length === 0) {
    return null;
  }

  if (fields['__typename'] !== undefined) {
    missingFields['__typename'] = fields['__typename'];
  }
  const typeName = parent.split(':')[0] ?? '';
  for (const keyField of keyFieldsForType(cache.config, typeName)) {
    const keySpec = fields[keyField];
    if (keySpec !== undefined && missingFields[keyField] === undefined) {
      missingFields[keyField] = keySpec;
    }
  }

  return {
    selection: { fields: missingFields },
    keys: keys.toSorted(),
  };
}

/** Merges missing sub-selections across a linked record array. */
function mergeArrayMissing(
  cache: Cache,
  selection: SubscriptionSelection,
  ids: readonly unknown[],
  variables: Variables,
): MissingSelection | null {
  const fields: Record<string, FieldSpec> = {};
  const keys = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string') {
      continue;
    }
    const sub = findMissingSelection(cache, selection, id, variables);
    if (sub === null) {
      continue;
    }
    for (const [name, spec] of Object.entries(sub.selection.fields ?? {})) {
      if (fields[name] === undefined) {
        fields[name] = spec;
      }
    }
    for (const key of sub.keys) {
      keys.add(key);
    }
  }
  if (keys.size === 0) {
    return null;
  }
  return { selection: { fields }, keys: [...keys].toSorted() };
}

/** Finds missing fields on an inlined embedded object. */
function findMissingInline(
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
): MissingSelection | null {
  const fields = selection.fields;
  if (fields === undefined) {
    return null;
  }
  const missingFields: Record<string, FieldSpec> = {};
  const keys: string[] = [];
  for (const [name, spec] of Object.entries(fields)) {
    if (name === '__typename' || !isIncluded(spec, variables)) {
      continue;
    }
    if (!Object.hasOwn(value, name)) {
      missingFields[name] = spec;
      keys.push(name);
    } else if (spec.selection !== undefined && isRecord(value[name])) {
      const sub = findMissingInline(spec.selection, value[name], variables);
      if (sub !== null) {
        missingFields[name] = { ...spec, selection: sub.selection };
        for (const subKey of sub.keys) {
          keys.push(`${name}.${subKey}`);
        }
      }
    }
  }
  if (keys.length === 0) {
    return null;
  }
  if (fields['__typename'] !== undefined) {
    missingFields['__typename'] = fields['__typename'];
  }
  return { selection: { fields: missingFields }, keys: keys.toSorted() };
}

/** Strips compiler-only pagination markers from a `keyRaw` before printing a GraphQL field. */
function cleanKeyRaw(keyRaw: string): string {
  return keyRaw.endsWith('::paginated') ? keyRaw.slice(0, -'::paginated'.length) : keyRaw;
}

/** Prints a `SubscriptionSelection` as GraphQL field syntax for a batched missing-field query. */
export function printSelectionGql(selection: SubscriptionSelection, variables: Variables): string {
  const parts: string[] = [];
  const entries = Object.entries(selection.fields ?? {}).toSorted(([a], [b]) => {
    if (a === '__typename') return -1;
    if (b === '__typename') return 1;
    return a.localeCompare(b);
  });
  for (const [name, spec] of entries) {
    if (!isIncluded(spec, variables)) {
      continue;
    }
    const cleaned = cleanKeyRaw(spec.keyRaw);
    const fieldName = fieldNameOf(cleaned);
    const header = name === fieldName ? cleaned : `${name}: ${cleaned}`;
    if (spec.selection !== undefined) {
      const inner = printSelectionGql(spec.selection, variables);
      if (inner.length > 0) {
        parts.push(`${header} { ${inner} }`);
      }
    } else {
      parts.push(header);
    }
  }
  for (const [branchType, branch] of Object.entries(selection.abstractFields ?? {})) {
    if (branchType === '%other') {
      continue;
    }
    const inner = printSelectionGql(branch, variables);
    if (inner.length > 0) {
      parts.push(`... on ${branchType} { ${inner} }`);
    }
  }
  return parts.join(' ');
}

/** Extracts the owner record's lookup key value from cache storage or its `Type:key` record id. */
function extractKeyValue(cache: Cache, parent: RecordId, target: RefetchTargetSpec): unknown {
  const resolved = cache.storage.resolve(parent, target.keyField);
  if (resolved.found && resolved.value !== undefined && resolved.value !== null) {
    return resolved.value;
  }
  const prefix = `${target.targetType}:`;
  if (parent.startsWith(prefix)) {
    const raw = parent.slice(prefix.length);
    if (target.argType.replace(/!$/, '') === 'Int') {
      const parsed = Number(raw);
      if (Number.isInteger(parsed)) {
        return parsed;
      }
    }
    return raw;
  }
  return undefined;
}

/** Builds variable declarations and marshalled values for a fragment's extra arguments. */
function extraVariableDefinitions(
  companion: Artifact<'query'>,
  target: RefetchTargetSpec,
  variables: Variables,
  scalars: ScalarCodecs | undefined,
): { readonly decls: readonly string[]; readonly values: Record<string, unknown> } {
  const decls: string[] = [];
  const values: Record<string, unknown> = {};
  const input = companion.input;
  if (input === undefined) {
    return { decls, values };
  }
  for (const [name, fieldType] of Object.entries(input.fields)) {
    if (name === target.argName) {
      continue;
    }
    decls.push(`$${name}: ${fieldType}`);
    const provided = variables[name];
    if (provided !== undefined) {
      values[name] =
        scalars === undefined
          ? provided
          : marshalVariableValue(provided, fieldType, input.types, scalars);
    } else if (Object.hasOwn(input.defaults, name)) {
      values[name] = input.defaults[name];
    }
  }
  return { decls, values };
}

/**
 * Tick-coalesced batcher for missing-field recovery (`useFragment(..., { fetchMissing: true })`
 * and client-mode `@defer`). Owned one-per-`Client`.
 */
export class MissingFieldBatcher {
  readonly #client: Client;
  #state: BatcherState = 'idle';
  #pending: PendingEntry[] = [];
  readonly #inFlight = new Map<string, Promise<void>>();
  readonly #attempted = new Map<string, Set<string>>();
  readonly #warned = new Set<string>();
  #controllers = new Set<AbortController>();
  #disposed = false;

  constructor(client: Client) {
    this.#client = client;
  }

  /** Resets loop-prevention memory (called on `cache.clearData()`). */
  reset(): void {
    this.#attempted.clear();
    this.#warned.clear();
  }

  /** Aborts every in-flight missing-field fetch and rejects queued work cleanly. */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const controller of this.#controllers) {
      controller.abort();
    }
    this.#controllers.clear();
    const queued = this.#pending.splice(0);
    for (const entry of queued) {
      entry.resolve();
    }
    this.#inFlight.clear();
    this.#attempted.clear();
    this.#warned.clear();
    this.#state = 'idle';
  }

  /**
   * Enqueues missing-field recovery for `(artifact, reference)`. Coalesces all requests made in
   * the same microtask tick, deduplicates identical entries, and prevents infinite refetch loops.
   */
  enqueue(
    artifact: Artifact,
    reference: FragmentReference,
    options?: { readonly signal?: AbortSignal },
  ): Promise<void> {
    if (this.#disposed || isPending(reference) || !this.#client.config.enabled) {
      return Promise.resolve();
    }
    const companion: Artifact<'query'> | undefined =
      artifact.kind === 'query'
        ? { ...artifact, kind: 'query' }
        : (artifact.refetchArtifact ?? undefined);
    const target = artifact.refetchTarget ?? companion?.refetchTarget;
    if (companion === undefined || target === undefined) {
      return Promise.resolve();
    }

    const selection = fragmentSelectionOf(artifact);
    const targetKey = `${reference.parent}::${artifact.hash}::${stableStringify(reference.variables)}`;
    const attempted = this.#attempted.get(targetKey);
    const missing = findMissingSelection(
      this.#client.cache,
      selection,
      reference.parent,
      reference.variables,
      attempted,
    );
    if (missing === null) {
      if (attempted !== undefined && attempted.size > 0 && !this.#warned.has(targetKey)) {
        const stillMissing = findMissingSelection(
          this.#client.cache,
          selection,
          reference.parent,
          reference.variables,
        );
        if (stillMissing !== null) {
          this.#warned.add(targetKey);
          devWarn(
            `Fragment "${artifact.name}" on "${reference.parent}" is still missing field(s) [${stillMissing.keys.join(', ')}] after recovery; reporting partial: true instead of refetching again.`,
            'ensure the server returns those fields on the refetch query, or call cache.clearData() to retry',
          );
        }
      }
      return Promise.resolve();
    }

    const keyValue = extractKeyValue(this.#client.cache, reference.parent, target);
    if (keyValue === undefined) {
      return Promise.resolve();
    }

    const dedupeKey = `${targetKey}::${missing.keys.join(',')}`;
    const existing = this.#inFlight.get(dedupeKey);
    if (existing !== undefined) {
      return existing;
    }

    const printed = printSelectionGql(missing.selection, reference.variables);
    if (printed.length === 0) {
      return Promise.resolve();
    }

    const promise = new Promise<void>((resolve, reject) => {
      if (options?.signal?.aborted === true) {
        resolve();
        return;
      }
      this.#pending.push({
        artifact,
        companion,
        target,
        parent: reference.parent,
        keyValue,
        variables: reference.variables,
        missing,
        printed,
        targetKey,
        dedupeKey,
        resolve,
        reject,
      });
      this.#schedule();
    });

    this.#inFlight.set(dedupeKey, promise);
    void promise.finally(() => {
      if (this.#inFlight.get(dedupeKey) === promise) {
        this.#inFlight.delete(dedupeKey);
      }
    });
    return promise;
  }

  #schedule(): void {
    if (this.#state === 'scheduled' || this.#disposed) {
      return;
    }
    if (this.#state === 'idle') {
      this.#state = 'scheduled';
      queueMicrotask(() => {
        void this.#flush();
      });
    }
  }

  async #flush(): Promise<void> {
    if (this.#disposed) {
      this.#state = 'idle';
      return;
    }
    if (this.#pending.length === 0) {
      this.#state = 'idle';
      return;
    }
    this.#state = 'flushing';
    const batch = this.#pending.splice(0);

    const groups = new Map<string, PendingEntry[]>();
    for (const entry of batch) {
      const groupKey = `${entry.target.field}::${entry.target.argName}::${entry.target.argType}::${entry.target.targetType}::${stableStringify(entry.variables)}`;
      const list = groups.get(groupKey);
      if (list === undefined) {
        groups.set(groupKey, [entry]);
      } else {
        list.push(entry);
      }
    }

    await Promise.all([...groups.values()].map((group) => this.#executeGroup(group)));

    if (!this.#disposed && this.#pending.length > 0) {
      this.#state = 'scheduled';
      queueMicrotask(() => {
        void this.#flush();
      });
    } else {
      this.#state = 'idle';
    }
  }

  async #executeGroup(group: readonly PendingEntry[]): Promise<void> {
    const first = group[0];
    if (first === undefined) {
      return;
    }
    const target = first.target;
    const scalars = mergeScalars(first.artifact.scalars, this.#client.config.scalars);
    const extra = extraVariableDefinitions(first.companion, target, first.variables, scalars);

    const sameSelection = group.every((entry) => entry.printed === first.printed);
    const useBatchNodes =
      target.batchField !== undefined &&
      target.batchArg !== undefined &&
      target.batchArgType !== undefined &&
      sameSelection &&
      group.length > 1;

    const operationName = `${first.artifact.name}_Missing_Query`;
    let query: string;
    const variables: Record<string, unknown> = { ...extra.values };

    if (useBatchNodes) {
      const decls = [`$ids: ${target.batchArgType}`, ...extra.decls];
      const inner = target.inlineFragment
        ? `__typename ... on ${target.targetType} { ${first.printed} }`
        : first.printed;
      query = `query ${operationName}(${decls.join(', ')}) {\n  ${target.batchField}(${target.batchArg}: $ids) {\n    ${inner}\n  }\n}\n`;
      variables['ids'] = group.map((entry) => entry.keyValue);
    } else {
      const decls: string[] = [];
      const fields: string[] = [];
      for (let index = 0; index < group.length; index += 1) {
        const entry = group[index]!;
        const varName = group.length === 1 ? target.argName : `${target.argName}_${index}`;
        const alias = group.length === 1 ? target.field : `_n${index}: ${target.field}`;
        decls.push(`$${varName}: ${target.argType}`);
        variables[varName] = entry.keyValue;
        const inner = target.inlineFragment
          ? `__typename ... on ${target.targetType} { ${entry.printed} }`
          : entry.printed;
        fields.push(`  ${alias}(${target.argName}: $${varName}) {\n    ${inner}\n  }`);
      }
      decls.push(...extra.decls);
      query = `query ${operationName}(${decls.join(', ')}) {\n${fields.join('\n')}\n}\n`;
    }

    const controller = new AbortController();
    this.#controllers.add(controller);
    const syntheticArtifact: Artifact<'query'> = {
      ...first.companion,
      name: operationName,
      raw: query,
    };

    try {
      const response = await this.#client.config.fetch(
        {
          query,
          operationName,
          hash: first.companion.hash,
          variables,
          artifact: syntheticArtifact,
        },
        controller.signal,
      );
      if (this.#disposed) {
        for (const entry of group) {
          entry.resolve();
        }
        return;
      }
      const data = asRecord(response.data);
      if (data !== null) {
        if (useBatchNodes && target.batchField !== undefined) {
          const list = data[target.batchField];
          if (Array.isArray(list)) {
            for (let index = 0; index < group.length; index += 1) {
              const entry = group[index]!;
              const node = asRecord(list[index]);
              if (node !== null) {
                this.#writeRecovered(entry, node, scalars);
              }
            }
          }
        } else {
          for (let index = 0; index < group.length; index += 1) {
            const entry = group[index]!;
            const key = group.length === 1 ? target.field : `_n${index}`;
            const node = asRecord(data[key]);
            if (node !== null) {
              this.#writeRecovered(entry, node, scalars);
            }
          }
        }
      }
      for (const entry of group) {
        this.#recordStillMissing(entry);
        entry.resolve();
      }
    } catch (error) {
      for (const entry of group) {
        entry.reject(error);
      }
    } finally {
      this.#controllers.delete(controller);
    }
  }

  #writeRecovered(
    entry: PendingEntry,
    node: Readonly<Record<string, unknown>>,
    scalars: ScalarCodecs | undefined,
  ): void {
    this.#client.cache.write({
      selection: entry.missing.selection,
      parent: entry.parent,
      data: node,
      variables: entry.variables,
      ...(scalars === undefined ? {} : { scalars }),
    });
  }

  #recordStillMissing(entry: PendingEntry): void {
    const remaining = findMissingSelection(
      this.#client.cache,
      fragmentSelectionOf(entry.artifact),
      entry.parent,
      entry.variables,
    );
    if (remaining === null) {
      this.#attempted.delete(entry.targetKey);
      this.#warned.delete(entry.targetKey);
      return;
    }
    const stillMissingFromBatch = remaining.keys.filter((key) => entry.missing.keys.includes(key));
    if (stillMissingFromBatch.length === 0) {
      return;
    }
    let set = this.#attempted.get(entry.targetKey);
    if (set === undefined) {
      set = new Set();
      this.#attempted.set(entry.targetKey, set);
    }
    for (const key of stillMissingFromBatch) {
      set.add(key);
    }
    if (!this.#warned.has(entry.targetKey)) {
      this.#warned.add(entry.targetKey);
      devWarn(
        `Fragment "${entry.artifact.name}" on "${entry.parent}" is still missing field(s) [${stillMissingFromBatch.join(', ')}] after recovery; reporting partial: true instead of refetching again.`,
        'ensure the server returns those fields on the refetch query, or call cache.clearData() to retry',
      );
    }
  }
}

/**
 * Resolves every cached `(recordId, fragmentVariables)` targeted by a client-mode `@defer` spec
 * on `artifact`, walking `spec.path` from `_ROOT_` through links and arrays.
 */
export function collectClientDeferredRefs(
  cache: Cache,
  artifact: Artifact,
  spec: DeferredSpec,
  variables: Variables,
): readonly FragmentReference[] {
  let selection: SubscriptionSelection | undefined = artifact.selection;
  let records: RecordId[] = [ROOT_RECORD];
  for (const step of spec.path) {
    const field: FieldSpec | undefined = selection?.fields?.[step];
    if (field === undefined) {
      return [];
    }
    const key = evaluateKey(field.keyRaw, variables);
    const nextRecords: RecordId[] = [];
    for (const recordId of records) {
      const resolved = cache.storage.resolve(recordId, key);
      if (!resolved.found || !resolved.link) {
        continue;
      }
      if (typeof resolved.value === 'string') {
        nextRecords.push(resolved.value);
      } else if (Array.isArray(resolved.value)) {
        for (const entry of resolved.value) {
          if (typeof entry === 'string') {
            nextRecords.push(entry);
          }
        }
      }
    }
    records = nextRecords;
    selection = field.selection;
  }

  const fragmentName = spec.fragment;
  if (fragmentName === undefined || selection === undefined) {
    return [];
  }
  const spread = selection.fragments?.[fragmentName];
  const spreadVars =
    spread === undefined ? {} : evaluateArguments(spread.arguments, variables, spread.defaults);

  const unique = new Set<RecordId>(records);
  return [...unique].map((parent) => ({
    parent,
    variables: spreadVars,
    deferred: true,
  }));
}

/** Returns the active client-mode `@defer` targets of `artifact` under `variables`. */
export function activeClientDeferredSpecs(
  artifact: Artifact,
  variables: Variables,
): readonly DeferredSpec[] {
  const deferred = artifact.deferred;
  if (deferred === undefined || deferred.length === 0) {
    return [];
  }
  return deferred.filter((spec) => {
    if (spec.client !== true || spec.fragment === undefined) {
      return false;
    }
    if (spec.if !== undefined && evaluateValue(spec.if, variables) === false) {
      return false;
    }
    return artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined;
  });
}

/** Fetches one client-mode `@defer` target across all records at its path in a single batch. */
export async function fetchClientDeferredSpec(
  client: Client,
  queryArtifact: Artifact,
  spec: DeferredSpec,
  variables: Variables,
  signal: AbortSignal,
): Promise<{ readonly errors: readonly GraphQLResponseError[] }> {
  const fragmentName = spec.fragment;
  if (fragmentName === undefined) {
    return { errors: [] };
  }
  const companion = queryArtifact.clientDeferredArtifacts?.[fragmentName];
  if (companion === undefined) {
    return { errors: [] };
  }
  const refs = collectClientDeferredRefs(client.cache, queryArtifact, spec, variables);
  if (refs.length === 0) {
    return { errors: [] };
  }
  await Promise.all(
    refs.map((reference) => client.fetchMissingFields(companion, reference, { signal })),
  );
  return { errors: [] };
}
