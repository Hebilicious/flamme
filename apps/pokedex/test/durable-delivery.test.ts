// @vitest-environment node
/**
 * End to end: `@flamme-graphql/local`'s queue against the fixture server over real HTTP, with the response
 * of a committed mutation lost on the way back.
 *
 * The server is the fixture handler (`server/handler.ts`) with its receipt store; the client is a
 * real `createFetchTransport` whose `fetch` drops one answer after the server has sent it, which is
 * the failure an offline queue cannot tell from "the request never arrived". `context.writes` counts
 * the resolver runs, and it has to move by exactly one.
 */
import { createServer, type Server } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createLocalFirst,
  memoryAdapter,
  type LocalAdapter,
  type LocalFirst,
} from '@flamme-graphql/local';
import {
  createClient,
  createFetchTransport,
  type Artifact,
  type Client,
  type FieldSpec,
} from '@flamme-graphql/runtime';

import { createContext, type PokedexContext } from '../server/context.js';
import { createGraphqlHandler } from '../server/handler.js';

/** A non-null leaf field of the species record. */
function leaf(type: string, keyRaw: string): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true };
}

/** `mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }`. */
function toggleFavoriteArtifact(): Artifact<'mutation'> {
  return {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: 'durable-delivery-toggle-favorite',
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }',
    rootType: 'Mutation',
    selection: {
      fields: {
        toggleFavorite: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput',
          keyRaw: 'toggleFavorite(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              species: {
                type: 'Species',
                modifiers: 'Species',
                keyRaw: 'species',
                nullable: true,
                visible: true,
                selection: {
                  fields: { id: leaf('Int', 'id'), favorite: leaf('Boolean', 'favorite') },
                },
              },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

/** Narrows a parsed request body. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The fixture server on a throwaway port. */
interface Fixture {
  readonly context: PokedexContext;
  readonly endpoint: string;
  /** Makes the next answer reach the server's socket and then never reach the client. */
  dropNextResponse: boolean;
  /** Every request body the client sent, in order. */
  readonly bodies: Record<string, unknown>[];
  tab(adapter: LocalAdapter, user?: string): Tab;
  close(): Promise<void>;
}

/** One page load: a client, a store, and the retries it scheduled. */
interface Tab {
  readonly client: Client;
  readonly local: LocalFirst;
  /** Takes the scheduled retry and runs the flush its timer would run. */
  fireRetry(): Promise<void>;
  dispose(): void;
}

const opened: Fixture[] = [];

/** Starts the fixture server and returns a factory for page loads against it. */
async function startFixture(): Promise<Fixture> {
  const context = createContext();
  const handler = createGraphqlHandler({ context });
  const server: Server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected the test server to listen on a TCP port');
  }
  const fixture: Fixture = {
    context,
    endpoint: `http://127.0.0.1:${address.port}/graphql`,
    dropNextResponse: false,
    bodies: [],
    tab(adapter: LocalAdapter, user?: string): Tab {
      const retries: (() => void)[] = [];
      const fetch = async (input: string, init: RequestInit): Promise<Response> => {
        const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        if (isRecord(body)) {
          fixture.bodies.push(body);
        }
        const response = await globalThis.fetch(input, init);
        await response.clone().text();
        if (fixture.dropNextResponse) {
          fixture.dropNextResponse = false;
          throw new TypeError('fetch failed: the connection was reset');
        }
        return response;
      };
      const client = createClient({
        fetch: createFetchTransport({ url: fixture.endpoint, fetch }),
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
      });
      const local = createLocalFirst({
        client,
        adapter,
        events: null,
        locks: null,
        online: () => true,
        ...(user === undefined ? {} : { user }),
        schedule: (run) => {
          retries.push(run);
          return () => undefined;
        },
      });
      return {
        client,
        local,
        async fireRetry(): Promise<void> {
          if (retries.shift() === undefined) {
            throw new Error('no retry was scheduled');
          }
          await local.flush();
        },
        dispose(): void {
          local.dispose();
          client.dispose();
        },
      };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
  opened.push(fixture);
  return fixture;
}

/** The idempotency extensions of every request the client sent. */
function extensionsOf(fixture: Fixture): unknown[] {
  return fixture.bodies.map((body) => body['extensions']);
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((fixture) => fixture.close()));
});

describe('a mutation whose response is lost', () => {
  it('is answered from the receipt on the retry, and the server counter moves by exactly one', async () => {
    const fixture = await startFixture();
    const tab = fixture.tab(memoryAdapter());
    fixture.dropNextResponse = true;

    const outcome = await tab.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(outcome.status).toBe('queued');
    expect(fixture.context.writes).toBe(1);

    await tab.fireRetry();

    expect(fixture.context.writes).toBe(1);
    expect([...fixture.context.favorites]).toEqual([1]);
    expect(tab.local.status.pending).toBe(0);
    expect(tab.local.status.error).toBeNull();
    expect(extensionsOf(fixture)).toEqual([
      { idempotencyKey: outcome.id },
      { idempotencyKey: outcome.id },
    ]);
    tab.dispose();
  });

  it('is recovered with replayOnly after the page that sent it is gone', async () => {
    const fixture = await startFixture();
    const adapter = memoryAdapter();
    const crashed = fixture.tab(adapter);
    fixture.dropNextResponse = true;
    const outcome = await crashed.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    crashed.dispose();

    const reloaded = fixture.tab(adapter);
    await reloaded.local.restore();

    expect(extensionsOf(fixture)).toEqual([
      { idempotencyKey: outcome.id },
      { idempotencyKey: outcome.id, replayOnly: true },
    ]);
    expect(fixture.context.writes).toBe(1);
    expect([...fixture.context.favorites]).toEqual([1]);
    expect(reloaded.local.status.pending).toBe(0);
    reloaded.dispose();
  });
});

describe('a write queued for another user', () => {
  it('is refused by the server without running, and parked on the client', async () => {
    const fixture = await startFixture();
    const tab = fixture.tab(memoryAdapter(), 'misty');

    const outcome = await tab.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('parked');
    expect(tab.local.status.error).toMatchObject({ kind: 'user', status: 409 });
    expect(fixture.context.writes).toBe(0);
    expect(extensionsOf(fixture)).toEqual([{ idempotencyKey: outcome.id, queuedFor: 'misty' }]);
    tab.dispose();
  });

  it('runs when it was queued for the user the request is authenticated as', async () => {
    const fixture = await startFixture();
    const tab = fixture.tab(memoryAdapter(), 'fixture-user');

    const outcome = await tab.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('confirmed');
    expect(fixture.context.writes).toBe(1);
    tab.dispose();
  });
});
