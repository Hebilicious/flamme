/**
 * Pre-merge server-omission detection.
 *
 * Inspects an incoming GraphQL response payload against the requested selection **before** cache
 * normalization so an older cached value can never hide a field the server omitted. Every omitted
 * field that is not already explained by an incoming GraphQL error produces a synthetic
 * `GraphQLResponseError` naming the omitted path.
 */
import type { FieldSpec, SubscriptionSelection, Variables } from './artifact.js';
import type { GraphQLResponseError } from './client.js';
import { isDeferActive, isIncluded, whenSatisfied } from './directives.js';
import { evaluateKey, isRecord } from './cache/keys.js';
import { nextSteps, spreadVariables } from './cache/read.js';

/** Builds the synthetic error emitted when the server omits a requested field from `data`. */
export function omittedFieldError(path: readonly (string | number)[]): GraphQLResponseError {
  const rendered = path.join('.');
  return Object.freeze({
    message: `The server omitted requested field "${rendered}" from its response.`,
    path: Object.freeze([...path]),
    extensions: Object.freeze({ code: 'OMITTED_FIELD' }),
  });
}

/** Options controlling omission detection strictness. */
export interface DetectPayloadOmissionsOptions {
  /** Require a concrete string `__typename` whenever a selection defines `abstractFields`. */
  readonly requireAbstractTypename?: boolean;
}

/**
 * Checks a raw server `data` payload against `selection` before cache normalization and returns an
 * error for every requested field missing from the payload (excluding fields already covered by
 * `existingErrors`, inactive `@include`/`@skip` branches, and active `@defer` fragment targets).
 */
export function detectPayloadOmissions(
  selection: SubscriptionSelection,
  data: unknown,
  variables: Variables,
  existingErrors: readonly GraphQLResponseError[] | null | undefined,
  fragments?: ReadonlyMap<string, SubscriptionSelection>,
  options?: DetectPayloadOmissionsOptions,
): readonly GraphQLResponseError[] {
  if (!isRecord(data)) {
    return [];
  }
  const omitted: GraphQLResponseError[] = [];
  const seen = new Set<string>();
  const errors = existingErrors ?? [];
  const requireAbstractTypename = options?.requireAbstractTypename === true;
  walkObject(
    selection,
    data,
    variables,
    [],
    null,
    errors,
    fragments,
    requireAbstractTypename,
    seen,
    omitted,
  );
  return omitted;
}

function recordOmission(
  fieldPath: readonly (string | number)[],
  existingErrors: readonly GraphQLResponseError[],
  seen: Set<string>,
  omitted: GraphQLResponseError[],
): void {
  if (coveredByError(existingErrors, fieldPath)) {
    return;
  }
  const key = JSON.stringify(fieldPath);
  if (!seen.has(key)) {
    seen.add(key);
    omitted.push(omittedFieldError(fieldPath));
  }
}

function walkObject(
  selection: SubscriptionSelection,
  record: Readonly<Record<string, unknown>>,
  variables: Variables,
  path: readonly (string | number)[],
  stepsFromConnection: number | null,
  existingErrors: readonly GraphQLResponseError[],
  fragments: ReadonlyMap<string, SubscriptionSelection> | undefined,
  requireAbstractTypename: boolean,
  seen: Set<string>,
  omitted: GraphQLResponseError[],
): void {
  const fields = selection.fields;
  if (fields !== undefined) {
    for (const name in fields) {
      if (!Object.hasOwn(fields, name)) {
        continue;
      }
      const spec = fields[name]!;
      if (name === '__typename' && spec.visible !== true) {
        continue;
      }
      if (!isIncluded(spec, variables)) {
        continue;
      }
      if (
        spec.defer !== undefined &&
        spec.defer.kind === 'fragment' &&
        isDeferActive(spec.defer, variables)
      ) {
        continue;
      }
      if (!Object.hasOwn(record, name)) {
        if (
          spec.visible !== true &&
          stepsFromConnection === 1 &&
          evaluateKey(spec.keyRaw, variables) === 'cursor'
        ) {
          continue;
        }
        recordOmission([...path, name], existingErrors, seen, omitted);
        continue;
      }
      if (spec.selection === undefined && spec.abstractFields === undefined) {
        continue;
      }
      const value = record[name];
      if (value === null || value === undefined) {
        continue;
      }
      const nextStep = nextSteps(stepsFromConnection, spec);
      const fieldPath = [...path, name];
      if (Array.isArray(value)) {
        walkArray(
          spec,
          value,
          variables,
          fieldPath,
          nextStep,
          existingErrors,
          fragments,
          requireAbstractTypename,
          seen,
          omitted,
        );
        continue;
      }
      if (isRecord(value)) {
        walkComposite(
          spec,
          value,
          variables,
          fieldPath,
          nextStep,
          existingErrors,
          fragments,
          requireAbstractTypename,
          seen,
          omitted,
        );
      }
    }
  }

  const abstractBranches = selection.abstractFields;
  if (abstractBranches !== undefined) {
    const typename = record['__typename'];
    if (typeof typename === 'string') {
      const branch = abstractBranches[typename] ?? abstractBranches['%other'];
      if (branch !== undefined) {
        walkObject(
          branch,
          record,
          variables,
          path,
          stepsFromConnection,
          existingErrors,
          fragments,
          requireAbstractTypename,
          seen,
          omitted,
        );
      }
    } else if (requireAbstractTypename) {
      recordOmission([...path, '__typename'], existingErrors, seen, omitted);
    }
  }

  if (fragments === undefined) {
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
      if (spread.defer !== undefined && isDeferActive(spread.defer, variables)) {
        continue;
      }
      const fragment = fragments.get(name);
      if (fragment === undefined) {
        continue;
      }
      walkObject(
        fragment,
        record,
        spreadVariables(variables, spread),
        path,
        stepsFromConnection,
        existingErrors,
        fragments,
        requireAbstractTypename,
        seen,
        omitted,
      );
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
      const fragment = fragments.get(spec.fragment);
      if (fragment === undefined) {
        continue;
      }
      walkObject(
        fragment,
        record,
        spreadVariables(variables, spec),
        path,
        stepsFromConnection,
        existingErrors,
        fragments,
        requireAbstractTypename,
        seen,
        omitted,
      );
    }
  }
}

