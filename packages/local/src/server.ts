/**
 * `@flamme-graphql/local/server` — the server half of the local-first queue's delivery contract
 * (`apps/docs/content/offline.md`), framework-agnostic.
 *
 * A queued mutation arrives with `extensions.idempotencyKey`, the same on every attempt, and with
 * `extensions.queuedFor`, the user it was queued for. {@link runIdempotent} runs it at most once per
 * `(scope, key)`: the receipt of the result is written **in the same transaction** as the mutation's
 * own writes, a repeated key answers that receipt, a `replayOnly` attempt never runs the mutation,
 * and an entry queued for another user is refused before anything runs.
 *
 * The transaction is the application's: a {@link ReceiptStore} opens it, takes the per-key lock, and
 * hands the mutation a transaction-scoped context, so the receipt and the writes commit or roll back
 * together. {@link createMemoryReceiptStore} is the in-memory store for tests and examples.
 *
 * This entry imports no browser API, no `vue` and no GraphQL server; `@flamme-graphql/local/envelop` adapts
 * it to an envelop or GraphQL Yoga server.
 */
import {
  IDEMPOTENCY_KEY_EXTENSION,
  IDEMPOTENCY_REFUSALS,
  QUEUED_FOR_EXTENSION,
  REPLAY_ONLY_EXTENSION,
  isRecord,
} from './protocol.js';
import type { IdempotencyRefusal } from './protocol.js';

export {
  IDEMPOTENCY_KEY_EXTENSION,
  IDEMPOTENCY_REFUSALS,
  QUEUED_FOR_EXTENSION,
  REPLAY_ONLY_EXTENSION,
} from './protocol.js';
export type { IdempotencyRefusal } from './protocol.js';

/** The idempotency members of one request's `extensions`. */
export interface IdempotencyRequest {
  /** The queued entry's id. */
  readonly key: string;
  /** Answer from the receipt alone, never running the mutation. */
  readonly replayOnly: boolean;
  /** The user the entry was queued for, or `null` when the client sent none. */
  readonly queuedFor: string | null;
}

/** A GraphQL result, as it was sent to the client the first time. */
export interface ReceiptResult {
  readonly data?: unknown;
  readonly errors?: readonly unknown[];
}

/** One stored receipt: what the attempt was, and what it answered. */
export interface Receipt {
  /** The operation and variables the key was first used with ({@link fingerprintOf}). */
  readonly fingerprint: string;
  readonly result: ReceiptResult;
}

/** The view of one open transaction a {@link ReceiptStore} hands to {@link runIdempotent}. */
export interface ReceiptTransaction<TransactionContext> {
  /** The context the mutation runs with: its resolvers write through this transaction. */
  readonly context: TransactionContext;
  /** The receipt of this `(scope, key)`, if the mutation committed. */
  read(): Promise<Receipt | undefined>;
  /** Records the receipt, inside the same transaction as the mutation's writes. */
  write(receipt: Receipt): Promise<void>;
}

/**
 * Where receipts live: the application's database, behind its own transaction.
 *
 * `transaction` opens one transaction, serializes it with every other attempt of the same
 * `(scope, key)` across processes (a row lock or an advisory lock; a unique index alone is not
 * enough), runs `run`, and commits when it resolves or rolls back when it throws. It must rethrow
 * **the error `run` threw**, unchanged: {@link runIdempotent} rolls back a result without data by
 * throwing its own marker through the transaction, and a store that wraps or replaces the error
 * turns that rollback into a failed request. Receipts must not expire while an entry can still be
 * queued.
 */
export interface ReceiptStore<Context, TransactionContext = Context> {
  transaction<T>(
    context: Context,
    scope: string,
    key: string,
    run: (transaction: ReceiptTransaction<TransactionContext>) => Promise<T>,
  ): Promise<T>;
}

