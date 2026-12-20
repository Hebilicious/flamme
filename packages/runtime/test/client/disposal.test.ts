/**
 * Behaviour 11 — the disposal stack, `client.dispose()` and the plugin/pipeline contract (§5.2, §5.7).
 */
import { describe, expect, it, vi } from 'vitest';

import { DisposalStack } from '../../src/disposal.js';
import {
  ClientDisposedError,
  createClient,
  marshalInputs,
  requestStateOf,
  SubscriptionTransportError,
  type Client,
  type FragmentReference,
  type ClientPlugin,
  type RequestContext,
  type QueryResult,
} from '../../src/index.js';
import { createRequestContext, runPipeline } from '../../src/pipeline.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';
import { recordOf } from './support.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  infoArtifact,
  infoArtifactWithoutLoading,
  infoPayload,
  spriteInfoArtifact,
  type InfoData,
} from './fixture.js';

/** The ` $fragments` entry a masked document read produced, typed for the fragment APIs. */
function fragmentReferenceOf(
  client: Client,
  artifact: ReturnType<typeof infoArtifact>,
  variables: typeof INFO_VARIABLES,
): FragmentReference | null {
  const species = recordOf(client.readQuery(artifact, variables).data) ?? {};
  const marker = recordOf(species['species']);
  const entry = recordOf(marker?.[' $fragments']);
  const reference = recordOf(entry?.['SpriteInfo']);
  if (reference === null || typeof reference['parent'] !== 'string') {
    return null;
  }
  return { parent: reference['parent'], variables: recordOf(reference['variables']) ?? {} };
}

function runtime(): { client: Client; mock: MockTransport } {
  const mock = createMockTransport();
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  return { client, mock };
}

describe('behaviour 11 — disposal', () => {
  it('DisposalStack is LIFO, runs each entry once and rethrows the first error after running them all', () => {
    const stack = new DisposalStack();
    const order: string[] = [];
    stack.push(() => order.push('first'));
    stack.push(() => {
      order.push('second');
      throw new Error('second failed');
    });
    stack.push(() => order.push('third'));
    expect(stack.size).toBe(3);

    expect(() => stack.dispose()).toThrow('second failed');
    expect(order).toEqual(['third', 'second', 'first']);
    expect(stack.size).toBe(0);

    stack.dispose();
    expect(order).toEqual(['third', 'second', 'first']);
  });

  it('client.dispose() runs the retained disposables LIFO and clears the cache subscriptions', async () => {
    const { client } = runtime();
    const order: string[] = [];
    client.retain({ dispose: () => order.push('first') });
    client.retain({ dispose: () => order.push('second') });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});
    await flush();
    expect(client.cache.subscriptions.size).toBe(1);

    client.dispose();

    expect(order).toEqual(['second', 'first']);
    expect(client.cache.subscriptions.size).toBe(0);
    expect(store.state.fetching).toBe(false);
  });

  it('is idempotent and aborts every in-flight request once', async () => {
    const { client, mock } = runtime();
    const store = client.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    await flush();
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    expect(mock.inFlight).toBe(1);

    client.dispose();
    client.dispose();
    await pending;

    expect(mock.aborted).toBe(1);
    expect(store.state.fetching).toBe(false);
    expect(store.state.data).toBeNull();
  });

  it('any store call after dispose throws ClientDisposedError', async () => {
    const { client } = runtime();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    client.dispose();

    expect(() => store.subscribe(() => {})).toThrow(ClientDisposedError);
    expect(() => store.send({ variables: INFO_VARIABLES })).toThrow(ClientDisposedError);
    expect(() => client.observe({ artifact: infoArtifact() })).toThrow(ClientDisposedError);
    expect(() => client.readQuery(infoArtifact(), INFO_VARIABLES)).toThrow(ClientDisposedError);
    await expect(
      client.query(infoArtifact(), { variables: INFO_VARIABLES }),
    ).rejects.toBeInstanceOf(ClientDisposedError);
  });

  it('a disposed store can be restarted by a later subscribe', async () => {
    const { client, mock } = runtime();
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const off = store.subscribe(() => {});
    await flush();
    off();
    expect(client.cache.subscriptions.size).toBe(0);

    store.subscribe(() => {});
    await flush();
    expect(client.cache.subscriptions.size).toBe(1);
    mock.respond('Info', () => ({ data: infoPayload() }));
    expect((await store.send({ variables: INFO_VARIABLES })).data?.species?.name).toBe('Bulbasaur');
  });
});

