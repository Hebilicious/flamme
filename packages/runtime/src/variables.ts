/**
 * Variable marshalling (§9.2, `marshalInputs`).
 *
 * The artifact carries the defaults the document declares (`$id: Int! = 1`), so a caller may omit
 * them; `stripVariables` names the variables that survive printing but are unused, and they are
 * dropped before the request is built. Custom scalar `marshal` hooks convert caller-provided
 * runtime values (including nested inputs, lists, and nullable fields) into GraphQL wire format,
 * while AST defaults (already wire JSON) stay untouched.
 */
import type { Artifact, ArtifactKind, InputObject, Variables } from './artifact.js';
import type { TransportRequest } from './client.js';
import { marshalVariableValue, mergeScalars, type ScalarCodecs } from './scalars.js';

/**
 * Copies each provided source variable into the variable the compiler synthesized for it
 * (`input.derived`, §7.15), so a fragment variable's default applies exactly when the operation
 * variable passed to it is unset. Mutates and returns `variables`.
 */
export function deriveVariables(
  input: InputObject | undefined,
  variables: Record<string, unknown>,
): Record<string, unknown> {
  for (const [name, source] of Object.entries(input?.derived ?? {})) {
    if (variables[source] !== undefined) {
      variables[name] = variables[source];
    }
  }
  return variables;
}

/**
 * Merges the artifact's variable defaults under `variables`, fills the synthesized variables
 * (`input.derived`), marshals custom scalar values from caller-provided variables to wire format,
 * and keeps only the variables the printed operation declares: the artifact's declared inputs,
 * defaults and synthesized variables, minus `stripVariables`. A strict server rejects a variable
 * the operation does not declare.
 *
 * `undefined` values in the input are treated as "not provided", which is what makes a variable
 * with a default optional at the call site. The result is frozen: variables are plain data and the
 * dedupe key is computed from them. An artifact without `input` (a hand-written one) keeps every
 * provided variable.
 */
export function marshalInputs<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables = {},
  scalars?: ScalarCodecs,
  options?: { readonly keepStripped?: boolean },
): Variables {
  const input = artifact.input;
  const activeScalars = mergeScalars(artifact.scalars, scalars);
  const providedKeys = activeScalars === undefined ? undefined : new Set<string>();
  const merged: Record<string, unknown> = { ...input?.defaults };
  for (const name in variables) {
    if (!Object.hasOwn(variables, name)) continue;
    const value = variables[name];
    if (value !== undefined) {
      merged[name] = value;
      providedKeys?.add(name);
    }
  }
  if (input?.derived !== undefined) {
    deriveVariables(input, merged);
    if (providedKeys !== undefined) {
      for (const [name, source] of Object.entries(input.derived)) {
        if (providedKeys.has(source)) providedKeys.add(name);
      }
    }
  }
  const keepStripped = options?.keepStripped === true;
  for (const name of Object.keys(merged)) {
    const declared =
      input === undefined ||
      Object.hasOwn(input.fields, name) ||
      Object.hasOwn(input.defaults, name) ||
      Object.hasOwn(input.derived ?? {}, name);
    if (!declared || (!keepStripped && artifact.stripVariables.includes(name))) {
      delete merged[name];
      continue;
    }
    if (activeScalars !== undefined && input !== undefined && providedKeys?.has(name)) {
      const fieldType = input.fields[name];
      if (fieldType !== undefined) {
        merged[name] = marshalVariableValue(merged[name], fieldType, input.types, activeScalars);
      }
    }
  }
  return Object.freeze(merged);
}

/** Strips `artifact.stripVariables` from `variables` right before building a wire request. */
export function wireVariablesOf<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
): Variables {
  if (artifact.stripVariables.length === 0) {
    return variables;
  }
  const filtered: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(variables)) {
    if (!artifact.stripVariables.includes(name)) {
      filtered[name] = value;
    }
  }
  return Object.freeze(filtered);
}

export function buildRequest<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
  extra?: {
    readonly context?: Readonly<Record<string, unknown>>;
    readonly headers?: Readonly<Record<string, string>>;
  },
): TransportRequest {
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables: wireVariablesOf(artifact, variables),
    artifact,
    ...(extra?.context === undefined ? {} : { context: extra.context }),
    ...(extra?.headers === undefined ? {} : { headers: extra.headers }),
  };
}
