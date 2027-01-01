/**
 * Backward-compatible `Client` constructor and `createClient` factory carrying full default
 * capabilities unless pruned at compile time or overridden via `ClientConfig.capabilities`.
 */
import { CoreClient, type ClientConfig } from './client.js';
import { withDefaultRuntimeCapabilities } from './default-capabilities.js';

/** The client: the cache, the plugin list and the §5.6 in-flight table (one per app or SSR request). */
export class Client extends CoreClient {
  constructor(config: ClientConfig) {
    super(withDefaultRuntimeCapabilities(config));
  }

  static override [Symbol.hasInstance](instance: unknown): boolean {
    return this === Client
      ? instance instanceof CoreClient
      : Function.prototype[Symbol.hasInstance].call(this, instance);
  }
}

/** The constructor function equivalent; this is what the Vue plugin calls. */
export function createClient(config: ClientConfig): Client {
  return new CoreClient(withDefaultRuntimeCapabilities(config));
}
