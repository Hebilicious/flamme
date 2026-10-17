/**
 * The reference idempotency rule and the fixture handler that applies it: a mutation key runs once,
 * a repeated key answers the receipt, a replay-only request never runs, and a key reused for another
 * mutation is refused.
 */
import { createServer } from 'node:http';

import { describe, expect, it } from 'vitest';

import { createContext, type PokedexContext } from '../context.js';
import { createGraphqlHandler } from '../handler.js';
import {
  createMemoryReceiptStore,
  readIdempotency,
  runIdempotent,
  type ReceiptResult,
} from '../idempotency.js';

const TOGGLE = 'mutation Toggle($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }';

/** One running fixture server and the context its resolvers write. */
interface Fixture {
  readonly context: PokedexContext;
  post(body: Record<string, unknown>): Promise<{ status: number; body: unknown }>;
  close(): Promise<void>;
}

/** Starts the fixture handler on a throwaway port. */
async function startFixture(): Promise<Fixture> {
  const context = createContext();
  const handler = createGraphqlHandler({ context });
  const server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected the test server to listen on a TCP port');
  }
  const endpoint = `http://127.0.0.1:${address.port}/graphql`;
  return {
    context,
    async post(body) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** A toggle request with the given extensions. */
function toggle(extensions: Record<string, unknown>, id = 1): Record<string, unknown> {
  return { query: TOGGLE, variables: { id }, extensions };
}

describe('runIdempotent', () => {
  it('runs a key once and answers the receipt after that', async () => {
    const store = createMemoryReceiptStore();
    let runs = 0;
    const execute = async (): Promise<ReceiptResult> => {
      runs += 1;
      return { data: { runs } };
    };
    const request = { scope: 'ash', key: 'k1', replayOnly: false, fingerprint: 'f' };

    const first = await runIdempotent(store, request, execute);
    const second = await runIdempotent(store, request, execute);

    expect(first).toEqual({ kind: 'result', result: { data: { runs: 1 } }, replayed: false });
    expect(second).toEqual({ kind: 'result', result: { data: { runs: 1 } }, replayed: true });
    expect(runs).toBe(1);
  });

  it('serializes two attempts of one key that arrive together', async () => {
    const store = createMemoryReceiptStore();
    let runs = 0;
    const execute = async (): Promise<ReceiptResult> => {
      runs += 1;
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      return { data: { runs } };
    };
    const request = { scope: 'ash', key: 'k1', replayOnly: false, fingerprint: 'f' };

    const outcomes = await Promise.all([
      runIdempotent(store, request, execute),
      runIdempotent(store, request, execute),
    ]);

    expect(runs).toBe(1);
    expect(outcomes.map((outcome) => outcome.kind === 'result' && outcome.replayed)).toEqual([
      false,
      true,
    ]);
  });

  it('keeps scopes apart, answers a replay-only miss without running, and refuses a reused key', async () => {
    const store = createMemoryReceiptStore();
    let runs = 0;
    const execute = async (): Promise<ReceiptResult> => {
      runs += 1;
      return { data: { runs } };
    };

    expect(
      await runIdempotent(
        store,
        { scope: 'ash', key: 'k', replayOnly: true, fingerprint: 'f' },
        execute,
      ),
    ).toEqual({ kind: 'missing' });
    await runIdempotent(
      store,
      { scope: 'ash', key: 'k', replayOnly: false, fingerprint: 'f' },
      execute,
    );
    await runIdempotent(
      store,
      { scope: 'misty', key: 'k', replayOnly: false, fingerprint: 'f' },
      execute,
    );
    expect(runs).toBe(2);
    expect(
      await runIdempotent(
        store,
        { scope: 'ash', key: 'k', replayOnly: false, fingerprint: 'g' },
        execute,
      ),
    ).toEqual({ kind: 'conflict' });
  });

  it('records no receipt for a result without data, so the next attempt runs again', async () => {
    const store = createMemoryReceiptStore();
    let runs = 0;
    const execute = async (): Promise<ReceiptResult> => {
      runs += 1;
      return runs === 1 ? { data: null, errors: [{ message: 'rolled back' }] } : { data: { runs } };
    };
    const request = { scope: 'ash', key: 'k', replayOnly: false, fingerprint: 'f' };

    await runIdempotent(store, request, execute);
    const second = await runIdempotent(store, request, execute);

    expect(runs).toBe(2);
    expect(second).toEqual({ kind: 'result', result: { data: { runs: 2 } }, replayed: false });
  });

  it('releases the lock when an attempt throws', async () => {
    const store = createMemoryReceiptStore();
    const request = { scope: 'ash', key: 'k', replayOnly: false, fingerprint: 'f' };
    await expect(
      runIdempotent(store, request, async () => {
        throw new Error('the database is gone');
      }),
    ).rejects.toThrow('the database is gone');

    const retried = await runIdempotent(store, request, async () => ({ data: { ok: true } }));
    expect(retried.kind).toBe('result');
  });
});

describe('readIdempotency', () => {
  it('reads a key and the replay-only flag, and nothing else', () => {
    expect(readIdempotency({ idempotencyKey: 'k' })).toEqual({ key: 'k', replayOnly: false });
    expect(readIdempotency({ idempotencyKey: 'k', replayOnly: true })).toEqual({
      key: 'k',
      replayOnly: true,
    });
    expect(readIdempotency({ idempotencyKey: 'k', replayOnly: 'yes' })?.replayOnly).toBe(false);
    expect(readIdempotency({ idempotencyKey: '' })).toBeNull();
    expect(readIdempotency({ idempotencyKey: 7 })).toBeNull();
    expect(readIdempotency(undefined)).toBeNull();
    expect(readIdempotency(['k'])).toBeNull();
  });
});

describe('the fixture handler', () => {
  it('runs a keyed mutation once, however many times the key arrives', async () => {
    const fixture = await startFixture();
    try {
      const first = await fixture.post(toggle({ idempotencyKey: 'entry-1' }));
      const second = await fixture.post(toggle({ idempotencyKey: 'entry-1' }));

      expect(first).toEqual({
        status: 200,
        body: { data: { toggleFavorite: { species: { id: 1, favorite: true } } } },
      });
      expect(second).toEqual(first);
      expect(fixture.context.writes).toBe(1);
      expect([...fixture.context.favorites]).toEqual([1]);
    } finally {
      await fixture.close();
    }
  });

  it('answers a replay-only request from the receipt, or 404 without running', async () => {
    const fixture = await startFixture();
    try {
      const missing = await fixture.post(toggle({ idempotencyKey: 'entry-2', replayOnly: true }));
      expect(missing.status).toBe(404);
      expect(fixture.context.writes).toBe(0);

      await fixture.post(toggle({ idempotencyKey: 'entry-2' }));
      const replayed = await fixture.post(toggle({ idempotencyKey: 'entry-2', replayOnly: true }));
      expect(replayed.status).toBe(200);
      expect(fixture.context.writes).toBe(1);
    } finally {
      await fixture.close();
    }
  });

  it('refuses a key reused with other variables, and ignores keys on queries and unkeyed mutations', async () => {
    const fixture = await startFixture();
    try {
      await fixture.post(toggle({ idempotencyKey: 'entry-3' }));
      const reused = await fixture.post(toggle({ idempotencyKey: 'entry-3' }, 2));
      expect(reused.status).toBe(422);

      await fixture.post(toggle({}));
      await fixture.post(toggle({}));
      const query = await fixture.post({
        query: 'query { speciesCount }',
        extensions: { idempotencyKey: 'entry-3' },
      });
      expect(query).toEqual({ status: 200, body: { data: { speciesCount: 1025 } } });
      expect(fixture.context.writes).toBe(3);
    } finally {
      await fixture.close();
    }
  });
});
