/**
 * The remaining public surface of the client slice: the fragment store path, the HTTP transport's
 * failure modes, dedupe variants, `invalidate`, `set`, a custom lifecycle and the rollback a
 * teardown performs on an open optimistic layer.
 */
import { reactive, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { clientRequests } from '../../src/client.js';
import { devWarn, isProduction } from '../../src/dev.js';
import {
  Client,
  createClient,
  createFetchTransport,
  createFragmentRef,
  createQueryLifecycle,
  defaultPlugins,
  type FragmentReference,
  GraphQLHttpError,
  HttpError,
  isClientDisposed,
  isPending,
  marshalInputs,
  pluginsFor,
  stableStringify,
  type QueryLifecycle,
  type QueryLifecycleOptions,
  type QueryResult,
  type TransportResponse,
  type Variables,
} from '../../src/index.js';
import { requestKey } from '../../src/requests.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  ROOT,
  SPECIES_1,
  favoritesArtifact,
  favoritesPayload,
  infoArtifact,
  infoPayload,
  infoSelection,
  spriteInfoArtifact,
  toggleFavoriteArtifact,
  togglePayload,
  type InfoData,
  type SpeciesData,
} from './fixture.js';
import { favoriteIds, recordOf } from './support.js';

/** The initial value of a captured transport callback, before the transport hands one over. */
function noop(): void {}

/** A lifecycle replacement with no network path and no `setResult` (a custom factory, §5.8). */
function stubLifecycle<TData>(options: QueryLifecycleOptions<TData>): QueryLifecycle<TData> {
  const result: QueryResult<TData> = {
    data: null,
    errors: null,
    fetching: false,
    partial: false,
    stale: false,
    source: null,
    variables: null,
    extensions: null,
    hasNext: false,
    deferred: {},
  };
  return {
    result,
    snapshot: options.artifact.name,
    subscribe: () => () => {},
    fetch: () => Promise.resolve(result),
    invalidate: () => {},
    dispose: () => {},
  };
}

function subject(): { client: Client; mock: ReturnType<typeof createMockTransport> } {
  const mock = createMockTransport();
  const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  return { client, mock };
}

function waitForSpeciesName(
  store: { subscribe(run: (result: QueryResult<InfoData>) => void): () => void },
  expected: string,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let stop: (() => void) | undefined;
    let settled = false;
    stop = store.subscribe((result) => {
      if (!result.fetching && result.data?.species?.name === expected) {
        settled = true;
        stop?.();
        resolve();
      }
    });
    if (settled) {
      stop();
    }
  });
}

const reference = { parent: SPECIES_1, variables: {} };

describe('the fragment store path (§5.2 fragmentPlugin)', () => {
  it('installs a parent-keyed subscription and follows every update', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    const document = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    document.subscribe(() => {});
    await document.send({ variables: INFO_VARIABLES });

    const fragment = client.observe<SpeciesData>({
      artifact: spriteInfoArtifact(),
      variables: {},
      reference,
    });
    const seen: (SpeciesData | null)[] = [];
    fragment.subscribe((result) => seen.push(result.data));
    await flush();

    expect(fragment.state.data?.name).toBe('Bulbasaur');
    expect(client.cache.subscriptions.size).toBe(2);

    client.cache.write({
      selection: spriteInfoArtifact().selection,
      parent: SPECIES_1,
      data: {
        __typename: 'Species',
        id: 1,
        name: 'Bulbasaur',
        sprites: { __typename: 'SpeciesSprites', front: 'new.png', back: 'old.png' },
      },
      variables: {},
    });
    client.flushNow();

    expect(seen.at(-1)?.name).toBe('Bulbasaur');
    const sprites = recordOf(fragment.state.data?.['sprites']);
    expect(sprites?.['front']).toBe('new.png');
  });

  it('warns and installs nothing for a fragment store with no reference (FLM4002)', async () => {
    const { client } = subject();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      const fragment = client.observe<SpeciesData>({
        artifact: spriteInfoArtifact(),
        variables: {},
      });
      fragment.subscribe(() => {});
      await flush();
      expect(client.cache.subscriptions.size).toBe(0);
      expect(warnings.join('\n')).toContain('FLM4002');
    } finally {
      console.warn = original;
    }
  });
});

