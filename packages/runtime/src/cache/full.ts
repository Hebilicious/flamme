/**
 * Backward-compatible `Cache` constructor carrying full default capabilities unless pruned at
 * compile time or overridden via `CacheConfig.capabilities`.
 */
import type { CacheConfig } from '../cache.js';
import { withDefaultCacheCapabilities } from '../default-capabilities.js';
import { CoreCache } from './index.js';

/** The normalized cache with full default capabilities for direct `new Cache(config)` callers. */
export class Cache extends CoreCache {
  constructor(config: CacheConfig = {}, clock?: () => number) {
    super(withDefaultCacheCapabilities(config), clock);
  }

  static override [Symbol.hasInstance](instance: unknown): boolean {
    return this === Cache
      ? instance instanceof CoreCache
      : Function.prototype[Symbol.hasInstance].call(this, instance);
  }
}
