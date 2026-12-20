/**
 * Custom scalar runtime codecs (`marshal` for outbound variables and optimistic writes, `unmarshal`
 * for inbound cache reads).
 *
 * The cache always stores GraphQL wire values so `serialize()`, SSR hydration, and local-first
 * persistence remain JSON-safe for non-JSON JS types (`Date`, `bigint`, `Decimal`, …). Inbound
 * reads unmarshal against the field's GraphQL type while reusing previous object identities when
 * the underlying wire value did not change.
 */

/** Bivariant codec function so typed hooks like `(v: Date) => string` assign without casts. */
export type ScalarCodecFn = {
  bivarianceHack(value: unknown): unknown;
}['bivarianceHack'];

/** Runtime marshalling hooks for one custom GraphQL scalar. */
export interface ScalarCodec {
  /** Converts a runtime JS value into its GraphQL wire representation. */
  readonly marshal?: ScalarCodecFn;
  /** Converts a GraphQL wire value into its runtime JS representation. */
  readonly unmarshal?: ScalarCodecFn;
}

/** Map of GraphQL scalar name to its runtime codec. */
export type ScalarCodecs = Readonly<Record<string, ScalarCodec>>;

interface UnmarshalledOrigin {
  readonly type: string;
  readonly wire: unknown;
}

const unmarshalledOrigin = new WeakMap<object, UnmarshalledOrigin>();

/** Merges base (artifact) and override (client/cache) codecs per scalar; `undefined` when empty. */
export function mergeScalars(
  base: ScalarCodecs | undefined,
  override: ScalarCodecs | undefined,
): ScalarCodecs | undefined {
  const hasBase = base !== undefined && Object.keys(base).length > 0;
  const hasOverride = override !== undefined && Object.keys(override).length > 0;
  if (!hasBase && !hasOverride) {
    return undefined;
  }
  if (!hasBase) {
    return override;
  }
  if (!hasOverride) {
    return base;
  }
  const merged: Record<string, ScalarCodec> = { ...base };
  for (const [name, codec] of Object.entries(override)) {
    const existing = merged[name];
    merged[name] = existing === undefined ? codec : { ...existing, ...codec };
  }
  return merged;
}

/** Strips a trailing `!` modifier from a GraphQL type string. */
function unwrapNonNull(typeString: string): string {
  return typeString.endsWith('!') ? typeString.slice(0, -1) : typeString;
}

/** `true` for a plain object literal (never `Date`, `Array`, `Blob`, `Map`, …). */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively marshals one outbound variable value using its GraphQL type string and reachable
 * input object definitions (`artifact.input.types`). Preserves `null` and `undefined`.
 */
export function marshalVariableValue(
  value: unknown,
  typeString: string,
  inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>,
  scalars: ScalarCodecs,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  const unwrapped = unwrapNonNull(typeString);
  if (unwrapped.startsWith('[') && unwrapped.endsWith(']')) {
    const inner = unwrapped.slice(1, -1);
    if (Array.isArray(value)) {
      let changed = false;
      const mapped = value.map((entry) => {
        const next = marshalVariableValue(entry, inner, inputTypes, scalars);
        if (!Object.is(next, entry)) {
          changed = true;
        }
        return next;
      });
      return changed ? mapped : value;
    }
    return marshalVariableValue(value, inner, inputTypes, scalars);
  }
  const fields = inputTypes[unwrapped];
  if (fields !== undefined && isPlainObject(value)) {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const fieldType = fields[key];
      const next =
        fieldType === undefined
          ? entry
          : marshalVariableValue(entry, fieldType, inputTypes, scalars);
      if (!Object.is(next, entry)) {
        changed = true;
      }
      out[key] = next;
    }
    return changed ? out : value;
  }
  const marshal = scalars[unwrapped]?.marshal;
  return marshal === undefined ? value : marshal(value);
}

/**
 * Recursively marshals a scalar leaf or scalar list for storage in an optimistic cache layer.
 * Preserves `null` and `undefined`.
 */
export function marshalScalarValue(
  value: unknown,
  typeName: string,
  modifiers: string,
  scalars: ScalarCodecs,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  const marshal = scalars[typeName]?.marshal;
  if (marshal === undefined) {
    return value;
  }
  const unwrapped = unwrapNonNull(modifiers);
  if (unwrapped.startsWith('[') && unwrapped.endsWith(']')) {
    const inner = unwrapped.slice(1, -1);
    if (Array.isArray(value)) {
      return value.map((entry) => marshalScalarValue(entry, typeName, inner, scalars));
    }
    return marshalScalarValue(value, typeName, inner, scalars);
  }
  return marshal(value);
}

/** Structural equality for JSON-safe wire values so repeated reads keep object identity. */
function sameWireValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => sameWireValue(entry, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key) => Object.hasOwn(b, key) && sameWireValue(a[key], b[key]))
    );
  }
  return false;
}

/**
 * Recursively unmarshals a scalar leaf or scalar list on cache read, preserving `null` /
 * `undefined` and reusing `previous` object identity when the wire value is unchanged.
 */
export function unmarshalScalarValue(
  value: unknown,
  typeName: string,
  modifiers: string,
  scalars: ScalarCodecs,
  previous?: unknown,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  const unmarshal = scalars[typeName]?.unmarshal;
  if (unmarshal === undefined) {
    return value;
  }
  const unwrapped = unwrapNonNull(modifiers);
  if (unwrapped.startsWith('[') && unwrapped.endsWith(']')) {
    const inner = unwrapped.slice(1, -1);
    if (Array.isArray(value)) {
      const prevArr = Array.isArray(previous) ? previous : undefined;
      let sameAsPrev = prevArr !== undefined && prevArr.length === value.length;
      const mapped = value.map((entry, index) => {
        const prevEntry = prevArr === undefined ? undefined : prevArr[index];
        const next = unmarshalScalarValue(entry, typeName, inner, scalars, prevEntry);
        if (sameAsPrev && !Object.is(next, prevEntry)) {
          sameAsPrev = false;
        }
        return next;
      });
      return sameAsPrev && prevArr !== undefined ? prevArr : Object.freeze(mapped);
    }
    return unmarshalScalarValue(value, typeName, inner, scalars, previous);
  }
  if (typeof previous === 'object' && previous !== null) {
    const origin = unmarshalledOrigin.get(previous);
    if (origin !== undefined && origin.type === typeName && sameWireValue(origin.wire, value)) {
      return previous;
    }
  }
  const next = unmarshal(value);
  if (typeof next === 'object' && next !== null) {
    unmarshalledOrigin.set(next, { type: typeName, wire: value });
  }
  return next;
}