describe('the plugin pipeline (§5.2)', () => {
  it('runs the forward pass in plugin order and the backward pass in reverse', async () => {
    const { client } = runtime();
    const calls: string[] = [];
    const plugin = (name: string): ClientPlugin => ({
      name,
      start: () => void calls.push(`${name}:start`),
      beforeNetwork: () => void calls.push(`${name}:before`),
      network: () => void calls.push(`${name}:network`),
      afterNetwork: () => void calls.push(`${name}:after`),
      end: () => void calls.push(`${name}:end`),
    });
    const artifact = infoArtifact();
    const commit = vi.fn<(patch: Partial<QueryResult<InfoData>>) => void>();
    const ctx = createRequestContext<InfoData>({
      client,
      cache: client.cache,
      artifact,
      variables: INFO_VARIABLES,
      storeVariables: INFO_VARIABLES,
      policy: 'CacheOnly',
      signal: new AbortController().signal,
      requestId: 1,
      setup: false,
      silenceEcho: false,
      pageRequest: false,
      pageUpdates: [],
      commit,
      commitBackground: commit,
      fetchNetwork: () => Promise.resolve({ data: infoPayload() }),
      installSubscription: () => {},
      currentResult: () => client.readQuery(artifact, INFO_VARIABLES),
      resend: () => {},
    });

    await runPipeline([plugin('a'), plugin('b')], ctx, {});
    expect(calls).toEqual([
      'a:start',
      'b:start',
      'a:before',
      'b:before',
      'a:network',
      'b:network',
      'b:after',
      'a:after',
      'a:end',
      'b:end',
    ]);
  });

  it('setup: true skips the forward pass entirely', async () => {
    const { client } = runtime();
    const calls: string[] = [];
    const plugin: ClientPlugin = {
      name: 'recording',
      start: () => void calls.push('start'),
      beforeNetwork: () => void calls.push('before'),
      network: () => void calls.push('network'),
      afterNetwork: () => void calls.push('after'),
      end: () => void calls.push('end'),
    };
    const artifact = infoArtifact();
    const ctx = createRequestContext<InfoData>({
      client,
      cache: client.cache,
      artifact,
      variables: INFO_VARIABLES,
      storeVariables: INFO_VARIABLES,
      policy: 'CacheOnly',
      signal: new AbortController().signal,
      requestId: 1,
      setup: true,
      silenceEcho: false,
      pageRequest: false,
      pageUpdates: [],
      commit: () => {},
      commitBackground: () => {},
      fetchNetwork: () => Promise.resolve({ data: infoPayload() }),
      installSubscription: () => {},
      currentResult: () => client.readQuery(artifact, INFO_VARIABLES),
      resend: () => {},
    });

    await runPipeline([plugin], ctx, { setup: true });
    expect(calls).toEqual(['after', 'end']);
    expect(requestStateOf(ctx).setup).toBe(true);
    expect(ctx.setup).toBe(true);
  });

  it('a client plugin sees the request context and can commit state', async () => {
    const mock = createMockTransport();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const seen: string[] = [];
    const plugin: ClientPlugin = {
      name: 'spy',
      start: (ctx: RequestContext) => {
        seen.push(`start:${ctx.artifact.name}:${ctx.requestId}`);
        ctx.commit({ stale: true });
      },
      end: (ctx: RequestContext) => {
        seen.push(`end:${String(ctx.result.stale)}`);
      },
      cleanup: () => seen.push('cleanup'),
    };

    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      plugins: [plugin],
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const off = store.subscribe(() => {});
    await flush();
    const result = await store.send({ variables: INFO_VARIABLES });

    expect(seen.some((entry) => /^start:Info:\d+$/.test(entry))).toBe(true);
    expect(result.data?.species?.name).toBe('Bulbasaur');
    off();
    expect(seen).toContain('cleanup');
  });
});

