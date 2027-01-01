/** Modular custom-scalar codec and rich leaf-cloning capability. */
import type { ScalarsCapability } from '../capabilities.js';
import {
  marshalScalarValue,
  marshalVariableValue,
  mergeScalars,
  unmarshalScalarValue,
} from '../scalars.js';
import { copyRichLeaf } from './leaf-clone.js';

/** Standard custom-scalar codec and rich leaf-cloning capability hook. */
export const scalarsCapability: ScalarsCapability =
  /* @__PURE__ */ Object.freeze<ScalarsCapability>({
    merge: mergeScalars,
    marshal: marshalScalarValue,
    unmarshal: unmarshalScalarValue,
    marshalVariable: marshalVariableValue,
    copyLeaf: copyRichLeaf,
  });
