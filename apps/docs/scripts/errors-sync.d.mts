/**
 * Public TypeScript types for `scripts/errors-sync.mjs`.
 *
 * Mirrors `scripts/api-rows.d.mts` so `test/errors.test.ts` can invoke the exact same check that
 * the `docs-app:errors-sync` Moon task runs in CI.
 */

export interface ErrorsSyncCheck {
  readonly current: boolean;
  readonly checkedCodes: number;
  readonly extractedCodes: number;
  readonly issues: readonly string[];
}

export function checkErrorsSync(options?: { readonly repoRoot?: string }): ErrorsSyncCheck;

export const errorsDir: string;
