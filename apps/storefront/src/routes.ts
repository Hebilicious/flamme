/**
 * The app's router: `createFlammeRouter` over the generated route table, bound to the app's clients.
 *
 * There is no route table here and no loader list: `flamme()`/`flamme generate` writes both from
 * `src/pages/**`. What this module adds is the **registry**: a multi-client app hands the router its
 * clients by name, and each generated loader resolves the client its own document was compiled for
 * (`Artifact.client`). One navigation over a chain that touches two clients therefore runs one
 * request per client, in parallel, with no call site naming either.
 */
import { createFlammeRouter, type FlammeRouter } from '@flamme-graphql/router/auto';
import type { Client } from '@flamme-graphql/runtime';
import type { RouterHistory } from 'vue-router';

import type { ClientName } from '$flamme/clients';

export { createFlammeRouter };
export type { FlammeRouter };

/** Options for {@link createStorefrontRouter}. */
export interface StorefrontRouterOptions {
  /** The app's clients, by generated name (`flamme.clients` from `src/client.ts`). */
  readonly clients: Readonly<Record<string, Client>>;
  /** The client a name-less lookup returns. Default `'shop'`, the first declared client. */
  readonly defaultClient?: ClientName;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
}

/** The app's router, as `src/main.ts` and the test helper build it. */
export async function createStorefrontRouter(
  options: StorefrontRouterOptions,
): Promise<FlammeRouter> {
  return createFlammeRouter({
    clients: options.clients,
    defaultClient: options.defaultClient ?? 'shop',
    ...(options.history === undefined ? {} : { history: options.history }),
  });
}
