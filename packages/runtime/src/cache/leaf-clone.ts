/**
 * Deep structural equality and defensive cloning for opaque custom scalar leaves (`Date`, `RegExp`,
 * `Map`, `Set`, `ArrayBuffer`, typed-array views, symbol keys, and non-plain prototypes).
 *
 * Extracted from `cache/read.ts` behind `scalarsCapability` so SPAs with no custom scalar codecs
 * use a tiny plain-JSON cloner and ship 0 bytes of exotic built-in cloning logic.
 */

function defineOwnLeafProperty(target: object, key: PropertyKey, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function ownEnumerableKeys(value: object): readonly PropertyKey[] {
  const names = Object.keys(value);
  const symbols = Object.getOwnPropertySymbols(value).filter((sym) =>
    Object.prototype.propertyIsEnumerable.call(value, sym),
  );
  return symbols.length === 0 ? names : [...names, ...symbols];
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function sameLeafValue(
  left: unknown,
  right: unknown,
  seen = new WeakMap<object, object>(),
): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (seen.get(left) === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    seen.set(left, right);
    for (let index = 0; index < left.length; index += 1) {
      if (!sameLeafValue(left[index], right[index], seen)) {
        return false;
      }
    }
    return true;
  }
  if (Reflect.getPrototypeOf(left) !== Reflect.getPrototypeOf(right)) {
    return false;
  }
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  if (left instanceof RegExp && right instanceof RegExp) {
    return (
      left.source === right.source &&
      left.flags === right.flags &&
      left.lastIndex === right.lastIndex
    );
  }
  if (left instanceof ArrayBuffer && right instanceof ArrayBuffer) {
    return sameBytes(new Uint8Array(left), new Uint8Array(right));
  }
  if (ArrayBuffer.isView(left) && ArrayBuffer.isView(right)) {
    if (left.constructor !== right.constructor || left.byteLength !== right.byteLength) {
      return false;
    }
    return sameBytes(
      new Uint8Array(left.buffer, left.byteOffset, left.byteLength),
      new Uint8Array(right.buffer, right.byteOffset, right.byteLength),
    );
  }
  if (left instanceof Map && right instanceof Map) {
    if (left.size !== right.size) {
      return false;
    }
    seen.set(left, right);
    const rightIterator = right.entries();
    for (const [leftKey, leftValue] of left.entries()) {
      const next = rightIterator.next();
      if (
        next.done === true ||
        !sameLeafValue(leftKey, next.value[0], seen) ||
        !sameLeafValue(leftValue, next.value[1], seen)
      ) {
        return false;
      }
    }
    return true;
  }
  if (left instanceof Set && right instanceof Set) {
    if (left.size !== right.size) {
      return false;
    }
    seen.set(left, right);
    const rightIterator = right.values();
    for (const leftValue of left.values()) {
      const next = rightIterator.next();
      if (next.done === true || !sameLeafValue(leftValue, next.value, seen)) {
        return false;
      }
    }
    return true;
  }
  const keys = ownEnumerableKeys(left);
  if (keys.length !== ownEnumerableKeys(right).length) {
    return false;
  }
  seen.set(left, right);
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      sameLeafValue(Reflect.get(left, key), Reflect.get(right, key), seen),
  );
}

function cloneLeafValue(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const existing = seen.get(value);
  if (existing !== undefined) {
    return existing;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (let index = 0; index < value.length; index += 1) {
      out[index] = cloneLeafValue(value[index], seen);
    }
    return out;
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    const copy = new RegExp(value.source, value.flags);
    copy.lastIndex = value.lastIndex;
    return copy;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(value, out);
    for (const [k, v] of value.entries()) {
      out.set(cloneLeafValue(k, seen), cloneLeafValue(v, seen));
    }
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    seen.set(value, out);
    for (const entry of value.values()) {
      out.add(cloneLeafValue(entry, seen));
    }
    return out;
  }
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  if (ArrayBuffer.isView(value)) {
    const sliced = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (typeof value.constructor === 'function') {
      return Reflect.construct(value.constructor, [sliced]);
    }
    return new Uint8Array(sliced);
  }
  const proto = Reflect.getPrototypeOf(value);
  const out: object = proto === Object.prototype ? {} : Object.create(proto);
  seen.set(value, out);
  for (const key of ownEnumerableKeys(value)) {
    defineOwnLeafProperty(out, key, cloneLeafValue(Reflect.get(value, key), seen));
  }
  return out;
}

/** Defensively clones any opaque scalar leaf while reusing structurally identical previous values. */
export function copyRichLeaf(value: unknown, previous: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (previous !== undefined && previous !== value && sameLeafValue(previous, value)) {
    return previous;
  }
  return cloneLeafValue(value);
}
