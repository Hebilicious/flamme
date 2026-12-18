// @vitest-environment node
/**
 * `@flamme-graphql/local/server`: the receipt rule over a store whose transaction is the mutation's, the
 * extensions reader, the stable fingerprint and the refusals.
 */
import { describe, expect, it } from 'vitest';

import {
  IDEMPOTENCY_REFUSALS,
  createMemoryReceiptStore,
  fingerprintOf,
  readIdempotency,
  refusalOf,
  runIdempotent,
} from '@flamme-graphql/local/server';
import type {
  IdempotencyRequest,
  Receipt,
  ReceiptResult,
  ReceiptStore,
  RunIdempotentOptions,
} from '@flamme-graphql/local/server';

/** A request for `key`, sent for real, by the user `ash`. */
function request(overrides: Partial<IdempotencyRequest> = {}): IdempotencyRequest {
  return { key: 'k1', replayOnly: false, queuedFor: 'ash', ...overrides };
}

/** The options of one attempt against `store`, counting the runs in `runs`. */
function attempt(
  store: ReceiptStore<unknown>,
  runs: { count: number },
  overrides: Partial<RunIdempotentOptions<unknown, unknown>> = {},
): RunIdempotentOptions<unknown, unknown> {
  return {
    store,
    context: null,
    scope: 'ash',
    request: request(),
    fingerprint: 'f',
    execute: async (): Promise<ReceiptResult> => {
      runs.count += 1;
      return { data: { runs: runs.count } };
    },
    ...overrides,
  };
}

describe('runIdempotent', () => {
  it('runs a key once and answers the receipt after that', async () => {
    const store = createMemoryReceiptStore();
    const runs = { count: 0 };

    const first = await runIdempotent(attempt(store, runs));
    const second = await runIdempotent(attempt(store, runs));

    expect(first).toEqual({ kind: 'executed', result: { data: { runs: 1 } } });
    expect(second).toEqual({ kind: 'replayed', result: { data: { runs: 1 } } });
    expect(runs.count).toBe(1);
  });

  it('serializes two attempts of one key that arrive together', async () => {
    const store = createMemoryReceiptStore();
    const runs = { count: 0 };
    const slow = async (): Promise<ReceiptResult> => {
      runs.count += 1;
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      return { data: { runs: runs.count } };
    };

    const outcomes = await Promise.all([
      runIdempotent(attempt(store, runs, { execute: slow })),
      runIdempotent(attempt(store, runs, { execute: slow })),
    ]);

    expect(runs.count).toBe(1);
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['executed', 'replayed']);
  });

  it('keeps scopes apart, answers a replay miss without running, and refuses a reused key', async () => {
    const store = createMemoryReceiptStore();
    const runs = { count: 0 };

    expect(
      await runIdempotent(attempt(store, runs, { request: request({ replayOnly: true }) })),
    ).toEqual({
      kind: 'missing',
    });
    await runIdempotent(attempt(store, runs));
    await runIdempotent(
      attempt(store, runs, { scope: 'misty', request: request({ queuedFor: 'misty' }) }),
    );
    expect(runs.count).toBe(2);
    expect(await runIdempotent(attempt(store, runs, { fingerprint: 'g' }))).toEqual({
      kind: 'conflict',
    });
  });

  it('refuses an entry queued for another user before it opens a transaction', async () => {
    const opened: string[] = [];
    const store: ReceiptStore<unknown> = {
      transaction: async (context, scope, key, run) => {
        opened.push(`${scope}/${key}`);
        return createMemoryReceiptStore().transaction(context, scope, key, run);
      },
    };
    const runs = { count: 0 };

    const refused = await runIdempotent(
      attempt(store, runs, { scope: 'misty', request: request({ queuedFor: 'ash' }) }),
    );
    const unstamped = await runIdempotent(
      attempt(store, runs, { scope: 'misty', request: request({ queuedFor: null }) }),
    );

    expect(refused).toEqual({ kind: 'user' });
    expect(unstamped.kind).toBe('executed');
    expect(opened).toEqual(['misty/k1']);
  });

  it('runs the mutation with the transaction context and writes the receipt in that transaction', async () => {
    const committed = new Map<string, Receipt>();
    const log: string[] = [];
    const store: ReceiptStore<{ readonly db: string }, { readonly tx: string }> = {
      transaction: async (context, scope, key, run) => {
        log.push(`begin ${context.db}`);
        const staged = new Map<string, Receipt>();
        try {
          const result = await run({
            context: { tx: `${context.db}:${scope}:${key}` },
            read: async () => committed.get(key),
            write: async (receipt) => {
              log.push('write receipt');
              staged.set(key, receipt);
            },
          });
          for (const [id, receipt] of staged) {
            committed.set(id, receipt);
          }
          log.push('commit');
          return result;
        } catch (error) {
          log.push('rollback');
          throw error;
        }
      },
    };

    const outcome = await runIdempotent({
      store,
      context: { db: 'main' },
      scope: 'ash',
      request: request(),
      fingerprint: 'f',
      execute: async (context) => {
        log.push(`execute in ${context.tx}`);
        return { data: { ok: true } };
      },
    });
    await expect(
      runIdempotent({
        store,
        context: { db: 'main' },
        scope: 'ash',
        request: request({ key: 'k2' }),
        fingerprint: 'f',
        execute: async () => {
          throw new Error('constraint violated');
        },
      }),
    ).rejects.toThrow('constraint violated');

    expect(outcome.kind).toBe('executed');
    expect(log).toEqual([
      'begin main',
      'execute in main:ash:k1',
      'write receipt',
      'commit',
      'begin main',
      'rollback',
    ]);
    expect([...committed.keys()]).toEqual(['k1']);
  });

  it('rolls back a result without data, writes and all, so the next attempt runs from a clean state', async () => {
    const ledger: number[] = [];
    const receipts = new Map<string, Receipt>();
    const log: string[] = [];
    const store: ReceiptStore<null, { readonly writes: number[] }> = {
      transaction: async (_context, _scope, key, run) => {
        const writes: number[] = [];
        let staged: Receipt | undefined;
        try {
          const result = await run({
            context: { writes },
            read: async () => receipts.get(key),
            write: async (receipt) => {
              staged = receipt;
            },
          });
          ledger.push(...writes);
          if (staged !== undefined) {
            receipts.set(key, staged);
          }
          log.push('commit');
          return result;
        } catch (error) {
          log.push('rollback');
          throw error;
        }
      },
    };
    let failing = true;
    const pay = async (context: { readonly writes: number[] }): Promise<ReceiptResult> => {
      context.writes.push(-5);
      return failing
        ? { data: null, errors: [{ message: 'downstream failed after the write' }] }
        : { data: { paid: -5 } };
    };
    const options = {
      store,
      context: null,
      scope: 'ash',
      request: request(),
      fingerprint: 'f',
      execute: pay,
    };

    const first = await runIdempotent(options);
    expect(first).toEqual({
      kind: 'executed',
      result: { data: null, errors: [{ message: 'downstream failed after the write' }] },
    });
    expect(await runIdempotent({ ...options, request: request({ replayOnly: true }) })).toEqual({
      kind: 'missing',
    });
    failing = false;
    await runIdempotent(options);

    expect(ledger).toEqual([-5]);
    expect(log).toEqual(['rollback', 'commit', 'commit']);
  });

  it('keeps no receipt for a refusal that carries data, so the attempt after signing in runs', async () => {
    const store = createMemoryReceiptStore();
    const runs = { count: 0 };
    const refused = await runIdempotent(
      attempt(store, runs, {
        execute: async () => ({
          data: { toggleFavorite: null },
          errors: [{ message: 'not signed in', extensions: { code: 'UNAUTHENTICATED' } }],
        }),
      }),
    );
    const forbidden = await runIdempotent(
      attempt(store, runs, {
        execute: async () => ({
          data: { toggleFavorite: { id: 1 } },
          errors: [{ message: 'not yours', extensions: { code: 'FORBIDDEN' } }],
        }),
      }),
    );
    const signedIn = await runIdempotent(attempt(store, runs));

    expect(refused.kind).toBe('executed');
    expect(forbidden.kind).toBe('executed');
    expect(signedIn).toEqual({ kind: 'executed', result: { data: { runs: 1 } } });
    expect(runs.count).toBe(1);
  });

  it('releases the lock when an attempt throws', async () => {
    const store = createMemoryReceiptStore();
    const runs = { count: 0 };
    await expect(
      runIdempotent(
        attempt(store, runs, {
          execute: async () => {
            throw new Error('the database is gone');
          },
        }),
      ),
    ).rejects.toThrow('the database is gone');

    expect((await runIdempotent(attempt(store, runs))).kind).toBe('executed');
  });
});

