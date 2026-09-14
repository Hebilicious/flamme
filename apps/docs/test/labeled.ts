/**
 * `expect`, with the item's own label in the failure message.
 *
 * Vitest's `expect(actual, message)` form is rejected by the repository's `vitest/valid-expect` rule,
 * so an assertion over a list of things (pages, proofs) wraps itself in this instead: the label is
 * prefixed onto whatever the failed assertion threw, which is the difference between "expected 0 to be
 * greater than 200" and "local-first: expected 0 to be greater than 200".
 */
export function labeled(label: string, check: () => void): void {
  try {
    check();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label}: ${message}`, { cause: error });
  }
}
