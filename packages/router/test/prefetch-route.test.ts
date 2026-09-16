// @vitest-environment jsdom
/**
 * `prefetchRoute`: warming exactly what a navigation will read.
 *
 * The claim is a count. A warm issues the record's **composed loader's own read** (the artifact and
 * the variables the guard will use), so the navigation that follows is answered from the cache and,
 * when the warm is still in flight, joins the request the warm started instead of issuing a second
 * one. The transport below counts every wire request and parks each response, so "the warm was still
 * in flight at the moment of the move" is a state the test controls rather than a race it hopes for.
 */
import {
  cacheDeferredState,
  createClient,
  type Artifact,
  type Client,
  type FieldSpec,
  type IncrementalPatch,
  type QueryResult,
  type TransportFn,
  type TransportResponse,
} from '@flamme/runtime';
import { createApp, type App } from 'vue';
import { createMemoryHistory, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createFlammeRouter } from '../src/auto.js';
import { DataLoaderPlugin } from '../src/loader.js';
import { createComposedPageLoader, createPageLoader, type FlammeRoute } from '../src/define.js';
import { prefetchRoute } from '../src/prefetch-route.js';
import type { RouteQueryLoader } from '../src/loader.js';

/** The masked result of `query Species($id: Int!) { species { name ... @defer { extra } } }`. */
interface SpeciesData {
  readonly species: { readonly name?: string; readonly extra?: string } | null;
}

const EXTRA_DEFER = { label: 'extra', path: ['species'], kind: 'fragment' as const };

const field = (type: string, keyRaw: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({
  type,
  modifiers: type,
  keyRaw,
  visible: true,
  ...extra,
});

const TYPENAME = field('String!', '__typename');

/** The record's composed document: one field on the first payload, one deferred patch. */
function composedArtifact(name = 'ComposedSpecies'): Artifact<'query', SpeciesData> {
  return {
    name,
    kind: 'query',
    hash: `${name}-hash`,
    raw: `query ${name}($id: Int!) { species(id: $id) { name ... @defer(label: "extra") { extra } } }`,
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    deferred: [EXTRA_DEFER],
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: field('Int!', 'id'),
              name: field('String!', 'name'),
              extra: field('String', 'extra', { defer: EXTRA_DEFER }),
            },
          },
        },
      },
    },
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
}

const ID_PARAM = [{ variable: 'id', param: 'id', coercion: 'int' as const }];

/** The record a test warms: the composed loader the guard runs, plus the page's own document. */
function speciesRecord(loader: RouteQueryLoader<unknown>): FlammeRoute {
  return {
    name: 'species',
    path: '/species/:id',
    meta: { flamme: 'page' },
    component: { render: () => null },
    params: ['id'],
    loaders: [{ load: () => loader }],
    composedChain: ['Species'],
  };
}

/** The record's own document loader, for the `meta.pageLoaders` shape (`routing.compose: false`). */
function documentRecord(artifact: Artifact<'query'>): FlammeRoute {
  return {
    name: 'species',
    path: '/species/:id',
    meta: { flamme: 'page' },
    component: { render: () => null },
    params: ['id'],
    loaders: [],
    unattachedLoaders: [{ load: (client: Client) => createPageLoader(client, artifact, ID_PARAM) }],
  };
}

/** An app + router over one route table, with the loader plugin installed in the documented order. */
async function harness(
  client: Client,
  routes: readonly FlammeRoute[],
): Promise<{
  readonly router: Router;
  readonly app: App;
  readonly loaderOf: (name: string) => RouteQueryLoader<unknown> | undefined;
}> {
  const { router, dataLoader } = await createFlammeRouter({
    client,
    history: createMemoryHistory(),
    routes,
  });
  const app = createApp({ render: () => null });
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  return {
    router,
    app,
    loaderOf(name) {
      const record = router.getRoutes().find((entry) => entry.name === name);
      const loaders: unknown = record === undefined ? undefined : Reflect.get(record.meta, 'loaders');
      const first = Array.isArray(loaders) ? loaders[0] : undefined;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's loader is the one the table built
      return typeof first === 'function' ? (first as RouteQueryLoader<unknown>) : undefined;
    },
  };
}

/** A transport that counts every request and parks each one until the test answers it. */
interface ParkedTransport {
  readonly fetch: TransportFn;
  /** How many wire requests were issued. */
  count(): number;
  /** Answers the oldest parked request with a first payload that announces one more part. */
  answer(data: Readonly<Record<string, unknown>>): void;
  /** Delivers the deferred patch of the oldest parked response, ending it. */
  release(patch: IncrementalPatch): void;
  /** How many responses are still streaming (their patch iterable is open). */
  streaming(): number;
}

