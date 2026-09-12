/**
 * The app's client module (`spec/spec.md` §8.1).
 *
 * The transport is the only I/O the app owns: a POST of `{ query, variables, operationName }` to the
 * bundled fixture at `/graphql`. `createAppClient()` builds the per-app container (one client per
 * page load, per request on the server) with the cache-key map the compiler generated, so the
 * `houdini-vue.config.ts` key configuration is never duplicated at runtime.
 */
import {
  HttpError,
  type SerializedCache,
  type TransportFn,
  type TransportResponse,
} from '@houdini-vue/runtime';
import { createHoudini, type HoudiniApp } from '@houdini-vue/vue';
import { cacheKeys, defaultKeys } from '$houdini-vue';

/** The fixture endpoint `vite.config.ts` mounts from `server/handler.ts`. */
export const ENDPOINT = '/graphql';

/** A JSON body is a transport response when it is an object (all of its fields are optional). */
function isTransportResponse(value: unknown): value is TransportResponse {
  return typeof value === 'object' && value !== null;
}

/**
 * Builds the POST transport for one endpoint. The integration test reuses this exact function with
 * an absolute URL, so the code under test is the app's transport, not a test double.
 */
export function createTransport(endpoint: string): TransportFn {
  return async (request, signal) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: request.query,
        variables: request.variables,
        operationName: request.operationName,
      }),
      signal,
    });
    if (!response.ok) {
      throw new HttpError(
        `the fixture API answered ${response.status} for ${request.operationName}`,
        response.status,
        await response.text(),
      );
    }
    const body: unknown = await response.json();
    if (!isTransportResponse(body)) {
      throw new HttpError(
        `the fixture API answered a non-object body for ${request.operationName}`,
        response.status,
        JSON.stringify(body),
      );
    }
    return body;
  };
}

/** The app's transport: a POST to the fixture API at `/graphql`. */
export const transport: TransportFn = createTransport(ENDPOINT);

/** Options for {@link createAppClient}: tests replace the transport and never touch the network. */
export interface AppClientOptions {
  /** Transport override; defaults to {@link transport}. */
  readonly fetch?: TransportFn;
  /** A cache payload to hydrate synchronously before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
}

/**
 * Builds the app's Houdini container with the spec §8.1 entry point: `createHoudini` builds the
 * runtime's `createClient` inside its detached scope. Called once per page load (never at module
 * scope, §8.11) so the cache and its subscriptions cannot leak between requests or tests.
 */
export function createAppClient(options: AppClientOptions = {}): HoudiniApp {
  return createHoudini({
    fetch: options.fetch ?? transport,
    keys: cacheKeys,
    defaultKeys,
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
  });
}
