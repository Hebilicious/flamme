/**
 * Developer-facing diagnostics (§12.1, §12.2).
 *
 * `DEV` is evaluated once at module load so production bundlers can eliminate warning sites;
 * `isProduction()` additionally re-checks `process.env.NODE_ENV` on each call.
 */
declare const process: { readonly env?: { readonly NODE_ENV?: string } };

/**
 * Compile-time foldable dev flag. Uses direct `import.meta.env.DEV` / `process.env.NODE_ENV`
 * comparisons (no optional chaining on `import.meta.env.DEV`) so Vite 7 (Rollup) and Vite 8
 * (Rolldown) statically fold `DEV` to `false` in production builds while remaining safe in
 * unbundled Node.js runtimes where `import.meta.env` is undefined.
 */
export const DEV: boolean =
  ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env !== undefined &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env!.DEV ===
      true) ||
  ((import.meta as ImportMeta & { readonly env?: { readonly PROD?: boolean } }).env?.PROD !==
    true &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env === undefined &&
    typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** True in a production bundle or a process running in production. */
export function isProduction(): boolean {
  return (
    !DEV ||
    (typeof process !== 'undefined' &&
      process.env !== undefined &&
      process.env.NODE_ENV === 'production')
  );
}

/** Logs one developer-facing warning outside production; a no-op in a production build. */
export function devWarn(message: string, hint?: string): void {
  if (!DEV || isProduction()) {
    return;
  }
  const carrier: ConsoleCarrier = globalThis;
  if (carrier.console === undefined) {
    return;
  }
  carrier.console.warn(hint === undefined ? message : `${message} ${hint}`);
}

interface ConsoleCarrier {
  readonly console?: { warn(message: string): void };
}
