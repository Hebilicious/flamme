// @vitest-environment node
/**
 * `@flamme-graphql/local/envelop` in a real GraphQL Yoga server, driven by the local-first queue through the
 * real fetch transport: a lost response runs the mutation once, and every refusal reaches the client
 * with the HTTP status its handling depends on.
 */
import { GraphQLError, parse, print } from 'graphql';
import { createSchema, createYoga, type YogaInitialContext } from 'graphql-yoga';
import { describe, expect, it } from 'vitest';

import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';
import { useIdempotency } from '@flamme-graphql/local/envelop';
import {
  createMemoryReceiptStore,
  fingerprintOf,
  readIdempotency,
  runIdempotent,
  type Receipt,
  type ReceiptStore,
} from '@flamme-graphql/local/server';
import {
  createClient,
  createFetchTransport,
  type Artifact,
  type FetchLike,
} from '@flamme-graphql/runtime';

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

/**
 * A Yoga server with the plugin, whose scope is the `x-user` header. `receipts` is the store's
 * memory, shared with a test that writes a receipt the way an earlier server version did.
 */
function server(
  counter: Counter,
  receipts: ReceiptStore<null> = createMemoryReceiptStore<null>(),
): {
  readonly fetch: FetchLike;
  post(body: Record<string, unknown>, user?: string): Promise<{ status: number; body: unknown }>;
} {
  const store: ReceiptStore<YogaInitialContext, BumpContext> = {
    transaction: (context, scope, key, run) =>
      receipts.transaction(null, scope, key, (transaction) =>
        run({
          ...transaction,
          context: { ...context, transaction: `${scope}/${key}` },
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

  it('sends a first attempt and its retry with the same marshalled variables, so the receipt matches', async () => {
    const state = freshCounter();
    const yoga = server(state);
    const sent: unknown[] = [];
    let drop = true;
    const fetch: FetchLike = async (input, init) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      sent.push(
        typeof body === 'object' && body !== null ? Reflect.get(body, 'variables') : undefined,
      );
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
    const standIn: Artifact<'mutation'> = {
      ...bumpArtifact(),
      raw: 'mutation Bump($step__or_Step_by: Int = 3) { bump(by: $step__or_Step_by) }',
      selection: {
        fields: {
          bump: {
            type: 'Int',
            modifiers: 'Int!',
            keyRaw: 'bump(by: $step__or_Step_by)',
            visible: true,
          },
        },
      },
      stripVariables: ['step'],
      input: {
        fields: { step: 'Int' },
        types: {},
        defaults: { step__or_Step_by: 3 },
        runtimeScalars: {},
        derived: { step__or_Step_by: 'step' },
      },
    };

    await local.mutate(standIn, { variables: { step: 4, undeclared: true } });
    await local.flush();

    expect(sent).toEqual([{ step__or_Step_by: 4 }, { step__or_Step_by: 4 }]);
    expect(state).toEqual({ total: 4, runs: 1, inTransaction: [true] });
    expect(local.queue).toEqual([]);
    local.dispose();
    client.dispose();
  });

  it('gives an earlier release’s raw variables and today’s marshalled ones one fingerprint', async () => {
    const state = freshCounter();
    const yoga = server(state);
    const query = 'mutation Bump($by: Int! = 3) { bump(by: $by) }';
    const key = { idempotencyKey: 'k-upgrade' };

    const earlier = await yoga.post({ query, variables: { undeclared: 'x' }, extensions: key });
    const today = await yoga.post({ query, variables: { by: 3 }, extensions: key });

    expect(earlier).toEqual({ status: 200, body: { data: { bump: 3 } } });
    expect(today).toEqual(earlier);
    expect(state.runs).toBe(1);
  });

  it('replays a receipt an earlier server stored over the raw variables of a client that relied on a default', async () => {
    const state = freshCounter();
    const receipts = createMemoryReceiptStore<null>();
    const yoga = server(state, receipts);
    const query = 'mutation Bump($by: Int! = 3) { bump(by: $by) }';
    const sent: unknown[] = [];
    const earlierOutcomes: string[] = [];
    let first = true;
    const fetch: FetchLike = async (input, init) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const extensions: unknown =
        typeof body === 'object' && body !== null ? Reflect.get(body, 'extensions') : null;
      sent.push(
        typeof body === 'object' && body !== null ? Reflect.get(body, 'variables') : undefined,
      );
      if (first) {
        first = false;
        const request = readIdempotency(extensions);
        if (request === null) {
          throw new Error('the queued write carries no idempotency key');
        }
        const earlier = await runIdempotent({
          store: receipts,
          context: null,
          scope: 'ash',
          request,
          fingerprint: fingerprintOf(print(parse(query)), 'Bump', {}),
          execute: async () => {
            state.runs += 1;
            state.total += 3;
            return { data: { bump: state.total } };
          },
        });
        earlierOutcomes.push(earlier.kind);
        throw new TypeError('fetch failed: the connection was reset');
      }
      return yoga.fetch(input, init);
    };
    const client = createClient({
      fetch: createFetchTransport({ url: '/graphql', fetch, headers: { 'x-user': 'ash' } }),
    });
    const local = createLocalFirst({
      client,
      adapter: memoryAdapter(),
      events: null,
      locks: null,
      online: () => true,
      schedule: () => () => undefined,
    });
    const confirmed: unknown[] = [];
    local.subscribe((event) => {
      if (event.type === 'confirmed') {
        confirmed.push(event.payload.data);
      }
    });
    const artifact: Artifact<'mutation'> = {
      ...bumpArtifact(),
      raw: query,
      input: { fields: { by: 'Int!' }, types: {}, defaults: { by: 3 }, runtimeScalars: {} },
    };

    await local.mutate(artifact, { variables: {} });
    await local.flush();

    expect(earlierOutcomes).toEqual(['executed']);
    expect(sent).toEqual([{ by: 3 }, { by: 3 }]);
    expect(state.runs).toBe(1);
    expect(confirmed).toEqual([{ bump: 3 }]);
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
      body: { extensions: { code: 'IDEMPOTENCY_RECEIPT_NOT_FOUND' } },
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
      body: { extensions: { code: 'IDEMPOTENCY_KEY_REUSED' } },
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
      body: { extensions: { code: 'QUEUED_FOR_ANOTHER_USER' } },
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

/** A database-like store: writes are buffered per transaction, and receipts are stored as JSON. */
interface Ledger {
  readonly entries: number[];
  readonly receipts: Map<string, string>;
  readonly log: string[];
}

/** The context a ledger resolver writes through: the open transaction's buffer. */
type LedgerContext = YogaInitialContext & { readonly buffer: number[] };

/** The ledger's store: commit applies the buffer and the receipt, a throw discards both. */
function ledgerStore(ledger: Ledger): ReceiptStore<YogaInitialContext, LedgerContext> {
  return {
    async transaction(context, scope, key, run) {
      const id = JSON.stringify([scope, key]);
      const buffer: number[] = [];
      let staged: string | undefined;
      try {
        const result = await run({
          context: Object.assign(Object.create(null), context, { buffer }),
          read: async () => {
            const raw = ledger.receipts.get(id);
            if (raw === undefined) {
              return undefined;
            }
            const receipt: Receipt = JSON.parse(raw);
            return receipt;
          },
          write: async (receipt) => {
            staged = JSON.stringify(receipt);
          },
        });
        ledger.entries.push(...buffer);
        if (staged !== undefined) {
          ledger.receipts.set(id, staged);
        }
        ledger.log.push('commit');
        return result;
      } catch (error) {
        ledger.log.push('rollback');
        throw error;
      }
    },
  };
}

/** A Yoga server over the ledger. `pay` writes, then fails for a negative amount. */
function ledgerServer(ledger: Ledger) {
  const yoga = createYoga({
    logging: false,
    schema: createSchema<LedgerContext>({
      typeDefs:
        'type Query { total: Int! } type Mutation { pay(amount: Int!): Int! payMaybe(amount: Int!): Int }',
      resolvers: {
        Query: { total: () => ledger.entries.length },
        Mutation: {
          pay: (_source: unknown, args: { amount: number }, context: LedgerContext) => {
            context.buffer.push(args.amount);
            if (args.amount < 0) {
              throw new Error('downstream failed after the write');
            }
            return args.amount;
          },
          payMaybe: (_source: unknown, args: { amount: number }, context: LedgerContext) => {
            context.buffer.push(args.amount);
            throw new GraphQLError('partial failure', { extensions: { code: 'PARTIAL' } });
          },
        },
      },
    }),
    plugins: [
      useIdempotency<YogaInitialContext, LedgerContext>({
        store: ledgerStore(ledger),
        scope: () => 'ash',
      }),
    ],
  });
  return async (body: Record<string, unknown>): Promise<{ status: number; body: unknown }> => {
    const response = await yoga.fetch('http://yoga.test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
}

describe('useIdempotency over a transactional store', () => {
  it('rolls back the writes of a mutation that failed after writing, so a resend applies them once', async () => {
    const ledger: Ledger = { entries: [], receipts: new Map(), log: [] };
    const post = ledgerServer(ledger);
    const query = 'mutation P($a: Int!) { pay(amount: $a) }';

    const first = await post({ query, variables: { a: -5 }, extensions: { idempotencyKey: 'k' } });
    const replay = await post({
      query,
      variables: { a: -5 },
      extensions: { idempotencyKey: 'k', replayOnly: true },
    });

    expect(first.status).toBe(200);
    expect(replay.status).toBe(404);
    expect(ledger.entries).toEqual([]);
    expect(ledger.log[0]).toBe('rollback');
  });

  it('replays a receipt read back from JSON with its errors intact', async () => {
    const ledger: Ledger = { entries: [], receipts: new Map(), log: [] };
    const post = ledgerServer(ledger);
    const query = 'mutation P($a: Int!) { paid: pay(amount: $a) payMaybe(amount: $a) }';

    const first = await post({ query, variables: { a: 1 }, extensions: { idempotencyKey: 'k' } });
    const replayed = await post({
      query,
      variables: { a: 1 },
      extensions: { idempotencyKey: 'k' },
    });

    expect(first.body).toMatchObject({
      data: { paid: 1, payMaybe: null },
      errors: [{ message: 'partial failure', path: ['payMaybe'], extensions: { code: 'PARTIAL' } }],
    });
    expect(replayed).toEqual(first);
    expect(ledger.entries).toEqual([1, 1]);
  });

  it('keeps no receipt for a result whose root fields are all null, so nothing is replayed', async () => {
    const ledger: Ledger = { entries: [], receipts: new Map(), log: [] };
    const post = ledgerServer(ledger);
    const query = 'mutation P($a: Int!) { payMaybe(amount: $a) }';

    await post({ query, variables: { a: 1 }, extensions: { idempotencyKey: 'k' } });
    await post({ query, variables: { a: 1 }, extensions: { idempotencyKey: 'k' } });

    expect(ledger.entries).toEqual([]);
    expect(ledger.log).toEqual(['rollback', 'rollback']);
    expect(ledger.receipts.size).toBe(0);
  });
});

describe('a refusal’s status', () => {
  it('is on the result itself, where a server reads it without checking the error’s class', async () => {
    const plugin = useIdempotency<Record<string, unknown>>({
      store: createMemoryReceiptStore(),
      scope: () => 'misty',
      extensions: () => ({ idempotencyKey: 'k', queuedFor: 'ash' }),
    });
    type Payload = Parameters<NonNullable<typeof plugin.onExecute>>[0];
    const captured: { execute?: Payload['executeFn'] } = {};
    const payload: Payload = {
      args: { schema: null, document: parse('mutation { pay(amount: 1) }'), contextValue: {} },
      context: {},
      executeFn: async () => ({ data: { pay: 1 } }),
      setExecuteFn: (next) => {
        captured.execute = next;
      },
      setResultAndStopExecution: () => undefined,
      extendContext: () => undefined,
    };
    await plugin.onExecute?.(payload);
    const result: unknown = await captured.execute?.({
      schema: null,
      document: parse('mutation { pay(amount: 1) }'),
      contextValue: {},
    });

    expect(result).toMatchObject({
      extensions: { code: 'QUEUED_FOR_ANOTHER_USER', http: { status: 409 } },
    });
  });
});
