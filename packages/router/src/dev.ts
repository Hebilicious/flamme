/**
 * DEV-only non-secret route metadata helpers for `@flamme-graphql/router`.
 *
 * Every call site guards calls on a module-local `DEV` flag so Vite/Rolldown eliminates this
 * module to 0 bytes in production builds.
 */
import type { RouteLocation } from 'vue-router';

/**
 * Returns a non-secret route identifier (matched pattern path or route name) for causal traces.
 * Never reads `fullPath`, `path`, `params`, `query`, or `hash` so URL tokens cannot leak.
 */
export function routeCauseDetail(route: RouteLocation): string | undefined {
  const matchedPattern = route.matched.at(-1)?.path;
  if (matchedPattern !== undefined && matchedPattern.length > 0) {
    return matchedPattern;
  }
  return typeof route.name === 'string' && route.name.length > 0 ? route.name : undefined;
}