describe('createFetchTransport (§12.1)', () => {
  it('uses the global fetch when none is injected', async () => {
    const original = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (input: RequestInfo | URL) => {
      seen.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return Promise.resolve(new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }));
    };
    try {
      const transport = createFetchTransport({ url: 'http://fixture.test/graphql' });
      const response = await transport(
        {
          query: 'query Info { x }',
          operationName: 'Info',
          hash: 'h',
          variables: {},
          artifact: infoArtifact(),
        },
        new AbortController().signal,
      );
      expect(response.data).toEqual({ ok: true });
      expect(seen).toEqual(['http://fixture.test/graphql']);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('merges extra body members and forwards the credentials mode', async () => {
    let body: unknown;
    let credentials: RequestCredentials | undefined;
    const transport = createFetchTransport({
      url: 'http://fixture.test/graphql',
      credentials: 'include',
      headers: { 'x-test': '1' },
      body: { clientName: 'pokedex' },
      fetch: (_input, init) => {
        body = init.body;
        credentials = init.credentials;
        return Promise.resolve(new Response(JSON.stringify({ data: null }), { status: 200 }));
      },
    });
    await transport(
      {
        query: 'query Info { x }',
        operationName: 'Info',
        hash: 'h',
        variables: { id: 1 },
        artifact: infoArtifact(),
      },
      new AbortController().signal,
    );
    expect(credentials).toBe('include');
    expect(JSON.parse(typeof body === 'string' ? body : '')).toMatchObject({
      query: 'query Info { x }',
      operationName: 'Info',
      variables: { id: 1 },
      clientName: 'pokedex',
    });
  });

  it('truncates a long failing body to the configured limit', async () => {
    const transport = createFetchTransport({
      url: 'http://fixture.test/graphql',
      bodyLimit: 8,
      fetch: () => Promise.resolve(new Response('0123456789abcdef', { status: 502 })),
    });
    const error: unknown = await transport(
      {
        query: 'q',
        operationName: 'Info',
        hash: 'h',
        variables: {},
        artifact: infoArtifact(),
      },
      new AbortController().signal,
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HttpError);
    if (!(error instanceof HttpError)) {
      throw new Error('a 502 did not surface an HttpError');
    }
    expect(error.body).toBe('01234567…');
  });

  it('rejects a JSON body that is not an object with GraphQLHttpError', async () => {
    const transport = createFetchTransport({
      url: 'http://fixture.test/graphql',
      fetch: () => Promise.resolve(new Response('[]', { status: 200 })),
    });
    await expect(
      transport(
        { query: 'q', operationName: 'Info', hash: 'h', variables: {}, artifact: infoArtifact() },
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(GraphQLHttpError);
  });

  it('reports a missing global fetch instead of crashing on an undefined call', async () => {
    const original = globalThis.fetch;
    Reflect.deleteProperty(globalThis, 'fetch');
    try {
      const transport = createFetchTransport({ url: 'http://fixture.test/graphql' });
      await expect(
        transport(
          { query: 'q', operationName: 'Info', hash: 'h', variables: {}, artifact: infoArtifact() },
          new AbortController().signal,
        ),
      ).rejects.toThrow(/No global fetch is available/);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('lets an abort rejection through unchanged', async () => {
    const controller = new AbortController();
    const transport = createFetchTransport({
      url: 'http://fixture.test/graphql',
      fetch: (_input, init) => {
        controller.abort();
        return Promise.reject(init.signal?.reason ?? new Error('aborted'));
      },
    });
    await expect(
      transport(
        { query: 'q', operationName: 'Info', hash: 'h', variables: {}, artifact: infoArtifact() },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('dedupe variants (§7.9)', () => {
  it('cancelFirst aborts the older request and lets the newest win', async () => {
    const { client, mock } = subject();
    const artifact = {
      ...infoArtifact(),
      pluginData: { dedupe: { cancelFirst: true, match: 'variables' } },
    };
    const store = client.observe<InfoData>({ artifact, variables: INFO_VARIABLES });
    store.subscribe(() => {});

    const first = store.send({ variables: INFO_VARIABLES });
    await flush();
    const second = store.send({ variables: INFO_VARIABLES });
    await flush();

    expect(mock.aborted).toBe(1);
    mock.respond('Info', { data: infoPayload({ moveName: 'second' }) });
    await Promise.allSettled([first, second]);
    expect(store.state.fetching).toBe(false);
  });

  it('match: all dedupes on the document alone and the key ignores the variables', () => {
    const artifact = infoArtifact();
    const all = { ...artifact, pluginData: { dedupe: { match: 'all' } } };
    expect(requestKey(all, { id: 1 })).toBe(all.hash);
    expect(requestKey(all, { id: 2 })).toBe(all.hash);
    expect(requestKey(artifact, { id: 1 })).not.toBe(requestKey(artifact, { id: 2 }));
    expect(requestKey({ ...artifact, pluginData: { dedupe: 'nope' } }, {})).toContain('::');
  });

  it('stableStringify sorts keys at every depth', () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(stableStringify(null)).toBe('null');
    expect(stableStringify(undefined)).toBe('undefined');
  });

  it('does not dedupe a request that is not in flight any more', async () => {
    const { client, mock } = subject();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});
    mock.respond('Info', { data: infoPayload() });
    await store.send({ variables: INFO_VARIABLES });
    mock.respond('Info', { data: infoPayload() });
    await store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });
    expect(mock.requests).toHaveLength(2);
  });
});

describe('the client surface', () => {
  it('readConnection falls back to an empty snapshot for an artifact with no @paginate field', () => {
    const { client } = subject();
    const { refetch: _refetch, ...artifact } = infoArtifact();
    const connection = client.readConnection(artifact, INFO_VARIABLES);
    expect(connection).toEqual({
      path: [],
      ids: [],
      edges: [],
      pageInfo: { startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false },
      complete: false,
    });
  });

  it('readFragment warns on a reference that is not a { parent, variables } payload', () => {
    const { client } = subject();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate: `isFragmentRef` is the guard under test
      const malformed = { parent: SPECIES_1 } as unknown as FragmentReference;
      const result = client.readFragment(spriteInfoArtifact(), malformed);
      expect(result.data).toBeNull();
      expect(warnings.join('\n')).toContain('FLM4002');
    } finally {
      console.warn = original;
    }
  });

  it('subscribeFragment pushes the first value and follows writes', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    const document = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    document.subscribe(() => {});
    await document.send({ variables: INFO_VARIABLES });

    const seen: unknown[] = [];
    const off = client.subscribeFragment(spriteInfoArtifact(), reference, (result) => {
      seen.push(result.data?.name);
    });
    expect(seen).toEqual(['Bulbasaur']);
    client.cache.write({
      selection: spriteInfoArtifact().selection,
      parent: SPECIES_1,
      data: { __typename: 'Species', id: 1, name: 'Renamed', sprites: null },
      variables: {},
    });
    client.flushNow();
    expect(seen).toEqual(['Bulbasaur', 'Renamed']);
    off();
  });

  it('subscribeFragment unwraps masked $key references from createFragmentRef and handles nullish references', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    await client.query<InfoData>(infoArtifact(), { variables: INFO_VARIABLES });

    const sprite = spriteInfoArtifact();
    const key = createFragmentRef(sprite, 1);
    const seen: (string | undefined | null)[] = [];
    const off = client.subscribeFragment(sprite, key, (result) => {
      seen.push(result.data?.name ?? null);
    });
    expect(seen).toEqual(['Bulbasaur']);

    client.cache.write({
      selection: sprite.selection,
      parent: SPECIES_1,
      data: { __typename: 'Species', id: 1, name: 'Ivysaur', sprites: null },
      variables: {},
    });
    client.flushNow();
    expect(seen).toEqual(['Bulbasaur', 'Ivysaur']);
    off();

    const emptySeen: (SpeciesData | null)[] = [];
    const offNull = client.subscribeFragment(sprite, null, (result) => {
      emptySeen.push(result.data);
    });
    expect(emptySeen).toEqual([null]);
    offNull();
  });

  it('writeFragment writes through masked $key, FragmentReference, or RecordId and notifies subscribers', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    await client.query<InfoData>(infoArtifact(), { variables: INFO_VARIABLES });

    const sprite = spriteInfoArtifact();
    const key = createFragmentRef(sprite, 1);
    const seen: (string | undefined)[] = [];
    const off = client.subscribeFragment(sprite, key, (result) => {
      seen.push(result.data?.name);
    });
    expect(seen).toEqual(['Bulbasaur']);

    client.writeFragment(sprite, key, { name: 'Ivysaur' });
    client.flushNow();
    expect(client.readFragment(sprite, key).data?.name).toBe('Ivysaur');
    expect(seen).toEqual(['Bulbasaur', 'Ivysaur']);

    client.writeFragment(sprite, reference, { name: 'Mega Ivysaur' });
    client.flushNow();
    expect(client.readFragment(sprite, reference).data?.name).toBe('Mega Ivysaur');
    expect(seen).toEqual(['Bulbasaur', 'Ivysaur', 'Mega Ivysaur']);

    client.writeFragment(sprite, SPECIES_1, { name: 'Venusaur' });
    client.flushNow();
    expect(client.readFragment(sprite, reference).data?.name).toBe('Venusaur');
    expect(seen).toEqual(['Bulbasaur', 'Ivysaur', 'Mega Ivysaur', 'Venusaur']);

    client.writeFragment(sprite, null, { name: 'Ignored' });
    expect(client.readFragment(sprite, key).data?.name).toBe('Venusaur');
    off();
  });

  it('cache.refresh and cache.markTypeStale with { refetch: true } trigger active query refetch', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload({ id: 1, name: 'Bulbasaur', moveName: 'initial' }) });
    mock.respond('Info', { data: infoPayload({ id: 2, name: 'Charmander', moveName: 'ember' }) });
    const store1 = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: { id: 1 },
    });
    const store2 = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: { id: 2 },
    });
    const off1 = store1.subscribe(() => {});
    const off2 = store2.subscribe(() => {});
    await store1.send({ variables: { id: 1 } });
    await store2.send({ variables: { id: 2 } });
    expect(mock.requests).toHaveLength(2);

    client.cache.refresh('Species:2');
    client.flushNow();
    expect(mock.requests).toHaveLength(2);

    const refetched2 = waitForSpeciesName(store2, 'Charmeleon');
    mock.respond('Info', { data: infoPayload({ id: 2, name: 'Charmeleon' }) });
    client.cache.refresh('Species:2', { refetch: true });
    client.flushNow();
    await refetched2;
    expect(mock.requests).toHaveLength(3);
    expect(mock.requests.at(-1)?.variables).toEqual({ id: 2 });
    expect(store2.state.data?.species?.name).toBe('Charmeleon');
    expect(store1.state.data?.species?.name).toBe('Bulbasaur');

    const typeRefetched1 = waitForSpeciesName(store1, 'Venusaur');
    const typeRefetched2 = waitForSpeciesName(store2, 'Charizard');
    mock.respond('Info', (request) => ({
      data:
        request.variables['id'] === 1
          ? infoPayload({ id: 1, name: 'Venusaur' })
          : infoPayload({ id: 2, name: 'Charizard' }),
    }));
    client.cache.markTypeStale('Species', { refetch: true });
    client.flushNow();
    await Promise.all([typeRefetched1, typeRefetched2]);
    expect(mock.requests).toHaveLength(5);
    expect(store1.state.data?.species?.name).toBe('Venusaur');
    expect(store2.state.data?.species?.name).toBe('Charizard');

    off2();
    off1();
  });

  it('forwards per-operation context and headers through query, mutate, store.send, subscribe, and plugins', async () => {
    const mock = createMockTransport();
    const pluginSeen: {
      readonly op: string;
      readonly context: Readonly<Record<string, unknown>> | undefined;
      readonly headers: Readonly<Record<string, string>> | undefined;
    }[] = [];
    const subRequests: {
      readonly op: string;
      readonly context: Readonly<Record<string, unknown>> | undefined;
      readonly headers: Readonly<Record<string, string>> | undefined;
    }[] = [];

    let onSubOpen!: () => void;
    const subOpened = new Promise<void>((resolve) => {
      onSubOpen = resolve;
    });
    const client = createClient({
      fetch: mock.fetch,
      subscribe: (request) => {
        subRequests.push({
          op: request.operationName,
          context: request.context,
          headers: request.headers,
        });
        onSubOpen();
        return () => {};
      },
      plugins: [
        {
          name: 'context-recorder',
          beforeNetwork: (ctx) => {
            pluginSeen.push({
              op: ctx.artifact.name,
              context: ctx.context,
              headers: ctx.headers,
            });
          },
        },
      ],
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });

    mock.respond('Info', { data: infoPayload() });
    await client.query<InfoData>(infoArtifact(), {
      variables: INFO_VARIABLES,
      context: { skipAuth: true },
      headers: { 'x-op': 'query' },
    });

    mock.respond('ToggleFavorite', { data: togglePayload(1, true) });
    await client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      context: { csrf: 'm1' },
      headers: { 'x-op': 'mutation' },
    });

    const store = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    mock.respond('Info', { data: infoPayload({ name: 'Ivysaur' }) });
    await store.send({
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
      context: { source: 'store' },
      headers: { 'x-op': 'send' },
    });
    store.cleanup();

    const subArtifact = {
      ...infoArtifact(),
      name: 'SpeciesWatch',
      kind: 'subscription' as const,
      rootType: 'Subscription',
    };
    const closeSub = client.subscribe(subArtifact, {
      variables: INFO_VARIABLES,
      context: { channel: 'live' },
      headers: { 'x-op': 'subscribe' },
    });
    await subOpened;
    closeSub();

    expect(pluginSeen).toEqual([
      { op: 'Info', context: { skipAuth: true }, headers: { 'x-op': 'query' } },
      { op: 'ToggleFavorite', context: { csrf: 'm1' }, headers: { 'x-op': 'mutation' } },
      { op: 'Info', context: { source: 'store' }, headers: { 'x-op': 'send' } },
      { op: 'SpeciesWatch', context: { channel: 'live' }, headers: { 'x-op': 'subscribe' } },
    ]);
    expect(
      mock.requests.map((r) => ({ op: r.operationName, context: r.context, headers: r.headers })),
    ).toEqual([
      { op: 'Info', context: { skipAuth: true }, headers: { 'x-op': 'query' } },
      { op: 'ToggleFavorite', context: { csrf: 'm1' }, headers: { 'x-op': 'mutation' } },
      { op: 'Info', context: { source: 'store' }, headers: { 'x-op': 'send' } },
    ]);
    expect(subRequests).toEqual([
      { op: 'SpeciesWatch', context: { channel: 'live' }, headers: { 'x-op': 'subscribe' } },
    ]);

    const plain = subject();
    plain.mock.respond('ToggleFavorite', { data: togglePayload(1, true) });
    await plain.client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      context: { fastPathBypass: true },
      headers: { 'x-csrf': 'tok' },
    });
    expect(plain.mock.requests[0]?.context).toEqual({ fastPathBypass: true });
    expect(plain.mock.requests[0]?.headers).toEqual({ 'x-csrf': 'tok' });
  });

  it('isolates in-flight dedupe by context/headers and preserves them on automatic cache refetch', async () => {
    const { client, mock } = subject();
    const symA = Symbol('tenant');
    const symB = Symbol('tenant');
    const hiddenA: Record<string, unknown> = {};
    Object.defineProperty(hiddenA, 'tenant', { value: 'hidden-a', enumerable: false });
    const hiddenB: Record<string, unknown> = {};
    Object.defineProperty(hiddenB, 'tenant', { value: 'hidden-b', enumerable: false });

    const pending = [
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: { tenant: 'alpha' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: { tenant: 'beta' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        headers: { Authorization: 'Bearer a' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        headers: { authorization: 'Bearer b' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        headers: { authorization: 'Bearer a' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: hiddenA,
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: hiddenB,
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: { [symA]: 'a' },
      }),
      client.query<InfoData>(infoArtifact(), {
        variables: INFO_VARIABLES,
        policy: 'NetworkOnly',
        context: { [symB]: 'b' },
      }),
    ];

    mock.respond('Info', (request) => ({
      data: infoPayload({
        name:
          typeof request.context?.['tenant'] === 'string'
            ? request.context['tenant']
            : (request.headers?.['Authorization'] ?? request.headers?.['authorization'] ?? 'other'),
      }),
    }));
    const results = await Promise.all(pending);
    expect(mock.requests).toHaveLength(8);
    expect(results[0]?.data?.species?.name).toBe('alpha');
    expect(results[1]?.data?.species?.name).toBe('beta');
    expect(results[2]?.data?.species?.name).toBe('Bearer a');
    expect(results[3]?.data?.species?.name).toBe('Bearer b');
    expect(results[4]?.data?.species?.name).toBe('Bearer a');
    expect(results[5]?.data?.species?.name).toBe('hidden-a');
    expect(results[6]?.data?.species?.name).toBe('hidden-b');

    const store = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const off = store.subscribe(() => {});
    mock.respond('Info', { data: infoPayload({ name: 'TenantInit' }) });
    await store.send({
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
      context: { tenant: 'sticky' },
      headers: { 'x-tenant': 'sticky' },
    });
    const refetched = waitForSpeciesName(store, 'TenantRefetched');
    mock.respond('Info', { data: infoPayload({ name: 'TenantRefetched' }) });
    client.cache.refresh(SPECIES_1, { refetch: true });
    client.flushNow();
    await refetched;

    expect(mock.requests.at(-1)?.context).toEqual({ tenant: 'sticky' });
    expect(mock.requests.at(-1)?.headers).toEqual({ 'x-tenant': 'sticky' });
    off();
  });

  it('subscribeFragment preserves nested === identity, suppresses unchanged first dirty flush, and resets on clearData', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    const document = client.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    document.subscribe(() => {});
    await document.send({ variables: INFO_VARIABLES });

    const sprite = spriteInfoArtifact();
    const seen: Array<{ readonly name?: string; readonly sprites?: unknown } | null> = [];
    const off = client.subscribeFragment(sprite, reference, (result) => {
      seen.push(result.data);
    });
    expect(seen).toHaveLength(1);
    const initial = seen[0];
    expect(initial?.name).toBe('Bulbasaur');
    expect(initial?.sprites).toEqual({ front: 'front-1.png', back: 'back-1.png' });

    const layer = client.cache.createLayer(true);
    client.cache.storage.set(SPECIES_1, 'favorite', false, layer);
    client.cache.clearLayer(layer, { resolve: true });
    client.flushNow();
    expect(seen).toHaveLength(1);

    client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id' },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: SPECIES_1,
      data: { __typename: 'Species', id: 1, name: 'Ivysaur' },
      variables: {},
    });
    client.flushNow();
    expect(seen).toHaveLength(2);
    expect(seen[1]?.name).toBe('Ivysaur');
    expect(seen[1]?.sprites).toBe(initial?.sprites);

    const partialSprite = {
      ...sprite,
      hash: 'sprite-partial-hash',
      partial: true,
      selection: {
        ...sprite.selection,
        fields: {
          ...sprite.selection.fields,
          missingExtra: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'missingExtra',
            visible: true,
          },
        },
      },
    };
    const partialSeen: Array<{ readonly name?: string; readonly sprites?: unknown } | null> = [];
    const offPartial = client.subscribeFragment(partialSprite, reference, (result) => {
      partialSeen.push(result.data);
    });
    expect(partialSeen).toHaveLength(1);
    const partialInitialSprites = partialSeen[0]?.sprites;

    client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id' },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: SPECIES_1,
      data: { __typename: 'Species', id: 1, name: 'Venusaur' },
      variables: {},
    });
    client.flushNow();
    expect(partialSeen).toHaveLength(2);
    expect(partialSeen[1]?.name).toBe('Venusaur');
    expect(partialSeen[1]?.sprites).toBe(partialInitialSprites);

    const beforeClear = seen.at(-1);
    client.cache.clearData();
    expect(seen.at(-1)).toBeNull();

    client.cache.write({
      selection: sprite.selection,
      parent: SPECIES_1,
      data: {
        __typename: 'Species',
        id: 1,
        name: 'Venusaur',
        sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
      },
      variables: {},
    });
    client.flushNow();
    expect(seen.at(-1)?.sprites).not.toBe(beforeClear?.sprites);

    offPartial();
    off();
  });

  it('invalidate marks the store stale and the next CacheOrNetwork send refetches', async () => {
    const { client, mock } = subject();
    mock.respond('Info', { data: infoPayload() });
    const lifecycle = createQueryLifecycle<InfoData>({
      client,
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
      plugins: defaultPlugins('query'),
      requests: clientRequests(client),
    });
    const seen: unknown[] = [];
    const off = lifecycle.subscribe((result) => seen.push(result));
    expect(seen).toHaveLength(1);
    expect(lifecycle.snapshot).toBe(lifecycle.result);

    await lifecycle.fetch(INFO_VARIABLES, {});
    expect(lifecycle.result.data?.species?.name).toBe('Bulbasaur');

    lifecycle.invalidate();
    expect(lifecycle.result.stale).toBe(true);

    mock.respond('Info', { data: infoPayload({ moveName: 'refetched' }) });
    await lifecycle.fetch(INFO_VARIABLES, {});
    expect(mock.requests).toHaveLength(2);
    expect(lifecycle.result.stale).toBe(false);

    off();
    lifecycle.dispose();
    expect(seen.length).toBeGreaterThan(1);
  });

  it('store.set replaces the result and notifies', async () => {
    const { client } = subject();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const seen: QueryResult<InfoData>[] = [];
    store.subscribe((result) => seen.push(result));
    store.set({
      data: { species: { id: 9, name: 'Set' } },
      errors: null,
      fetching: false,
      partial: false,
      stale: false,
      source: 'cache',
      variables: INFO_VARIABLES,
      extensions: null,
      hasNext: false,
      deferred: {},
    });
    expect(store.state.data?.species?.name).toBe('Set');
    expect(seen.at(-1)?.data?.species?.name).toBe('Set');
  });

  it('a custom lifecycle factory is used for every store this client creates', async () => {
    const mock = createMockTransport();
    mock.respond('Info', { data: infoPayload() });
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      lifecycle: stubLifecycle,
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    expect(store.snapshot).toBe('Info');
    expect(store.state.data).toBeNull();
    expect(() => store.set(store.state)).toThrow(/setResult/);
    await store.send({ variables: INFO_VARIABLES });
    await expect(client.query(infoArtifact(), { variables: INFO_VARIABLES })).resolves.toBeTruthy();
  });

  it('constructs through `new Client` and accepts an injected cache', () => {
    const { client } = subject();
    const other = new Client({
      fetch: () => Promise.resolve({ data: null }),
      cache: client.cache,
      keys: KEYS,
    });
    expect(other.cache).toBe(client.cache);
    expect(isClientDisposed(other)).toBe(false);
    other.dispose();
    expect(isClientDisposed(other)).toBe(true);
    expect(pluginsFor(other, 'query').map((plugin) => plugin.name)).toContain('cachePlugin');
  });

  it('works inside Vue ref() and reactive() without Proxy invariant or private-field errors', async () => {
    const mock = createMockTransport();
    let emit: (value: TransportResponse) => void = noop;
    const raw = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      subscribe: (_request, handlers) => {
        emit = (value) => handlers.next(value);
        return () => {};
      },
    });
    const clientRef = ref(raw);
    const holder = reactive({ client: raw });
    expect(clientRef.value).toBe(raw);
    expect(holder.client).toBe(raw);

    mock.respond('Info', { data: infoPayload() });
    const queryResult = await clientRef.value.query<InfoData>(infoArtifact(), {
      variables: INFO_VARIABLES,
    });
    expect(queryResult.data?.species?.name).toBe('Bulbasaur');

    mock.respond('ToggleFavorite', { data: togglePayload(1, true) });
    const mutateResult = await holder.client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
    });
    expect(mutateResult.data?.toggleFavorite?.species?.favorite).toBe(true);

    const subArtifact = {
      ...infoArtifact(),
      name: 'InfoStream',
      kind: 'subscription' as const,
      hash: 'vue-ref-sub-hash',
      raw: 'subscription InfoStream { species { id } }',
      rootType: 'Subscription',
    };
    const seen: (string | undefined)[] = [];
    let onOpen!: () => void;
    let onPayload!: () => void;
    const opened = new Promise<void>((resolve) => {
      onOpen = resolve;
    });
    const delivered = new Promise<void>((resolve) => {
      onPayload = resolve;
    });
    const off = clientRef.value.subscribe(
      subArtifact,
      { variables: INFO_VARIABLES },
      {
        next: (result) => seen.push(result.data?.species?.name),
        open: () => onOpen(),
        payload: () => onPayload(),
      },
    );
    await opened;
    emit({ data: infoPayload({ moveName: 'live' }) });
    await delivered;
    off();
    expect(seen).toContain('Bulbasaur');

    clientRef.value.dispose();
    expect(isClientDisposed(raw)).toBe(true);
  });

  it('resolves internals through a forwarding JS Proxy wrapper', async () => {
    const { client, mock } = subject();
    const proxied = new Proxy(client, {
      get(target, property, receiver): unknown {
        return Reflect.get(target, property, receiver);
      },
    });
    mock.respond('Info', { data: infoPayload() });
    const queried = await proxied.query<InfoData>(infoArtifact(), { variables: INFO_VARIABLES });
    expect(queried.data?.species?.name).toBe('Bulbasaur');
    expect(proxied.readQuery(infoArtifact(), INFO_VARIABLES).data?.species?.name).toBe('Bulbasaur');
    proxied.dispose();
    expect(isClientDisposed(proxied)).toBe(true);
  });

  it('marshalInputs keeps an explicitly undefined variable from shadowing the default', () => {
    const artifact = {
      ...infoArtifact(),
      input: { fields: {}, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
    };
    expect(marshalInputs(artifact, { id: undefined })).toEqual({ id: 1 });
    expect(marshalInputs(artifact)).toEqual({ id: 1 });
  });

  it('marshalInputs fills a synthesized variable and sends only what the operation declares', () => {
    const artifact = {
      ...infoArtifact(),
      stripVariables: ['fmt'],
      input: {
        fields: { id: 'Int!', fmt: 'Fmt' },
        types: {},
        defaults: { fmt__or_Name_format: 'Display' },
        runtimeScalars: {},
        derived: { fmt__or_Name_format: 'fmt' },
      },
    };
    expect(marshalInputs(artifact, { id: 1, extra: true })).toEqual({
      id: 1,
      fmt__or_Name_format: 'Display',
    });
    expect(marshalInputs(artifact, { id: 1, fmt: null })).toEqual({
      id: 1,
      fmt__or_Name_format: null,
    });
    expect(marshalInputs(artifact, { id: 1, fmt: 'Slug' })).toEqual({
      id: 1,
      fmt__or_Name_format: 'Slug',
    });
  });

  it('devWarn is silent in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(isProduction()).toBe(true);
      expect(() => devWarn('never printed')).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('teardown of an open optimistic layer', () => {
  it('rolls the layer back when the mutation store is disposed mid-flight', async () => {
    const { client, mock } = subject();
    mock.respond('Favorites', () => ({ data: favoritesPayload([1, 2]) }));
    const favorites = client.observe({ artifact: favoritesArtifact(), variables: {} });
    favorites.subscribe(() => {});
    await favorites.send({});

    const mutation = client.observe({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 11 },
    });
    const pending = mutation.send({
      variables: { id: 11 },
      optimistic: { toggleFavorite: { species: { id: 11, favorite: true } } },
    });
    await flush();
    const ids = client.cache.lists.ids('FavoriteSpecies');
    expect(ids).toContain('Species:11');

    mutation.cleanup();
    await pending.catch(() => {});

    expect(client.cache.lists.ids('FavoriteSpecies')).not.toContain('Species:11');
    expect(favoriteIds(favorites.state.data)).toEqual([1, 2]);
    expect(mock.inFlight).toBeLessThanOrEqual(1);
  });
});

describe('the page-request policy branch', () => {
  it('fetchPreviousPage of a SinglePage artifact uses the artifact policy', async () => {
    const { client, mock } = subject();
    const artifact = infoArtifact();
    client.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: infoPayload(),
      variables: INFO_VARIABLES,
    });
    mock.respond('Info', { data: infoPayload({ cursor: '1' }) });
    await client.fetchPreviousPage(artifact, { id: 1, last: 1, before: null });
    expect(mock.requests).toHaveLength(1);
  });

  it('a mutation without an optimistic payload still opens a layer', async () => {
    const { client, mock } = subject();
    mock.respond('ToggleFavorite', { data: togglePayload(12, true) });
    const store = client.observe({
      artifact: toggleFavoriteArtifact(),
      variables: { id: 12 },
    });
    const result = await store.send({ variables: { id: 12 } });
    expect(result.data?.toggleFavorite?.species?.id).toBe(12);
    expect(store.state.source).toBe('network');
  });
});