describe('readIdempotency', () => {
  it('reads the key, the replay-only flag and the user, and nothing else', () => {
    expect(readIdempotency({ idempotencyKey: 'k' })).toEqual({
      key: 'k',
      replayOnly: false,
      queuedFor: null,
    });
    expect(readIdempotency({ idempotencyKey: 'k', replayOnly: true, queuedFor: 'ash' })).toEqual({
      key: 'k',
      replayOnly: true,
      queuedFor: 'ash',
    });
    expect(readIdempotency({ idempotencyKey: 'k', replayOnly: 'yes', queuedFor: '' })).toEqual({
      key: 'k',
      replayOnly: false,
      queuedFor: null,
    });
    expect(readIdempotency({ idempotencyKey: '' })).toBeNull();
    expect(readIdempotency({ idempotencyKey: 7 })).toBeNull();
    expect(readIdempotency(undefined)).toBeNull();
    expect(readIdempotency(['k'])).toBeNull();
  });
});

describe('fingerprintOf and refusalOf', () => {
  it('prints equal variables the same whatever their key order', () => {
    expect(fingerprintOf('mutation M', 'M', { a: 1, b: { c: [1, { d: 2, e: 3 }] } })).toBe(
      fingerprintOf('mutation M', 'M', { b: { c: [1, { e: 3, d: 2 }] }, a: 1 }),
    );
    expect(fingerprintOf('mutation M', undefined, undefined)).toBe(
      fingerprintOf('mutation M', null, {}),
    );
    expect(fingerprintOf('mutation M', 'M', { a: 1 })).not.toBe(
      fingerprintOf('mutation M', 'M', { a: 2 }),
    );
  });

  it('answers each refusal with its status and code', () => {
    expect(refusalOf('missing')).toMatchObject({
      status: 404,
      code: IDEMPOTENCY_REFUSALS.missing.code,
    });
    expect(refusalOf('conflict')).toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(refusalOf('user')).toMatchObject({ status: 409, code: 'QUEUED_FOR_ANOTHER_USER' });
  });
});
