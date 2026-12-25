/**
 * The client slice's additions to the package surface (§2.1): every value the spec names is a real
 * export, and every plugin is a factory.
 */
import { describe, expect, it } from 'vitest';

import * as runtime from '../../src/index.js';

const VALUE_EXPORTS: readonly (readonly [name: string, value: unknown])[] = [
  ['Client', runtime.Client],
  ['createClient', runtime.createClient],
  ['DocumentStore', runtime.DocumentStore],
  ['createQueryLifecycle', runtime.createQueryLifecycle],
  ['DefaultQueryLifecycle', runtime.DefaultQueryLifecycle],
  ['cachePlugin', runtime.cachePlugin],
  ['fetchPlugin', runtime.fetchPlugin],
  ['queryPlugin', runtime.queryPlugin],
  ['fragmentPlugin', runtime.fragmentPlugin],
  ['mutationPlugin', runtime.mutationPlugin],
  ['subscriptionPlugin', runtime.subscriptionPlugin],
  ['throwOnError', runtime.throwOnError],
  ['defaultPlugins', runtime.defaultPlugins],
  ['marshalInputs', runtime.marshalInputs],
  ['createFetchTransport', runtime.createFetchTransport],
  ['createSubscriptionRouter', runtime.createSubscriptionRouter],
  ['CACHE_MISS', runtime.CACHE_MISS],
];

const INTERNAL_EXCLUDED = [
  'DisposalStack',
  'RequestRegistry',
  'runPipeline',
  'isLoadingFrame',
  'markLoadingFrame',
  'LOADING_FRAME',
];

describe('the client slice exports every public value', () => {
  it('exports public values defined and keeps internal helpers private', () => {
    for (const [name, value] of VALUE_EXPORTS) {
      expect(value, `missing export: ${name}`).toBeDefined();
    }
    for (const name of INTERNAL_EXCLUDED) {
      expect(name in runtime, `internal export leaked: ${name}`).toBe(false);
    }
  });

  it('exports the plugins as factories', () => {
    for (const factory of [
      runtime.cachePlugin,
      runtime.fetchPlugin,
      runtime.queryPlugin,
      runtime.fragmentPlugin,
      runtime.mutationPlugin,
      runtime.subscriptionPlugin,
      runtime.throwOnError,
    ]) {
      const plugin = factory();
      expect(typeof plugin.name).toBe('string');
      expect(plugin.name.length).toBeGreaterThan(0);
      expect(plugin.cleanup === undefined || typeof plugin.cleanup === 'function').toBe(true);
      expect(factory()).not.toBe(plugin);
    }
  });

  it('places the seven default plugins in the §5.2 order', () => {
    const names = runtime.defaultPlugins('query').map((plugin) => plugin.name);
    expect(names).toEqual(['cachePlugin', 'fetchPlugin', 'queryPlugin', 'throwOnError']);
    expect(runtime.defaultPlugins('mutation').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'mutationPlugin',
      'throwOnError',
    ]);
    expect(runtime.defaultPlugins('subscription').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'subscriptionPlugin',
      'throwOnError',
    ]);
    expect(runtime.defaultPlugins('fragment').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'fragmentPlugin',
      'throwOnError',
    ]);
  });

  it('keeps the CacheMiss marker frozen and shaped like a GraphQL response error', () => {
    expect(Object.isFrozen(runtime.CACHE_MISS)).toBe(true);
    expect(runtime.CACHE_MISS.message).toBe('CacheMiss');
  });
});