/** What one attempt amounts to. */
export type IdempotentOutcome =
  /** The mutation ran now, and its result is the receipt. */
  | { readonly kind: 'executed'; readonly result: ReceiptResult }
  /** The mutation ran before; this is its receipt, and nothing ran now. */
  | { readonly kind: 'replayed'; readonly result: ReceiptResult }
  /** A refusal: nothing ran. {@link IDEMPOTENCY_REFUSALS} has its status and code. */
  | { readonly kind: IdempotencyRefusal };

/** Everything one {@link runIdempotent} call needs. */
export interface RunIdempotentOptions<Context, TransactionContext> {
  readonly store: ReceiptStore<Context, TransactionContext>;
  /** The request's own context, handed to the store to open its transaction. */
  readonly context: Context;
  /**
   * The stable id of the user the request is authenticated as, never a session id: a new session
   * after a sign-in must still find the receipts of the writes the user made before it.
   */
  readonly scope: string;
  readonly request: IdempotencyRequest;
  /** The attempt's {@link fingerprintOf}, so a key reused for another mutation is refused. */
  readonly fingerprint: string;
  /**
   * Other fingerprints a stored receipt may carry for this same attempt, such as the one an earlier
   * version of the server computed differently; a receipt with any of them is replayed, not refused.
   */
  readonly acceptedFingerprints?: readonly string[];
  /** Runs the mutation with the transaction-scoped context. */
  execute(context: TransactionContext): Promise<ReceiptResult>;
}

/**
 * The idempotency members of a request's `extensions`, or `null` when it carries no key.
 *
 * `idempotencyKey` must be a non-empty string; `replayOnly` counts only when it is `true`, and
 * `queuedFor` only when it is a non-empty string.
 */
export function readIdempotency(extensions: unknown): IdempotencyRequest | null {
  if (!isRecord(extensions)) {
    return null;
  }
  const key = extensions[IDEMPOTENCY_KEY_EXTENSION];
  if (typeof key !== 'string' || key === '') {
    return null;
  }
  const queuedFor = extensions[QUEUED_FOR_EXTENSION];
  return {
    key,
    replayOnly: extensions[REPLAY_ONLY_EXTENSION] === true,
    queuedFor: typeof queuedFor === 'string' && queuedFor !== '' ? queuedFor : null,
  };
}

/** JSON with every object's keys sorted, so two equal values always print the same. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  }
  if (isRecord(value)) {
    const members = Object.keys(value)
      .toSorted()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** What an attempt is: the document, the operation and the variables, printed stably. */
export function fingerprintOf(
  document: string,
  operationName: string | null | undefined,
  variables: Readonly<Record<string, unknown>> | null | undefined,
): string {
  return stableJson([document, operationName ?? null, variables ?? {}]);
}

/** The error codes that refuse a request rather than fail it: signing in or a permission. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(['UNAUTHENTICATED', 'FORBIDDEN']);

/**
 * `true` for a result worth a receipt. Not one:
 *
 * - a result without `data`;
 * - a result with an error whose `extensions.code` is `UNAUTHENTICATED` or `FORBIDDEN`, even with
 *   `data` (a refused nullable field answers `{ data: { field: null }, errors }`): a receipt would
 *   replay the refusal to the attempt made after signing in, and the write would never run;
 * - a result whose root fields are all `null` while errors are present: nothing ran.
 */
function committable(result: ReceiptResult): boolean {
  const data = result.data;
  if (data === undefined || data === null) {
    return false;
  }
  const errors = result.errors ?? [];
  if (errors.length === 0) {
    return true;
  }
  const refused = errors.some((error) => {
    const extensions = isRecord(error) ? error['extensions'] : undefined;
    const code = isRecord(extensions) ? extensions['code'] : undefined;
    return typeof code === 'string' && REFUSAL_CODES.has(code);
  });
  if (refused) {
    return false;
  }
  return !isRecord(data) || Object.values(data).some((value) => value !== null);
}

/**
 * Thrown inside the store's transaction to roll back an attempt whose result carries no data; it
 * never leaves {@link runIdempotent}.
 */
