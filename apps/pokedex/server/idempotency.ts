/**
 * The reference server half of `@flamme/local`'s idempotency contract (`apps/docs/content/offline.md`).
 *
 * A queued mutation arrives with `extensions.idempotencyKey`, the same on every attempt. The server
 * keeps a **receipt** `(scope, key) → result` written together with the mutation's own writes, and
 * answers a key it already holds with that receipt instead of running the mutation again. A request
 * that also carries `extensions.replayOnly` never runs the mutation: it gets the receipt, or a 404
 * when there is none, which tells the client the mutation never committed.
 *
 * {@link runIdempotent} is the whole rule, over a {@link ReceiptStore}. The fixture's store is a
 * `Map` with a promise chain per key, because the fixture's state is in memory and one process
 * serves it. A production store keeps the receipts in the database, writes the receipt in the
 * transaction that runs the resolvers, and takes the per-key lock across processes (a row lock or an
 * advisory lock on `(scope, key)`); a unique index alone does not serialize two attempts that both
 * find no receipt.
 */

/** A GraphQL result, as it was sent to the client the first time. */
export interface ReceiptResult {
  readonly data?: unknown;
  readonly errors?: readonly unknown[];
}

/** One stored receipt: what the attempt was, and what it answered. */
export interface Receipt {
  /** The operation and variables the key was first used with; a reuse with others is refused. */
  readonly fingerprint: string;
  readonly result: ReceiptResult;
}

/** Where receipts live, and the lock that serializes the attempts sharing one key. */
export interface ReceiptStore {
  /** Runs `body` while no other attempt of `(scope, key)` runs. */
  withLock<T>(scope: string, key: string, body: () => Promise<T>): Promise<T>;
  /** The receipt of `(scope, key)`, if the mutation committed. */
  read(scope: string, key: string): Receipt | undefined;
  /** Records the receipt; called in the same transaction as the mutation's writes. */
  write(scope: string, key: string, receipt: Receipt): void;
}

/** One idempotent attempt, as the request carried it. */
export interface IdempotentRequest {
  /**
   * Whose key this is: the stable id of the authenticated user, never a session id. Keys never
   * cross scopes, and a session id would change on sign-in and hide a committed write's receipt.
   */
  readonly scope: string;
  readonly key: string;
  /** Answer from the receipt alone, never running the mutation. */
  readonly replayOnly: boolean;
  /** The operation and variables, so a key reused for a different mutation is refused. */
  readonly fingerprint: string;
}

/** What the server answers for one attempt. */
export type IdempotentOutcome =
  /** The mutation ran now, or ran before and this is its receipt. HTTP 200. */
  | { readonly kind: 'result'; readonly result: ReceiptResult; readonly replayed: boolean }
  /** A replay-only attempt found no receipt: nothing committed and nothing ran. HTTP 404. */
  | { readonly kind: 'missing' }
  /** The key was first used with another operation or other variables. HTTP 422. */
  | { readonly kind: 'conflict' };

/**
 * Runs one attempt under its key's lock: the receipt when there is one, `missing` for a replay-only
 * attempt without one, and otherwise the mutation, whose committed result becomes the receipt.
 *
 * A result without `data` is not recorded: an execution error rolls the transaction back, so there
 * is nothing to replay, and the next attempt runs the mutation again.
 */
export function runIdempotent(
  store: ReceiptStore,
  request: IdempotentRequest,
  execute: () => Promise<ReceiptResult>,
): Promise<IdempotentOutcome> {
  return store.withLock(request.scope, request.key, async (): Promise<IdempotentOutcome> => {
    const receipt = store.read(request.scope, request.key);
    if (receipt !== undefined) {
      return receipt.fingerprint === request.fingerprint
        ? { kind: 'result', result: receipt.result, replayed: true }
        : { kind: 'conflict' };
    }
    if (request.replayOnly) {
      return { kind: 'missing' };
    }
    const result = await execute();
    if (result.data !== undefined && result.data !== null) {
      store.write(request.scope, request.key, { fingerprint: request.fingerprint, result });
    }
    return { kind: 'result', result, replayed: false };
  });
}

/** The map key of one `(scope, key)` pair. */
function id(scope: string, key: string): string {
  return JSON.stringify([scope, key]);
}

/** The in-memory {@link ReceiptStore} the fixture server uses: one process, one `Map`. */
export function createMemoryReceiptStore(): ReceiptStore {
  const receipts = new Map<string, Receipt>();
  const tails = new Map<string, Promise<unknown>>();
  return {
    async withLock<T>(scope: string, key: string, body: () => Promise<T>): Promise<T> {
      const name = id(scope, key);
      const previous = tails.get(name) ?? Promise.resolve();
      const run = (async (): Promise<T> => {
        await previous.catch(() => undefined);
        return body();
      })();
      tails.set(name, run);
      try {
        return await run;
      } finally {
        if (tails.get(name) === run) {
          tails.delete(name);
        }
      }
    },
    read(scope: string, key: string): Receipt | undefined {
      return receipts.get(id(scope, key));
    },
    write(scope: string, key: string, receipt: Receipt): void {
      receipts.set(id(scope, key), receipt);
    },
  };
}

/**
 * The idempotency members of a request's `extensions`, or `null` when it carries no key.
 *
 * `idempotencyKey` must be a non-empty string; `replayOnly` is honoured only when it is `true`.
 */
export function readIdempotency(
  extensions: unknown,
): { readonly key: string; readonly replayOnly: boolean } | null {
  if (typeof extensions !== 'object' || extensions === null || Array.isArray(extensions)) {
    return null;
  }
  const key: unknown = Reflect.get(extensions, 'idempotencyKey');
  if (typeof key !== 'string' || key === '') {
    return null;
  }
  return { key, replayOnly: Reflect.get(extensions, 'replayOnly') === true };
}
