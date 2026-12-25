/**
 * DEV-only build flag for `@flamme-graphql/router`.
 *
 * Vite replaces `import.meta.env?.DEV` with `false` in production builds so Rolldown folds `DEV`
 * to `false` and eliminates all causal tagging code to 0 bytes; non-Vite Node/Vitest runs fall
 * back to `process.env.NODE_ENV !== 'production'`.
 */
declare const process: { readonly env?: { readonly NODE_ENV?: string } };

/** `true` in development and test runs; statically `false` in Vite production builds. */
export const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env['NODE_ENV'] !== 'production');
