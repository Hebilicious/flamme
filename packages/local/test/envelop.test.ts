// @vitest-environment node
/**
 * `@flamme/local/envelop` in a real GraphQL Yoga server, driven by the local-first queue through the
 * real fetch transport: a lost response runs the mutation once, and every refusal reaches the client
 * with the HTTP status its handling depends on.
 */
import { createSchema, createYoga, type YogaInitialContext } from 'graphql-yoga';
import { describe, expect, it } from 'vitest';

import { createLocalFirst, memoryAdapter } from '@flamme/local';
import { useIdempotency } from '@flamme/local/envelop';
import { createMemoryReceiptStore, type ReceiptStore } from '@flamme/local/server';
import { createClient, createFetchTransport, type Artifact, type FetchLike } from '@flamme/runtime';

/** The mutation every test sends: it adds `by` to a counter and answers the new total. */
const BUMP = 'mutation Bump($by: Int!) { bump(by: $by) }';

/** The server's state, and what its resolvers saw. */
interface Counter {
  total: number;
  runs: number;
  /** Whether each run saw the transaction-scoped context. */
  readonly inTransaction: boolean[];
}

/** The context the resolvers get: Yoga's, plus the transaction marker the store adds. */
type BumpContext = YogaInitialContext & { readonly transaction?: string };

/** A Yoga server with the plugin, whose scope is the `x-user` header. */
function server(counter: Counter): {
  readonly fetch: FetchLike;
  post(body: Record<string, unknown>, user?: string): Promise<{ status: number; body: unknown }>;
} {
  const memory = createMemoryReceiptStore<YogaInitialContext>();
  const store: ReceiptStore<YogaInitialContext, BumpContext> = {
    transaction: (context, scope, key, run) =>
      memory.transaction(context, scope, key, (transaction) =>
        run({
          ...transaction,
          context: { ...transaction.context, transaction: `${scope}/${key}` },
        }),
      ),
  };
  const yoga = createYoga({
    logging: false,
    schema: createSchema<BumpContext>({
      typeDefs: 'type Query { total: Int! } type Mutation { bump(by: Int!): Int! }',
      resolvers: {
        Query: { total: () => counter.total },
        Mutation: {
          bump: (_source: unknown, args: { by: number }, context: BumpContext) => {
            counter.runs += 1;
            counter.total += args.by;
            counter.inTransaction.push(context.transaction !== undefined);
            return counter.total;
          },
        },
      },
    }),
    plugins: [
      useIdempotency<YogaInitialContext, BumpContext>({
        store,
        scope: (context) => context.request.headers.get('x-user') ?? 'anonymous',
      }),
    ],
  });
  const fetch: FetchLike = async (input, init) =>
    yoga.fetch(new URL(input, 'http://yoga.test'), init);
  return {
    fetch,
    async post(body, user = 'ash') {
      const response = await fetch('/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user': user },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

/** A fresh counter. */
function freshCounter(): Counter {
  return { total: 0, runs: 0, inTransaction: [] };
}

/** The `Bump` mutation's artifact, as the compiler would write it. */
function bumpArtifact(): Artifact<'mutation'> {
  return {
    name: 'Bump',
    kind: 'mutation',
    hash: 'bump-hash',
    raw: BUMP,
    rootType: 'Mutation',
    selection: {
      fields: { bump: { type: 'Int', modifiers: 'Int!', keyRaw: 'bump(by: $by)', visible: true } },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { by: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

describe('useIdempotency in GraphQL Yoga', () => {
  it('runs a mutation once when its response is lost, inside the store transaction', async () => {
    const state = freshCounter();
    const yoga = server(state);
    let drop = true;
    const fetch: FetchLike = async (input, init) => {
      const response = await yoga.fetch(input, init);
      if (drop) {
        drop = false;
        await response.text();
        throw new TypeError('fetch failed: the connection was reset');
      }
      return response;
    };
    const retries: (() => void)[] = [];
    const client = createClient({
      fetch: createFetchTransport({ url: '/graphql', fetch, headers: { 'x-user': 'ash' } }),
    });
    const local = createLocalFirst({
      client,
      adapter: memoryAdapter(),
      events: null,
      locks: null,
      online: () => true,
      schedule: (run) => {
        retries.push(run);
        return () => undefined;
      },
    });

    const outcome = await local.mutate(bumpArtifact(), { variables: { by: 2 } });
    expect(outcome.status).toBe('queued');
    expect(retries).toHaveLength(1);
    await local.flush();

    expect(state).toEqual({ total: 2, runs: 1, inTransaction: [true] });
    expect(local.status.pending).toBe(0);
    local.dispose();
    client.dispose();
  });

  it('answers a replay miss 404 without running, and the receipt after a commit', async () => {
    const state = freshCounter();
    const yoga = server(state);
    const replay = { idempotencyKey: 'k1', replayOnly: true };

    const missing = await yoga.post({ query: BUMP, variables: { by: 1 }, extensions: replay });
    expect(missing).toMatchObject({
      status: 404,
      body: { errors: [{ extensions: { code: 'IDEMPOTENCY_RECEIPT_NOT_FOUND' } }] },
    });
    expect(state.runs).toBe(0);

    const first = await yoga.post({
      query: BUMP,
      variables: { by: 1 },
      extensions: { idempotencyKey: 'k1' },
    });
    const replayed = await yoga.post({ query: BUMP, variables: { by: 1 }, extensions: replay });
    expect(first).toEqual({ status: 200, body: { data: { bump: 1 } } });
    expect(replayed).toEqual(first);
    expect(state.runs).toBe(1);
  });

  it('refuses a key reused with other variables with 422', async () => {
    const state = freshCounter();
    const yoga = server(state);
    await yoga.post({ query: BUMP, variables: { by: 1 }, extensions: { idempotencyKey: 'k2' } });

    const reused = await yoga.post({
      query: BUMP,
      variables: { by: 5 },
      extensions: { idempotencyKey: 'k2' },
    });

    expect(reused).toMatchObject({
      status: 422,
      body: { errors: [{ extensions: { code: 'IDEMPOTENCY_KEY_REUSED' } }] },
    });
    expect(state.runs).toBe(1);
  });

  it('refuses an entry queued for another user with 409, and keeps scopes apart', async () => {
    const state = freshCounter();
    const yoga = server(state);

    const refused = await yoga.post(
      { query: BUMP, variables: { by: 1 }, extensions: { idempotencyKey: 'k3', queuedFor: 'ash' } },
      'misty',
    );
    await yoga.post(
      { query: BUMP, variables: { by: 1 }, extensions: { idempotencyKey: 'k3' } },
      'ash',
    );
    await yoga.post(
      { query: BUMP, variables: { by: 1 }, extensions: { idempotencyKey: 'k3' } },
      'misty',
    );

    expect(refused).toMatchObject({
      status: 409,
      body: { errors: [{ extensions: { code: 'QUEUED_FOR_ANOTHER_USER' } }] },
    });
    expect(state.runs).toBe(2);
  });

  it('leaves queries and unkeyed mutations alone', async () => {
    const state = freshCounter();
    const yoga = server(state);

    await yoga.post({ query: BUMP, variables: { by: 1 } });
    await yoga.post({ query: BUMP, variables: { by: 1 } });
    const total = await yoga.post({
      query: 'query { total }',
      extensions: { idempotencyKey: 'k4' },
    });

    expect(total).toEqual({ status: 200, body: { data: { total: 2 } } });
    expect(state).toEqual({ total: 2, runs: 2, inTransaction: [false, false] });
  });
});
