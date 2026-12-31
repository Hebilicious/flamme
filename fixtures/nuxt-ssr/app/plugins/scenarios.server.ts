/**
 * Server scenarios the fixture's tests drive, in the shapes a real app produces them:
 *
 * - every request's Flamme client is recorded (`shared/client-ledger.ts`), so a test can check that
 *   each one was disposed however its request ended;
 * - an `app:rendered` hook registered after `@flamme-graphql/nuxt` reads `CatalogSize` from
 *   `nuxtApp.$flamme` (mirroring request-logging/telemetry plugins) so premature disposal fails
 *   SSR with `ClientDisposedError (FLM4006)`;
 * - `?status=<code>` fails the request from a plugin with `createError`, the way an app's auth
 *   plugin answers 401.
 */
import { isClientDisposed } from '@flamme-graphql/runtime';

import CatalogSize from '../documents/CatalogSize.gql';

import { clientLedger } from '#shared/client-ledger';

export default defineNuxtPlugin({
  name: 'scenarios',
  dependsOn: ['flamme'],
  setup(nuxtApp) {
    const client = nuxtApp.$flamme;
    clientLedger().push(() => isClientDisposed(client));
    nuxtApp.hook('app:rendered', () => {
      const read = client.readQuery(CatalogSize, {});
      nuxtApp.payload['flamme:renderedRead'] = read.data?.catalogSize ?? null;
    });
    const status = useRequestURL().searchParams.get('status');
    if (status !== null) {
      throw createError({ statusCode: Number(status), statusMessage: 'Scenario' });
    }
  },
});
