/**
 * The wire names the local-first queue and a receipt-keeping server agree on.
 *
 * One module for both sides, so the store that sends a key and `@flamme-graphql/local/server` that reads it
 * can never drift apart. Nothing here touches a browser or Node API: the server entry imports it.
 */

/** `true` for a plain object (not `null`, not an array): the shape every payload check starts from. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `extensions` member that carries a queued entry's id, the same on every attempt. */
export const IDEMPOTENCY_KEY_EXTENSION = 'idempotencyKey';

/** The `extensions` member that asks for the receipt alone, never running the mutation. */
export const REPLAY_ONLY_EXTENSION = 'replayOnly';

/** The `extensions` member that names the user an entry was queued for. */
export const QUEUED_FOR_EXTENSION = 'queuedFor';

/** The `extensions.code` of each refusal, next to the HTTP status it is sent with. */
export const IDEMPOTENCY_REFUSALS = {
  /** A replay-only attempt found no receipt: the mutation never committed. */
  missing: { status: 404, code: 'IDEMPOTENCY_RECEIPT_NOT_FOUND' },
  /** The key was first used with another operation or other variables. */
  conflict: { status: 422, code: 'IDEMPOTENCY_KEY_REUSED' },
  /** The entry was queued for a different user than the one the request is authenticated as. */
  user: { status: 409, code: 'QUEUED_FOR_ANOTHER_USER' },
} as const;

/** The refusals a receipt-keeping server answers with, by outcome. */
export type IdempotencyRefusal = keyof typeof IDEMPOTENCY_REFUSALS;
