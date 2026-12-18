/**
 * The app's two transports and its client container.
 *
 * One transport per endpoint, and one container that holds both clients: each gets its own cache, its
 * own keys and its own endpoint, and nothing is shared but the app. The keys are the **generated**
 * ones (`$flamme/shop` and `$flamme/cms` each export the `cacheKeys`/`defaultKeys` their schema
 * resolved), so `flamme.config.ts`'s per-client `types` are never restated at runtime.
 *
 * `createFlamme<ClientName>` types the record against the generated client names: a client the
 * config declares and the runtime forgets is a compile error here, and a name the config never
 * declared has no key.
 */
import { HttpError, type TransportFn, type TransportResponse } from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';

import { cacheKeys as cmsCacheKeys, defaultKeys as cmsDefaultKeys } from '$flamme/cms';
import type { ClientName } from '$flamme/clients';
import { cacheKeys as shopCacheKeys, defaultKeys as shopDefaultKeys } from '$flamme/shop';

/** The shop endpoint `vite.config.ts` mounts from `server/shop.ts`. */
const SHOP_ENDPOINT = '/graphql/shop';

/** The CMS endpoint `vite.config.ts` mounts from `server/cms.ts`. */
const CMS_ENDPOINT = '/graphql/cms';

/** A JSON body is a transport response when it is an object (all of its fields are optional). */
function isTransportResponse(value: unknown): value is TransportResponse {
  return typeof value === 'object' && value !== null;
}

/**
 * The POST transport for one endpoint: `{ query, variables, operationName }` in, the endpoint's JSON
 * out. A non-2xx answer is an `HttpError` carrying the status and the body, so a failed read reports
 * what the endpoint said.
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
        `the ${endpoint} endpoint answered ${response.status} for ${request.operationName}`,
        response.status,
        await response.text(),
      );
    }
    const body: unknown = await response.json();
    if (!isTransportResponse(body)) {
      throw new HttpError(
        `the ${endpoint} endpoint answered a non-object body for ${request.operationName}`,
        response.status,
        JSON.stringify(body),
      );
    }
    return body;
  };
}

/** The shop's transport: a POST to `/graphql/shop`. */
export const shopTransport: TransportFn = createTransport(SHOP_ENDPOINT);

/** The CMS's transport: a POST to `/graphql/cms`. */
export const cmsTransport: TransportFn = createTransport(CMS_ENDPOINT);

/** Options for {@link createStorefrontClient}: tests replace the transports and never touch a socket. */
export interface StorefrontClientOptions {
  /** Transport override for the shop client; defaults to {@link shopTransport}. */
  readonly shop?: TransportFn;
  /** Transport override for the cms client; defaults to {@link cmsTransport}. */
  readonly cms?: TransportFn;
}

/**
 * Builds the app's container: one client per endpoint. Called once per page load, never at module
 * scope, so two mounts cannot share a cache.
 *
 * No `local` here: this example is about two clients, and a durable store per client would only add a
 * second axis. `ready` still waits for every client (there is simply nothing to restore), which is
 * the gate `src/main.ts` awaits before the router is built.
 */
export function createStorefrontClient(options: StorefrontClientOptions = {}): FlammeApp {
  return createFlamme<ClientName>({
    clients: {
      shop: {
        fetch: options.shop ?? shopTransport,
        keys: shopCacheKeys,
        defaultKeys: shopDefaultKeys,
      },
      cms: {
        fetch: options.cms ?? cmsTransport,
        keys: cmsCacheKeys,
        defaultKeys: cmsDefaultKeys,
      },
    },
  });
}
