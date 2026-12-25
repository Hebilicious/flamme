/**
 * DEV-only build flag and non-secret route metadata helpers for `@flamme-graphql/router`.
 *
 * Vite replaces `import.meta.env?.DEV` with `false` in production builds so Rolldown folds `DEV`
 * to `false` and eliminates all causal tagging code to 0 bytes; non-Vite Node/Vitest runs fall
 * back to `process.env.NODE_ENV !== 'production'`.
 */
import type { RouteLocation } from 'vue-router';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

/** `true` in development and test runs; statically `false` in Vite production builds. */
export const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');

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
