/**
 * `@flamme/effect` — the Effect-native way to use Flamme.
 *
 * A Flamme `Client` is provided as a `Context.Service` through a `Layer`; queries, mutations,
 * subscriptions and incremental delivery are `Effect`s and `Stream`s whose failures are the runtime
 * taxonomy as tagged errors, and whose interruption aborts the underlying request. `effect` is a
 * peer dependency: this package adds no dependency to `@flamme/runtime`.
 */

/* ------------------------------------------------------------------------------- the service */

export { Flamme, makeFlammeService } from './service.js';
export type { FlammeService } from './service.js';

/* ------------------------------------------------------------------------------------ wiring */

export { buildClient, clientLayer, flammeLayer } from './layer.js';
export type {
  ClientLayerOptions,
  FlammeConfig,
  FlammeEndpointConfig,
  FlammeTransportConfig,
} from './layer.js';

/* ------------------------------------------------------------------------------- the effects */

export { incremental, mutate, prefetch, query, subscribe } from './fns.js';
export type { FlammeMutationOptions, FlammeQueryOptions } from './operations.js';

/* ------------------------------------------------------------------------------------ errors */

export {
  FlammeCacheMissError,
  FlammeDisposedError,
  FlammeGraphQLError,
  FlammeGraphQLHttpError,
  FlammeHttpError,
  FlammeRuntimeFailure,
  FlammeSubscriptionError,
  FlammeTransportError,
  FlammeUnknownError,
  toFlammeError,
} from './errors.js';
export type { FlammeError, FlammeFailureContext } from './errors.js';

/* ------------------------------------------------------------------------------------ schema */

export { decodeResult, decodeVariables } from './schema.js';

/* ------------------------------------------------------------------------------------- server */

export { makeClientRuntime, makeRuntime } from './runtime.js';
