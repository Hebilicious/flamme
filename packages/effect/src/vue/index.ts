/**
 * `@flamme/effect/vue` — the client side of the Effect integration.
 *
 * The package's main entry is server-shaped: queries, mutations and subscriptions as `Effect`s and
 * `Stream`s for a Node program. This entry is the other half. An app builds one atom client
 * ({@link createFlammeAtoms}) over its Flamme layer, installs it on the Vue app
 * ({@link flammeAtomsPlugin}), and reads documents with `useAtom` / `useAtomValue` from
 * `@effect/atom-vue`:
 *
 * ```ts
 * // main.ts — one client for the router's loaders and for the atoms
 * const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }))
 * const { router, dataLoader } = await createFlammeRouter({ client: atoms.client })
 * app.use(DataLoaderPlugin, dataLoader())
 * app.use(router)
 * app.use(flammeAtomsPlugin(atoms))
 * ```
 * ```vue
 * <!-- src/pages/[[id]].vue — the page declares `query Info` in +page.gql and reads it here -->
 * <script setup lang="ts">
 * import { useAtomValue } from '@effect/atom-vue'
 * import { usePageAtom, queryData, queryFetching } from '@flamme/effect/vue'
 *
 * const page = usePageAtom()
 * const data = useAtomValue(() => queryData(page()))
 * const fetching = useAtomValue(() => queryFetching(page()))
 * </script>
 * ```
 *
 * The atom the page reads is the query atom for the loader's artifact and the route's variables, so
 * it reads the cache entry the loader wrote during navigation: no second request, and a fragment
 * read through {@link fragmentReferenceOf} re-renders only its own component.
 */

/* --------------------------------------------------------------------------------- the runtime */

export { createFlammeAtoms, flammeAtomsKey, flammeAtomsPlugin, useFlammeAtoms } from './app.js';
export type { FlammeAtoms, FlammeAtomsOptions } from './app.js';

/* ------------------------------------------------------------------------------- the fragments */

export { fragmentReferenceOf } from './fragment.js';
export type { FragmentAtom } from './fragment.js';

/* ----------------------------------------------------------------------------- the page queries */

export { isPageQuerySource, pageSourceOf, usePageAtom } from './page.js';
export type { FlammePageRegistry, PageQuerySource } from './page.js';

/* --------------------------------------------------------------------------------- the queries */

export {
  queryData,
  queryErrors,
  queryFetching,
  queryPartial,
  queryResult,
  querySelect,
} from './query.js';
export type { QueryAtom, QueryAtomOptions } from './query.js';

/* ------------------------------------------------------------------------------- the mutations */

export { mutationError, mutationPending } from './mutation.js';
export type { MutationAtom, MutationInput } from './mutation.js';

/* --------------------------------------------------------------------------- the subscriptions */

export type { SubscriptionAtom } from './subscription.js';

/* -------------------------------------------------------------------------- the error surface */

export type { FlammeError } from '../errors.js';
