/**
 * `@flamme-graphql/router/codegen` — the filesystem route **generator** (REQ-1, REQ-2, REQ-6).
 *
 * This entry is Node-side build tooling, not runtime: it walks the pages tree, plans the route table
 * and renders the module `$flamme/routes` (and the shim `@flamme-graphql/router/auto` imports to install it).
 * `@flamme-graphql/vite` is its only consumer inside the repo; it is a separate entry from
 * `@flamme-graphql/router/auto` because the generated module imports *that* entry from the browser bundle,
 * and a browser bundle must not pull in the compiler.
 *
 * ```ts
 * import { planRoutes, emitRoutesModule, emitRoutesShim } from '@flamme-graphql/router/codegen'
 * ```
 */

import { emitNuxtPagesModule } from './nuxt-module.js';
import type { RouteComposition } from './compose-documents.js';
import { emitRoutesModule, type EmittedRoutes } from './routes-module.js';
import type { RoutePlan } from './routes-plan.js';

export { planRoutes, resolveRoutingConfig } from './routes-plan.js';
export type {
  PlannedLoader,
  PlannedRoute,
  PlanRoutesInput,
  ResolvedRoutingConfig,
  RoutePlan,
  RouteWarning,
} from './routes-plan.js';
export { RECORDS_DIRECTORY, emitRoutesModule } from './routes-module.js';
export { PAGES_DIRECTORY } from './nuxt-module.js';
export { PAGE_META_KEY } from './page-key.js';
export type { EmittedRoutes, RecordModule, RouteImport } from './routes-module.js';
export { planComposition } from './compose-documents.js';
export type {
  ComposedDocumentSource,
  ComposedRecord,
  PlanCompositionInput,
  RouteComposition,
} from './compose-documents.js';
export { emitNuxtRoutesShim, emitRoutesShim } from './routes-shim.js';

/**
 * The generated modules of one plan, whichever convention planned it: the route table and its
 * record modules for Flamme's own pages, the page loader modules and their registry for a Nuxt
 * pages directory.
 */
export function emitPlanModules(plan: RoutePlan, composition?: RouteComposition): EmittedRoutes {
  return plan.convention === 'nuxt'
    ? emitNuxtPagesModule(plan, composition)
    : emitRoutesModule(plan, composition);
}