describe('the Client.subscribe payload channel (§8.6)', () => {
  it('delivers results and fires open/close exactly once through the handlers object', async () => {
    const mock = createMockTransport();
    const events: string[] = [];
    let emit: (value: TransportResponse) => void = noop;
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      subscribe: (request, handlers) => {
        emit = (value) => handlers.next(value);
        return () => events.push(`closed:${request.operationName}`);
      },
    });
    const artifact = {
      ...infoArtifact(),
      name: 'InfoStream',
      kind: 'subscription' as const,
      hash: 'subscription-hash',
      raw: 'subscription InfoStream { species { id } }',
      rootType: 'Subscription',
    };

    const seen: QueryResult<InfoData>[] = [];
    const off = client.subscribe(
      artifact,
      { variables: INFO_VARIABLES },
      {
        next: (result) => seen.push(result),
        open: () => events.push('open'),
        close: () => events.push('close'),
      },
    );
    await flush();

    expect(events).toContain('open');
    expect(isPending(seen.at(-1)?.data?.species)).toBe(true);

    emit({ data: infoPayload({ moveName: 'live' }) });
    await flush();
    expect(seen.at(-1)?.data?.species?.name).toBe('Bulbasaur');
    expect(seen.at(-1)?.source).toBe('network');

    off();
    expect(events).toContain('closed:InfoStream');
    expect(events.filter((entry) => entry === 'close')).toHaveLength(1);
  });
});

export type CheckedVariables = Variables;