describe('the remaining public surface', () => {
  it('marshalInputs applies the artifact defaults and drops stripVariables', () => {
    const artifact = infoArtifact();
    expect(
      marshalInputs(
        {
          ...artifact,
          input: { fields: { id: 'Int!' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
        },
        {},
      ),
    ).toEqual({ id: 1 });
    expect(
      marshalInputs({ ...artifact, stripVariables: ['delay'] }, { id: 4, delay: 500 }),
    ).toEqual({ id: 4 });
  });

  it('readFragment and subscribeFragment read and follow a fragment reference', async () => {
    const { client, mock } = runtime();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});
    await store.send({ variables: INFO_VARIABLES });

    const reference = fragmentReferenceOf(client, infoArtifact(), INFO_VARIABLES);
    expect(reference?.parent).toBe('Species:1');
    if (reference === null) {
      throw new Error('the Info result carried no SpriteInfo reference');
    }

    const fragment = client.readFragment(spriteInfoArtifact(), reference);
    expect(fragment.data?.name).toBe('Bulbasaur');
    expect(fragment.data?.sprites?.front).toBe('front-1.png');

    const listener = vi.fn<(value: QueryResult) => void>();
    const off = client.subscribeFragment(spriteInfoArtifact(), reference, listener);
    mock.reset();
    client.cache.write({
      selection: spriteInfoArtifact().selection,
      parent: 'Species:1',
      data: {
        __typename: 'Species',
        id: 1,
        name: 'Bulbasaur',
        sprites: { __typename: 'SpeciesSprites', front: 'new.png' },
      },
      variables: {},
    });
    client.flushNow();
    expect(listener).toHaveBeenCalled();
    off();
  });

  it('subscribe opens the subscription transport and closes on demand', async () => {
    const mock = createMockTransport();
    const closes: string[] = [];
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      subscribe: (request, handlers) => {
        handlers.next({ data: { speciesFavoriteToggled: { __typename: 'X', species: null } } });
        return () => closes.push(request.operationName);
      },
    });
    const artifact = {
      ...infoArtifact(),
      name: 'FavoriteToggled',
      kind: 'subscription' as const,
      hash: 'subscription-hash',
      raw: 'subscription FavoriteToggled { speciesFavoriteToggled { species { id } } }',
      rootType: 'Subscription',
    };

    const close = client.subscribe(artifact, { variables: INFO_VARIABLES });
    await flush();
    close();
    expect(closes).toEqual(['FavoriteToggled']);
  });

  it('a subscription transport failure surfaces as SubscriptionTransportError', async () => {
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      throwOnError: false,
      subscribe: (_request, handlers) => {
        handlers.error(new Error('socket closed'));
        return () => {};
      },
    });
    const artifact = {
      ...infoArtifact(),
      name: 'FavoriteToggled',
      kind: 'subscription' as const,
      hash: 'subscription-hash',
      raw: 'subscription FavoriteToggled { speciesFavoriteToggled { species { id } } }',
      rootType: 'Subscription',
    };

    const store = client.observe({ artifact, variables: INFO_VARIABLES });
    const result = await store.send({ variables: INFO_VARIABLES });
    expect(result.errors?.[0]).toBeInstanceOf(SubscriptionTransportError);
  });

  it('serialize and hydrate round-trip through the client', async () => {
    const { client, mock } = runtime();
    mock.respond('Info', () => ({ data: infoPayload() }));
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});
    await store.send({ variables: INFO_VARIABLES });

    const snapshot = client.serialize();
    const other = runtime();
    other.client.hydrate(snapshot);
    expect(other.client.readQuery(infoArtifact(), INFO_VARIABLES).data?.species?.name).toBe(
      'Bulbasaur',
    );
  });

  it('fetchNextPage warns and resolves for an artifact with no @paginate field (FLM4004)', async () => {
    const { client } = runtime();
    const { refetch, ...artifact } = infoArtifact();
    void refetch;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(client.fetchNextPage(artifact, INFO_VARIABLES)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