class NothingCommitted extends Error {
  readonly result: ReceiptResult;

  constructor(result: ReceiptResult) {
    super('the mutation answered without data, so its transaction is rolled back');
    this.result = result;
  }
}

/**
 * Runs one attempt at most once per `(scope, key)`.
 *
 * - An entry queued for another user than `scope` is refused (`user`) before a transaction opens.
 * - Inside the store's transaction: a receipt answers `replayed`, or `conflict` when its
 *   fingerprint differs; with no receipt, a replay-only attempt answers `missing`, and any other
 *   runs the mutation and writes its receipt in the same transaction.
 * - A result that is not a success commits **nothing** ({@link committable}): the transaction is
 *   rolled back, the writes a resolver made before it failed included, and no receipt is written,
 *   so the next attempt runs the mutation again from a clean state instead of applying those writes
 *   a second time, or replaying a refusal forever.
 */
export async function runIdempotent<Context, TransactionContext>(
  options: RunIdempotentOptions<Context, TransactionContext>,
): Promise<IdempotentOutcome> {
  const { request, scope } = options;
  if (request.queuedFor !== null && request.queuedFor !== scope) {
    return { kind: 'user' };
  }
  try {
    return await options.store.transaction(
      options.context,
      scope,
      request.key,
      async (transaction): Promise<IdempotentOutcome> => {
        const receipt = await transaction.read();
        if (receipt !== undefined) {
          const same =
            receipt.fingerprint === options.fingerprint ||
            (options.acceptedFingerprints ?? []).includes(receipt.fingerprint);
          return same
            ? { kind: 'replayed', result: receipt.result }
            : { kind: 'conflict' };
        }
        if (request.replayOnly) {
          return { kind: 'missing' };
        }
        const result = await options.execute(transaction.context);
        if (!committable(result)) {
          throw new NothingCommitted(result);
        }
        await transaction.write({ fingerprint: options.fingerprint, result });
        return { kind: 'executed', result };
      },
    );
  } catch (error) {
    if (error instanceof NothingCommitted) {
      return { kind: 'executed', result: error.result };
    }
    throw error;
  }
}

/** The status, code and message a server answers a refusal with. */
export function refusalOf(kind: IdempotencyRefusal): {
  readonly status: number;
  readonly code: string;
  readonly message: string;
} {
  const messages: Readonly<Record<IdempotencyRefusal, string>> = {
    missing: 'No receipt exists for this idempotency key.',
    conflict: 'This idempotency key was used for a different mutation.',
    user: 'This mutation was queued for a different user.',
  };
  return { ...IDEMPOTENCY_REFUSALS[kind], message: messages[kind] };
}

/** The map key of one `(scope, key)` pair. */
function receiptId(scope: string, key: string): string {
  return JSON.stringify([scope, key]);
}

/**
 * An in-memory {@link ReceiptStore}: one `Map`, and a promise chain per key as the lock.
 *
 * For tests, examples and a single-process server whose state is itself in memory. The transaction
 * context is the request's own context, and nothing rolls back: a production store keeps the
 * receipts in the database the mutation writes to.
 */
export function createMemoryReceiptStore<Context>(): ReceiptStore<Context> {
  const receipts = new Map<string, Receipt>();
  const tails = new Map<string, Promise<unknown>>();
  return {
    async transaction<T>(
      context: Context,
      scope: string,
      key: string,
      run: (transaction: ReceiptTransaction<Context>) => Promise<T>,
    ): Promise<T> {
      const id = receiptId(scope, key);
      const previous = tails.get(id) ?? Promise.resolve();
      const attempt = (async (): Promise<T> => {
        await previous.catch(() => undefined);
        return run({
          context,
          read: async () => receipts.get(id),
          write: async (receipt) => {
            receipts.set(id, receipt);
          },
        });
      })();
      tails.set(id, attempt);
      try {
        return await attempt;
      } finally {
        if (tails.get(id) === attempt) {
          tails.delete(id);
        }
      }
    },
  };
}
