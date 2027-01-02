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

declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_FRAGMENT_ALIASES: boolean | undefined;
declare const FLAMME_CAP_ABSTRACT: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_FRAGMENT_ALIASES: boolean =
  typeof FLAMME_CAP_FRAGMENT_ALIASES === 'undefined' || FLAMME_CAP_FRAGMENT_ALIASES;
const CAP_ABSTRACT: boolean = typeof FLAMME_CAP_ABSTRACT === 'undefined' || FLAMME_CAP_ABSTRACT;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;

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

  const recordOmission = (fieldPath: readonly (string | number)[]): void => {
    if (coveredByError(errors, fieldPath)) {
      return;
    }
    const key = JSON.stringify(fieldPath);
    if (!seen.has(key)) {
      seen.add(key);
      omitted.push(omittedFieldError(fieldPath));
    }
  };

  const walkValue = (
    spec: FieldSpec,
    value: unknown,
    vars: Variables,
    path: readonly (string | number)[],
    steps: number | null,
  ): void => {
    if (value === null || value === undefined) {
      return;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        walkValue(spec, value[index], vars, [...path, index], steps);
      }
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    const branches = CAP_ABSTRACT ? spec.abstractFields : undefined;
    if (branches !== undefined) {
      const typename = value['__typename'];
      if (typeof typename === 'string') {
        const branch = branches[typename] ?? branches['%other'];
        if (branch !== undefined) {
          if (spec.selection !== undefined) {
            walkObject(spec.selection, value, vars, path, steps);
          }
          walkObject(branch, value, vars, path, steps);
          return;
        }
      } else if (requireAbstractTypename) {
        recordOmission([...path, '__typename']);
      }
    }
    if (spec.selection !== undefined) {
      walkObject(spec.selection, value, vars, path, steps);
    }
  };

  const walkObject = (
    sel: SubscriptionSelection,
    record: Readonly<Record<string, unknown>>,
    vars: Variables,
    path: readonly (string | number)[],
    steps: number | null,
  ): void => {
    const fields = sel.fields;
    if (fields !== undefined) {
      for (const name in fields) {
        if (!Object.hasOwn(fields, name)) {
          continue;
        }
        const spec = fields[name]!;
        if ((name === '__typename' && spec.visible !== true) || !isIncluded(spec, vars)) {
          continue;
        }
        if (
          CAP_DEFER &&
          spec.defer !== undefined &&
          spec.defer.kind === 'fragment' &&
          isDeferActive(spec.defer, vars)
        ) {
          continue;
        }
        if (!Object.hasOwn(record, name)) {
          if (
            (CAP_LISTS || CAP_PAGINATE) &&
            spec.visible !== true &&
            steps === 1 &&
            evaluateKey(spec.keyRaw, vars) === 'cursor'
          ) {
            continue;
          }
          recordOmission([...path, name]);
          continue;
        }
        if (spec.selection !== undefined || spec.abstractFields !== undefined) {
          walkValue(
            spec,
            record[name],
            vars,
            [...path, name],
            CAP_LISTS || CAP_PAGINATE ? nextSteps(steps, spec) : null,
          );
        }
      }
    }

    const abstractBranches = CAP_ABSTRACT ? sel.abstractFields : undefined;
    if (abstractBranches !== undefined) {
      const typename = record['__typename'];
      if (typeof typename === 'string') {
        const branch = abstractBranches[typename] ?? abstractBranches['%other'];
        if (branch !== undefined) {
          walkObject(branch, record, vars, path, steps);
        }
      } else if (requireAbstractTypename) {
        recordOmission([...path, '__typename']);
      }
    }

    if (!CAP_FRAGMENTS || fragments === undefined) {
      return;
    }

    const spreads = sel.fragments;
    if (spreads !== undefined) {
      for (const name in spreads) {
        if (!Object.hasOwn(spreads, name)) {
          continue;
        }
        const spread = spreads[name]!;
        if (
          (spread.when !== undefined && !whenSatisfied(spread.when, vars)) ||
          !isIncluded(spread, vars) ||
          (CAP_DEFER && spread.defer !== undefined && isDeferActive(spread.defer, vars))
        ) {
          continue;
        }
        const fragment = fragments.get(name);
        if (fragment !== undefined) {
          walkObject(fragment, record, spreadVariables(vars, spread), path, steps);
        }
      }
    }

    const aliases = CAP_FRAGMENT_ALIASES ? sel.fragmentAliases : undefined;
    if (aliases !== undefined) {
      for (const alias in aliases) {
        if (!Object.hasOwn(aliases, alias)) {
          continue;
        }
        const spec = aliases[alias]!;
        if (!isIncluded(spec, vars)) {
          continue;
        }
        const fragment = fragments.get(spec.fragment);
        if (fragment !== undefined) {
          walkObject(fragment, record, spreadVariables(vars, spec), path, steps);
        }
      }
    }
  };

  walkObject(selection, data, variables, [], null);
  return omitted;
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
