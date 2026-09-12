/**
 * `vue-router`'s stable entry points, re-exported for the auto layer.
 *
 * The adapter keeps every `vue-router/experimental` import in `./loader.js` (spec §2.2 rule 5). This
 * module is the matching seam for the *stable* surface the auto entry needs, so `./auto.js` names one
 * module instead of three, and a test can see exactly which vue-router bindings the generated-router
 * factory touches.
 */

export { createMemoryHistory, createRouter, createWebHistory, useRoute } from 'vue-router';
export type { RouteLocationNormalizedLoaded, RouteRecordRaw, Router, RouterHistory } from 'vue-router';