function walkArray(
  spec: FieldSpec,
  items: readonly unknown[],
  variables: Variables,
  path: readonly (string | number)[],
  stepsFromConnection: number | null,
  existingErrors: readonly GraphQLResponseError[],
  fragments: ReadonlyMap<string, SubscriptionSelection> | undefined,
  requireAbstractTypename: boolean,
  seen: Set<string>,
  omitted: GraphQLResponseError[],
): void {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === null || item === undefined) {
      continue;
    }
    const itemPath = [...path, index];
    if (Array.isArray(item)) {
      walkArray(
        spec,
        item,
        variables,
        itemPath,
        stepsFromConnection,
        existingErrors,
        fragments,
        requireAbstractTypename,
        seen,
        omitted,
      );
      continue;
    }
    if (isRecord(item)) {
      walkComposite(
        spec,
        item,
        variables,
        itemPath,
        stepsFromConnection,
        existingErrors,
        fragments,
        requireAbstractTypename,
        seen,
        omitted,
      );
    }
  }
}

function walkComposite(
  spec: FieldSpec,
  record: Readonly<Record<string, unknown>>,
  variables: Variables,
  path: readonly (string | number)[],
  stepsFromConnection: number | null,
  existingErrors: readonly GraphQLResponseError[],
  fragments: ReadonlyMap<string, SubscriptionSelection> | undefined,
  requireAbstractTypename: boolean,
  seen: Set<string>,
  omitted: GraphQLResponseError[],
): void {
  const branches = spec.abstractFields;
  if (branches !== undefined) {
    const typename = record['__typename'];
    if (typeof typename === 'string') {
      const branch = branches[typename] ?? branches['%other'];
      if (branch !== undefined) {
        if (spec.selection !== undefined && branches['%other'] === undefined) {
          walkObject(
            spec.selection,
            record,
            variables,
            path,
            stepsFromConnection,
            existingErrors,
            fragments,
            requireAbstractTypename,
            seen,
            omitted,
          );
        }
        walkObject(
          branch,
          record,
          variables,
          path,
          stepsFromConnection,
          existingErrors,
          fragments,
          requireAbstractTypename,
          seen,
          omitted,
        );
        return;
      }
    } else if (requireAbstractTypename) {
      recordOmission([...path, '__typename'], existingErrors, seen, omitted);
    }
  }
  if (spec.selection !== undefined) {
    walkObject(
      spec.selection,
      record,
      variables,
      path,
      stepsFromConnection,
      existingErrors,
      fragments,
      requireAbstractTypename,
      seen,
      omitted,
    );
  }
}

function coveredByError(
  errors: readonly GraphQLResponseError[],
  fieldPath: readonly (string | number)[],
): boolean {
  for (const error of errors) {
    const errPath = error.path;
    if (errPath === undefined || errPath.length === 0 || errPath.length > fieldPath.length) {
      continue;
    }
    let matches = true;
    for (let index = 0; index < errPath.length; index += 1) {
      if (errPath[index] !== fieldPath[index]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return true;
    }
  }
  return false;
}
