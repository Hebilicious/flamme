/**
 * The fixture handler applies `@flamme-graphql/local/server`: a mutation key runs once, a repeated key
 * answers the receipt, a replay-only request never runs, a key reused for another mutation is
 * refused, and so is an entry queued for another user.
 */
import { createServer } from 'node:http';

import { describe, expect, it } from 'vitest';

import { createContext, type PokedexContext } from '../context.js';
import { createGraphqlHandler } from '../handler.js';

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

  it('refuses an entry queued for another user with 409 and the code the client parks on', async () => {
    const fixture = await startFixture();
    try {
      const refused = await fixture.post(toggle({ idempotencyKey: 'entry-4', queuedFor: 'misty' }));
      expect(refused).toEqual({
        status: 409,
        body: {
          errors: [
            {
              message: 'This mutation was queued for a different user.',
              extensions: { code: 'QUEUED_FOR_ANOTHER_USER' },
            },
          ],
        },
      });
      const own = await fixture.post(
        toggle({ idempotencyKey: 'entry-5', queuedFor: 'fixture-user' }),
      );
      expect(own.status).toBe(200);
      expect(fixture.context.writes).toBe(1);
    } finally {
      await fixture.close();
    }
  });

  it('applies the receipt rule to a keyed mutation with @defer, even when the client accepts multipart', async () => {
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
    const deferred =
      'mutation Toggle($id: Int!) { toggleFavorite(id: $id) { ... @defer { species { id favorite } } } }';
    const send = async (extensions: Record<string, unknown>): Promise<number> => {
      const response = await fetch(`http://127.0.0.1:${address.port}/graphql`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'multipart/mixed; deferSpec=20220824, application/json',
        },
        body: JSON.stringify({ query: deferred, variables: { id: 1 }, extensions }),
      });
      await response.text();
      return response.status;
    };
    try {
      expect(await send({ idempotencyKey: 'd1', replayOnly: true })).toBe(404);
      expect(await send({ idempotencyKey: 'd1', queuedFor: 'someone-else' })).toBe(409);
      expect(await send({ idempotencyKey: 'd1' })).toBe(200);
      expect(await send({ idempotencyKey: 'd1' })).toBe(200);
      expect(context.writes).toBe(1);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
});
