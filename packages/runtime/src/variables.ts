/**
 * Variable marshalling (§9.2, `marshalInputs`).
 *
 * The artifact carries the defaults the document declares (`$id: Int! = 1`), so a caller may omit
 * them; `stripVariables` names the variables that survive printing but are unused, and they are
 * dropped before the request is built. Scalars are *output* configuration (`config.scalars`), so
 * unmarshalling happens in the cache on write, never here.
 */
import type { Artifact, ArtifactKind, InputObject, Variables } from './artifact.js';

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
 * Merges the artifact's variable defaults under `variables` and removes `stripVariables`.
 *
 * `undefined` values in the input are treated as "not provided", which is what makes a variable
 * with a default optional at the call site. The result is frozen: variables are plain data and the
 * dedupe key is computed from them.
 */
export function marshalInputs<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables = {},
): Variables {
  const provided: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(variables)) {
    if (value !== undefined) {
      provided[name] = value;
    }
  }

  const merged = deriveVariables(artifact.input, { ...artifact.input?.defaults, ...provided });
  for (const name of artifact.stripVariables) {
    delete merged[name];
  }
  return Object.freeze(merged);
}
