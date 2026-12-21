/**
 * Developer-facing diagnostics (§12.1, §12.2).
 *
 * `DEV` is evaluated once at module load so production bundlers can eliminate warning sites;
 * `isProduction()` additionally re-checks `process.env.NODE_ENV` on each call.
 */
declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** Vite substitutes the build flag. Unbundled modules fall back to the host environment. */
export const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');

/** True in a production bundle or a process running in production. */
export function isProduction(): boolean {
  return !DEV || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'production');
}

/** Logs one developer-facing warning outside production; a no-op in a production build. */
export function devWarn(message: string, hint?: string): void {
  if (isProduction()) {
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