function parkedTransport(): ParkedTransport {
  const waiting: ((response: TransportResponse) => void)[] = [];
  let delivered: IncrementalPatch | null = null;
  let settlePatch: ((patch: IncrementalPatch) => void) | null = null;
  let calls = 0;
  let open = 0;

  const fetch: TransportFn = () => {
    calls += 1;
    return new Promise<TransportResponse>((resolve) => {
      waiting.push(resolve);
    });
  };

  return {
    fetch,
    count: () => calls,
    streaming: () => open,
    answer(data) {
      const resolve = waiting.shift();
      open += 1;
      resolve?.({
        data,
        hasNext: true,
        patches: (async function* stream(): AsyncGenerator<IncrementalPatch> {
          try {
            yield await new Promise<IncrementalPatch>((settle) => {
              if (delivered !== null) {
                settle(delivered);
                delivered = null;
                return;
              }
              settlePatch = settle;
            });
          } finally {
            open -= 1;
          }
        })(),
      });
    },
    release(patch) {
      // the patch may be released before the response's iterable is read: it waits for the reader
      if (settlePatch === null) {
        delivered = patch;
        return;
      }
      const settle = settlePatch;
      settlePatch = null;
      settle(patch);
    },
  };
}

/** Resolves after the microtask queue and a macrotask, so a request reaches the transport. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Polls a condition across macrotasks; throws rather than hanging when it never holds. */
async function waitFor(predicate: () => boolean, turns = 64): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    if (predicate()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- the turns are ordered, not parallel
    await flush();
  }
  throw new Error('waitFor: the condition never became true');
}

describe('prefetchRoute', () => {
  it('warms the record’s composed document, and the move that follows costs no request', async () => {
    const transport = parkedTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = composedArtifact();
    const loader = createComposedPageLoader(client, artifact, ID_PARAM, ['Species']);
    const { router, app } = await harness(client, [speciesRecord(loader)]);

    // a hover: the target is a location, resolved by the router the app already has
    const warm = prefetchRoute(client, router, router.resolve('/species/2'));
    await flush();
    expect(transport.count()).toBe(1);

    // the reader moves while the warm is still in flight: the navigation's read joins it
    const navigation = router.push('/species/2');
    await flush();
    expect(transport.count()).toBe(1);

    // the first payload answers the navigation while the patch is still on the wire
    transport.answer({ species: { __typename: 'Species', id: 2, name: 'Ivysaur' } });
    await navigation;
    expect(transport.streaming()).toBe(1);

    const state = app.runWithContext(() => loader());
    expect(state.isLoading.value).toBe(false);
    expect(state.data.value?.species?.name).toBe('Ivysaur');
    expect(transport.count()).toBe(1);

    // the deferred target is pending, not answered: the boundary renders its fallback until the
    // patch lands, from the one request the warm started
    expect(cacheDeferredState(client.cache, artifact, { id: 2 })).toEqual({ extra: 'pending' });

    transport.release({
      path: ['species'],
      data: { extra: 'from the patch' },
      label: 'extra',
      hasNext: false,
    });
    await waitFor(() => state.data.value?.species?.extra === 'from the patch');

    expect(transport.count()).toBe(1);
    expect(cacheDeferredState(client.cache, artifact, { id: 2 })).toEqual({ extra: 'ready' });
    await warm;
  });

  it('sends nothing when the cache already answers the record', async () => {
    const transport = parkedTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = composedArtifact();
    const loader = createComposedPageLoader(client, artifact, ID_PARAM, ['Species']);
    const { router } = await harness(client, [speciesRecord(loader)]);

    const warm = prefetchRoute(client, router, '/species/2');
    await flush();
    transport.answer({ species: { __typename: 'Species', id: 2, name: 'Ivysaur' } });
    await flush();
    transport.release({
      path: ['species'],
      data: { extra: 'from the patch' },
      label: 'extra',
      hasNext: false,
    });
    await warm;
    expect(transport.count()).toBe(1);

    // a second warm of the same location is a cache read: `CacheOrNetwork` finds the document
    // complete, and the variables the loader resolves make it the same document
    await prefetchRoute(client, router, '/species/2');
    expect(transport.count()).toBe(1);
  });

  it('warms the record’s own documents when the record composes nothing', async () => {
    const transport = parkedTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = composedArtifact('ParticipantSpecies');
    const { router } = await harness(client, [documentRecord(artifact)]);

    const warm = prefetchRoute(client, router, '/species/2');
    await flush();
    expect(transport.count()).toBe(1);

    transport.answer({ species: { __typename: 'Species', id: 2, name: 'Ivysaur' } });
    await flush();
    transport.release({
      path: ['species'],
      data: { extra: 'from the patch' },
      label: 'extra',
      hasNext: false,
    });
    await warm;

    // the read is the record's own loader read: same artifact, same coerced variables
    expect(client.readQuery(artifact, { id: 2 }).data?.species?.name).toBe('Ivysaur');
  });

  it('resolves with no reads for a location whose record carries no loader', async () => {
    const transport = parkedTransport();
    const client = createClient({ fetch: transport.fetch });
    const { router } = await harness(client, [
      { name: 'empty', path: '/empty', meta: { flamme: 'page' }, component: { render: () => null } },
    ]);

    const results: readonly QueryResult[] = await prefetchRoute(client, router, '/empty');
    expect(results).toEqual([]);
    expect(transport.count()).toBe(0);
  });
});
