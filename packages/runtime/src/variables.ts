/**
 * Variable marshalling (§9.2, `marshalInputs`).
 */
import type { Artifact, ArtifactKind, Variables } from './artifact.js';
import { scalarsCapability } from './cache/scalars-capability.js';
import type { ScalarCodecs } from './scalars.js';
import {
  buildRequest,
  deriveVariables,
  marshalInputsWith,
  wireVariablesOf,
} from './variables-core.js';

declare const FLAMME_CAP_SCALARS: boolean | undefined;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;

export { buildRequest, deriveVariables, marshalInputsWith, wireVariablesOf };

/**
 * Merges the artifact's variable defaults under `variables`, fills the synthesized variables
 * (`input.derived`), marshals custom scalar values from caller-provided variables to wire format,
 * and keeps only the variables the printed operation declares.
 */
export function marshalInputs<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables = {},
  scalars?: ScalarCodecs,
  options?: { readonly keepStripped?: boolean },
): Variables {
  return marshalInputsWith(
    artifact,
    variables,
    scalars,
    CAP_SCALARS ? scalarsCapability : null,
    options,
  );
}
