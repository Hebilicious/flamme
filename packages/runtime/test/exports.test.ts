import { describe, expect, it } from 'vitest';

import * as runtime from '../src/index.js';

/**
 * The value half of the public surface (§2.1). Everything else this package exports is a type or a
 * contract declaration for a slice that implements it later, and is pinned by `types.test-d.ts`.
 *
 * The list is spelled out as `[name, value]` pairs rather than indexed off the namespace object so
 * a missing export is reported by name and a computed namespace reference never hides one.
 */
const VALUE_EXPORTS: readonly (readonly [name: string, value: unknown])[] = [
  ['Pending', runtime.Pending],
  ['PendingValue', runtime.PendingValue],
  ['isPending', runtime.isPending],
  ['isLoaded', runtime.isLoaded],
  ['fragmentKey', runtime.fragmentKey],
  ['isFragmentRef', runtime.isFragmentRef],
  ['hasFragment', runtime.hasFragment],
  ['FlammeRuntimeError', runtime.FlammeRuntimeError],
  ['NetworkError', runtime.NetworkError],
  ['HttpError', runtime.HttpError],
  ['GraphQLHttpError', runtime.GraphQLHttpError],
  ['SubscriptionTransportError', runtime.SubscriptionTransportError],
  ['MissingRecordError', runtime.MissingRecordError],
  ['MissingFragmentSpreadError', runtime.MissingFragmentSpreadError],
  ['UnknownListError', runtime.UnknownListError],
  ['UnknownPaginationError', runtime.UnknownPaginationError],
  ['SnapshotVersionMismatchError', runtime.SnapshotVersionMismatchError],
  ['ClientDisposedError', runtime.ClientDisposedError],
  ['MaskedFieldReadError', runtime.MaskedFieldReadError],
  ['FrozenSnapshotError', runtime.FrozenSnapshotError],
  ['REQUIRED_MISSING_TYPENAME', runtime.REQUIRED_MISSING_TYPENAME],
];

describe('@flamme/runtime exports', () => {
  it('exports every runtime value the spec lists', () => {
    for (const [name, value] of VALUE_EXPORTS) {
      expect(value, `missing export: ${name}`).toBeDefined();
    }
  });

  it('exports classes as constructors and the helpers as functions', () => {
    expect(typeof runtime.Pending).toBe('function');
    expect(typeof runtime.FlammeRuntimeError).toBe('function');
    expect(typeof runtime.isPending).toBe('function');
    expect(typeof runtime.isLoaded).toBe('function');
    expect(typeof runtime.isFragmentRef).toBe('function');
    expect(typeof runtime.hasFragment).toBe('function');
    expect(runtime.PendingValue).toBeInstanceOf(runtime.Pending);
    expect(runtime.fragmentKey).toBe(' $fragments');
    // the poison `__typename` an abstract `@required` parent reads as (a value that matches no
    // generated union branch, so an exhaustive switch falls through loudly)
    expect(runtime.REQUIRED_MISSING_TYPENAME).toBe("@required field missing; don't match this");
  });
});
