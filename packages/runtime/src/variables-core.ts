/**
 * Capability-aware variable marshalling and wire request construction with zero static import of
 * `scalars.ts` so SPAs without custom scalars bundle 0 bytes of scalar codec logic.
 */
import type { Artifact, ArtifactKind, InputObject, Variables } from './artifact.js';
import type { ScalarsCapability } from './capabilities.js';
import type { TransportRequest } from './client.js';
import type { ScalarCodecs } from './scalars.js';

/** Copies each provided source variable into its compiler-synthesized derived variable (§7.15). */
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

/** Merges defaults, derives synthesized variables, filters undeclared/stripped keys, and marshals custom scalars when `scalarsCap` is provided. */
export function marshalInputsWith<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables = {},
  scalars?: ScalarCodecs,
  scalarsCap: ScalarsCapability | null = null,
  options?: { readonly keepStripped?: boolean },
): Variables {
  const input = artifact.input;
  const activeScalars =
    scalarsCap === null ? undefined : scalarsCap.merge(artifact.scalars, scalars);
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
    if (
      scalarsCap !== null &&
      activeScalars !== undefined &&
      input !== undefined &&
      providedKeys?.has(name)
    ) {
      const fieldType = input.fields[name];
      if (fieldType !== undefined) {
        merged[name] = scalarsCap.marshalVariable(
          merged[name],
          fieldType,
          input.types,
          activeScalars,
        );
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

/** Builds a wire `TransportRequest` from an artifact and its marshalled variables. */
export function buildRequest<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
): TransportRequest {
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables: wireVariablesOf(artifact, variables),
    artifact,
  };
}
