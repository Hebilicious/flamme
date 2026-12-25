// @vitest-environment jsdom
/**
 * One composed request per navigation, through a real router and a counting transport
 * (`research/route-composition-design.md` §3.2, §3.4).
 *
 * The three records are the fixture chain - a layout, a page and a route group - and the composed
 * artifacts are the compiler's own: `planComposition` merges the participant documents,
 * `compileDocuments(config, { routeDocuments })` compiles the project plus those composed documents
 * and returns the compiler's IR, and the transport counts every wire request. Nothing here is a
 * stub of the composed artifact, so the counts below are counts of real `client.query` calls over a
 * real cache.
 *
 * The claims:
 *
 * 1. a cold navigation of the three-document chain issues **one** request, and both the layout's own
 *    document read and the page's `usePageQuery()` resolve from the composed write with none;
 * 2. a param change issues one more;
 * 3. a warm cache and back/forward issue none;
 * 4. a route whose composition fell back keeps the per-document topology: one request per document,
 *    issued concurrently.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compileDocuments,
  formatDiagnostics,
  hasErrors,
  resolveConfig,
  toPosix,
  type IrDocument,
  type RawDocument,
} from '@flamme-graphql/core';
import type {
  Artifact,
  Client,
  FieldSpec,
  IncrementalPatch,
  TransportFn,
} from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { parse } from 'graphql';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFlammeRouter, usePageQuery } from '../src/auto.js';
import type { RouteQueryHandle } from '../src/query.js';
import { composedRecordsOf, planComposition } from '../src/compose-documents.js';
import {
  composedRequestInFlight,
  createComposedPageLoader,
  createPageLoader,
  type FlammeLoaderDefinition,
  type FlammeRoute,
} from '../src/define.js';
import { QueryLoaderError } from '../src/loader.js';
import { planRoutes } from '../src/routes-plan.js';
import { waitFor } from './harness.js';

const SCHEMA = [
  'type Query { site: Site species(id: Int!): Species }',
  'type Site { name: String tagline: String }',
  'type Species { id: ID name: String }',
].join(' ');

const CHROME = 'query Chrome { site { name } }';
const SPECIES = 'query Species($id: Int!) { species(id: $id) { id name } }';

/** The page's own document, the deepest participant of the chain. */
const PANEL = 'query Panel($id: Int!) { species(id: $id) { id name } }';
const BODY = 'query Body { site { tagline } }';

/**
 * The throwaway project the compiler reads: one file per page surface of the fixture tree. It is
 * written once, at collection, because `planRoutes` and `compileDocuments` describe one project
 * (a compile reads what the planner planned, not a restatement of it).
 */
const PROJECT_DIR = mkdtempSync(join(tmpdir(), 'flamme-composed-requests-'));

/** One page component; the compiler parses it as an SFC, so it needs a block. */
const PAGE_COMPONENT = '<template><RouterView /></template>\n';

/** The pages tree the planner reads: a root layout, a page and a route group under the page. */
const PAGE_FILES: Readonly<Record<string, string>> = {
  'src/pages/index.vue': PAGE_COMPONENT,
  'src/pages/+layout.vue': PAGE_COMPONENT,
  'src/pages/+layout.gql': CHROME,
  'src/pages/[id].vue': PAGE_COMPONENT,
  'src/pages/[id]/+layout.vue': PAGE_COMPONENT,
  'src/pages/[id]/+layout.gql': SPECIES,
  'src/pages/[id]/(body)/+layout.vue': PAGE_COMPONENT,
  'src/pages/[id]/(body)/+layout.gql': BODY,
  'src/pages/[id]/(body)/panel.vue': PAGE_COMPONENT,
  'src/pages/[id]/(body)/panel/+page.gql': PANEL,
};

for (const [path, content] of Object.entries(PAGE_FILES)) {
  const target = join(PROJECT_DIR, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

/**
 * jsdom installs its own `URL`, bound to the document's `http://localhost` base, so a relative
 * resolution against a module's `file:` URL yields an http URL and `@flamme-graphql/core`'s own
 * `nativeModulePath()` cannot find the built binding in this environment. `FLAMME_NATIVE_PATH` is
 * the loader's documented seam for exactly that; the path is built with node's `fileURLToPath` on
 * this file's URL string, never through jsdom's `URL`.
 */
const NATIVE_MODULE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../core/native/flamme.node',
);

beforeAll(() => {
  process.env['FLAMME_NATIVE_PATH'] = NATIVE_MODULE;
});

afterAll(() => {
  delete process.env['FLAMME_NATIVE_PATH'];
  rmSync(PROJECT_DIR, { recursive: true, force: true });
});

const CONFIG = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, PROJECT_DIR);

/** The pages tree as `planRoutes` takes it: absolute posix path -> the file's text. */
const FILES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PAGE_FILES).map(([path, content]) => [toPosix(join(PROJECT_DIR, path)), content]),
);

/** One participant document, as the compiler extracts it. */
function rawDocument(name: string, raw: string, relativePath: string): RawDocument {
  const ast = parse(raw);
  return {
    name,
    kind: 'query',
    raw,
    file: toPosix(join(PROJECT_DIR, relativePath)),
    relativePath,
    surface: 'file',
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: Array.from({ length: raw.length + 1 }, (_, index) => index),
    ast,
    source: raw,
  };
}

const DOCUMENTS: readonly RawDocument[] = [
  rawDocument('Chrome', CHROME, 'src/pages/+layout.gql'),
  rawDocument('Species', SPECIES, 'src/pages/[id]/+layout.gql'),
  rawDocument('Body', BODY, 'src/pages/[id]/(body)/+layout.gql'),
  rawDocument('Panel', PANEL, 'src/pages/[id]/(body)/panel/+page.gql'),
];

const PLAN = planRoutes({
  config: CONFIG,
  projectDir: toPosix(PROJECT_DIR),
  runtimeDir: toPosix(CONFIG.runtimeDir),
  files: FILES,
  documents: DOCUMENTS,
});

const COMPOSITION = planComposition({ plan: PLAN, documents: DOCUMENTS, config: CONFIG });

/**
 * The emitted artifact module of one compiled document: the compiler's IR plus the emitter's own
 * literal members, which is the one boundary the test restates here.
 */
function artifactOf(document: IrDocument): Artifact<'query'> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the artifact module is the IR document plus the emitter's literals
  return { ...document, stripVariables: [] } as unknown as Artifact<'query'>;
}

/** Every compiled document of the fixture, keyed by name: one compile serves every test. */
let compiled: Promise<ReadonlyMap<string, Artifact<'query'>>> | undefined;

function compiledArtifacts(): Promise<ReadonlyMap<string, Artifact<'query'>>> {
  compiled ??= (async () => {
    const result = await compileDocuments(CONFIG, { routeDocuments: COMPOSITION.documents });
    if (hasErrors(result.diagnostics)) {
      throw new Error(
        `the fixture project did not compile:\n${formatDiagnostics(result.diagnostics)}`,
      );
    }
    return new Map(result.documents.map((document) => [document.name, artifactOf(document)]));
  })();
  return compiled;
}

/** The composed artifact of one record: the document its composed loader runs. */
async function composedArtifactOf(record: string): Promise<Artifact<'query'>> {
  const composed = composedRecordsOf(COMPOSITION, record)[0];
  if (composed === undefined) {
    throw new Error(`the fixture composition lost the record "${record}"`);
  }
  const artifact = (await compiledArtifacts()).get(composed.name);
  if (artifact === undefined) {
    throw new Error(`the compiler returned no artifact "${composed.name}"`);
  }
  return artifact;
}

/** The artifact of one participant document: what `routing.compose: 'document'` would load. */
async function participantArtifactOf(name: string): Promise<Artifact<'query'>> {
  const artifact = (await compiledArtifacts()).get(name);
  if (artifact === undefined) {
    throw new Error(`the compiler returned no artifact "${name}"`);
  }
  return artifact;
}

/** A loader definition for one document, the way the generated module writes it. */
function documentLoader(
  artifact: Artifact<'query'>,
  params: readonly {
    readonly variable: string;
    readonly param: string;
    readonly coercion: 'int' | undefined;
  }[],
): FlammeLoaderDefinition {
  return { load: (client: Client) => createPageLoader(client, artifact, [...params]) };
}

/** The generated-shaped route table: composed loaders in `loaders`, document loaders in `unattachedLoaders`. */
async function routeTable(): Promise<readonly FlammeRoute[]> {
  const chrome = await composedArtifactOf('+layout');
  const species = await composedArtifactOf('[id].+layout');
  const body = await composedArtifactOf('[id].(body).+layout');
  const panel = await composedArtifactOf('[id].(body).panel');
  const idParam = [{ variable: 'id', param: 'id', coercion: 'int' as const }];
  const chromeDoc = await participantArtifactOf('Chrome');
  const speciesDoc = await participantArtifactOf('Species');
  const bodyDoc = await participantArtifactOf('Body');
  const panelDoc = await participantArtifactOf('Panel');
  const composed = (record: string, artifact: Artifact<'query'>): FlammeLoaderDefinition => ({
    load: (client: Client) =>
      createComposedPageLoader(
        client,
        artifact,
        composedRecordsOf(COMPOSITION, record)[0]?.params ?? [],
        composedRecordsOf(COMPOSITION, record)[0]?.chain ?? [],
      ),
  });
  return [
    {
      name: '+layout',
      path: '/',
      component: defineComponent({ name: 'Layout', render: () => h(RouterView) }),
      params: [],
      meta: { flamme: 'layout' },
      loaders: [composed('+layout', chrome)],
      unattachedLoaders: [documentLoader(chromeDoc, [])],
      composedChain: composedRecordsOf(COMPOSITION, '+layout')[0]?.chain ?? [],
    },
    {
      name: '[id].+layout',
      path: '/:id',
      parent: '+layout',
      segment: ':id',
      component: defineComponent({ name: 'Container', render: () => h(RouterView) }),
      params: ['id'],
      meta: { flamme: 'layout' },
      loaders: [composed('[id].+layout', species)],
      unattachedLoaders: [documentLoader(speciesDoc, idParam)],
      composedChain: composedRecordsOf(COMPOSITION, '[id].+layout')[0]?.chain ?? [],
    },
    {
      name: '[id].(body).+layout',
      path: '/:id',
      parent: '[id].+layout',
      segment: '',
      component: defineComponent({ name: 'Group', render: () => h(RouterView) }),
      params: ['id'],
      meta: { flamme: 'layout' },
      loaders: [composed('[id].(body).+layout', body)],
      unattachedLoaders: [documentLoader(bodyDoc, idParam)],
      composedChain: firstComposed(COMPOSITION, '[id].(body).+layout')?.chain ?? [],
    },
    {
      name: '[id].(body).panel',
      path: '/:id/panel',
      parent: '[id].(body).+layout',
      segment: 'panel',
      component: defineComponent({ name: 'Panel', render: () => h(RouterView) }),
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [composed('[id].(body).panel', panel)],
      unattachedLoaders: [documentLoader(panelDoc, idParam)],
      composedChain: firstComposed(COMPOSITION, '[id].(body).panel')?.chain ?? [],
    },
  ];
}

/** The route table of the fallback: two document loaders, exactly as before composition. */
async function fallbackTable(): Promise<readonly FlammeRoute[]> {
  const chrome = await participantArtifactOf('Chrome');
  const species = await participantArtifactOf('Species');
  return [
    {
      name: '+layout',
      path: '/',
      component: defineComponent({ name: 'Layout', render: () => h(RouterView) }),
      params: [],
      meta: { flamme: 'layout' },
      loaders: [documentLoader(chrome, [])],
    },
    {
      name: '[id].+layout',
      path: '/:id',
      parent: '+layout',
      segment: ':id',
      component: defineComponent({ name: 'Container', render: () => null }),
      params: ['id'],
      meta: { flamme: 'layout' },
      loaders: [documentLoader(species, [{ variable: 'id', param: 'id', coercion: 'int' }])],
    },
  ];
}

/** One recorded wire request. */
interface WireCall {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A transport that records every request and holds each one until the test releases it. */
interface Counting {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  /** How many requests were issued before any of them answered. */
  inFlight(): number;
  release(): Promise<void>;
  count(name: string): number;
}

/** Answers every request with the fixture payload, after the test releases it. */
function countingTransport(): Counting {
  const calls: WireCall[] = [];
  let pending: (() => void)[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    return new Promise((resolve) => {
      pending.push(() =>
        resolve({
          data: {
            site: { name: 'Flamme', tagline: 'GraphQL for Vue' },
            species: { id: 1, name: 'Bulbasaur' },
          },
        }),
      );
    });
  };
  return {
    fetch,
    calls,
    inFlight: () => pending.length,
    async release() {
      const current = pending;
      pending = [];
      for (const settle of current) {
        settle();
      }
      await nextTick();
    },
    count: (name) => calls.filter((call) => call.name === name).length,
  };
}

/**
 * Waits until the transport has recorded `count` requests, then lets any further loader start.
 *
 * The macrotask after the wait is what makes the count assertion meaningful: every loader the guard
 * starts does so before the first response arrives, so a second request that never appears by then
 * is a request that was never issued.
 */
async function waitForRequests(transport: Counting, count: number): Promise<void> {
  await waitFor(() => transport.calls.length >= count);
  await new Promise((resolve) => setTimeout(resolve, 20));
}

/** The `species.name` one handle's data carries, or `undefined` for any other shape. */
function speciesNameOf(data: unknown): string | undefined {
  const name = speciesFieldOf(data, 'name');
  return typeof name === 'string' ? name : undefined;
}

/** One field from `data.species`, or `undefined` when absent. */
function speciesFieldOf(data: unknown, field: string): unknown {
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const species: unknown = Reflect.get(data, 'species');
  if (typeof species !== 'object' || species === null) {
    return undefined;
  }
  return Reflect.get(species, field);
}

/** Builds a visible non-null scalar `FieldSpec` for hand-authored test artifacts. */
function scalarField(type: string, keyRaw: string): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true };
}

/** The materialised `meta.pageLoaders` of one route record, as `defineFlammeRoutes` builds them. */
function pageLoadersOf(
  meta: unknown,
): readonly { readonly artifact: Artifact<'query'> }[] | undefined {
  if (typeof meta !== 'object' || meta === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(meta, 'pageLoaders');
  return Array.isArray(value)
    ? (value as readonly { readonly artifact: Artifact<'query'> }[])
    : undefined;
}

/** What a mounted app exposes to a test. */
interface Mounted {
  readonly router: Router;
  readonly client: Client;
  readonly app: App;
  /** The navigation, unresolved until the transport releases the requests it started. */
  readonly navigation: Promise<unknown>;
  /** The injections `usePageQuery()` performed, one per component that called it. */
  readonly reads: {
    count: number;
    errors: unknown[];
    /** Every handle a component received, keyed by the record that rendered it. */
    handles: { readonly record: string; readonly handle: RouteQueryHandle<unknown> }[];
  };
  dispose(): void;
}

/**
 * Mounts the route table against the real client and starts one navigation.
 *
 * Every matched component calls `usePageQuery()` in its own setup - exactly as a generated page
 * does - so the records' own document loaders are exercised through `meta.pageLoaders` after the
 * navigation settles. The navigation is deliberately left pending: the caller counts the requests
 * the guard started before it releases them.
 */
async function mount(
  transport: Counting,
  table: readonly FlammeRoute[],
  path: string,
): Promise<Mounted> {
  const flamme = createFlamme({ fetch: transport.fetch });
  const reads = {
    count: 0,
    errors: [] as unknown[],
    handles: [] as { readonly record: string; readonly handle: RouteQueryHandle<unknown> }[],
  };
  const components = table.map((route) =>
    Object.assign({}, route, {
      component: defineComponent({
        name: `Record_${route.name}`,
        setup() {
          try {
            const pageLoaderDef = (route.unattachedLoaders ?? route.loaders ?? [])[0];
            const loaded = pageLoaderDef?.load(flamme.client);
            const firstLoader = Array.isArray(loaded) ? loaded[0] : loaded;
            const ownArtifact = firstLoader?.artifact ?? {
              name: 'Carrier',
              kind: 'query' as const,
              hash: 'carrier',
              raw: 'query Carrier { __typename }',
              rootType: 'Query',
              selection: {},
              stripVariables: [],
              pluginData: {},
            };
            const handle = route.meta.flamme === 'page' ? usePageQuery(ownArtifact) : undefined;
            if (handle !== undefined) {
              reads.handles.push({ record: route.name, handle });
              reads.count += 1;
            }
          } catch (error) {
            reads.errors.push(error);
          }
          return undefined;
        },
        render: () => h(RouterView),
      }),
    }),
  );
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: components,
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, created.dataLoader());
  app.use(created.router);
  app.mount(document.createElement('div'));
  const navigation = created.router.push(path);
  await nextTick();
  return {
    router: created.router,
    client: flamme.client,
    app,
    navigation,
    reads,
    dispose: () => {
      app.unmount();
      flamme.dispose();
    },
  };
}

/** The single composition of one record: the shape every single-schema test asserts. */
function firstComposed(
  composition: Parameters<typeof composedRecordsOf>[0],
  record: string,
): ReturnType<typeof composedRecordsOf>[number] | undefined {
  return composedRecordsOf(composition, record)[0];
}

describe('a three-document chain', () => {
  it('issues exactly one composed request, and the component reads cost none', async () => {
    const table = await routeTable();
    expect(firstComposed(COMPOSITION, '[id].(body).panel')?.chain).toEqual([
      'Chrome',
      'Species',
      'Body',
      'Panel',
    ]);
    const transport = countingTransport();
    const app = await mount(transport, table, '/1/panel');

    await waitForRequests(transport, 1);
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]?.name).toBe(firstComposed(COMPOSITION, '[id].(body).panel')?.name);
    expect(transport.calls[0]?.variables).toEqual({ id: 1 });

    await transport.release();
    await app.navigation;
    await app.router.isReady();
    expect(app.reads.errors).toEqual([]);
    expect(app.reads.count).toBe(1);
    expect(transport.calls).toHaveLength(1);
    const pageRecord = app.router.getRoutes().find((record) => record.name === '[id].(body).panel');
    const pageLoaders = pageLoadersOf(pageRecord?.meta);
    expect(pageLoaders?.[0]?.artifact.hash).toBe((await participantArtifactOf('Panel')).hash);
    expect(pageLoaders?.[0]?.artifact.hash).not.toBe(
      (await composedArtifactOf('[id].(body).panel')).hash,
    );
    const species = app.client.readQuery(await participantArtifactOf('Species'), { id: 1 });
    expect(species.data).not.toBeNull();
    const chrome = app.client.readQuery(await participantArtifactOf('Chrome'), {});
    expect(chrome.data).not.toBeNull();
    expect(
      app.client.readQuery(await participantArtifactOf('Species'), { id: 1 }).data,
    ).not.toBeNull();
    expect(
      app.client.readQuery(await participantArtifactOf('Body'), { id: 1 }).data,
    ).not.toBeNull();
    expect(transport.calls).toHaveLength(1);

    app.dispose();
  });

  it('issues one more request for a parameter change, and none on a warm cache or on back', async () => {
    const table = await routeTable();
    const transport = countingTransport();
    const app = await mount(transport, table, '/1/panel');
    await waitForRequests(transport, 1);
    await transport.release();
    await app.navigation;
    await app.router.isReady();
    expect(transport.calls).toHaveLength(1);

    const second = app.router.push('/2/panel');
    await waitForRequests(transport, 2);
    expect(transport.calls).toHaveLength(2);
    expect(transport.calls[1]?.variables).toEqual({ id: 2 });
    await transport.release();
    await second;
    await waitFor(() => app.router.currentRoute.value.params['id'] === '2');

    app.router.back();
    await nextTick();
    expect(transport.calls).toHaveLength(2);
    await transport.release();
    await waitFor(() => app.router.currentRoute.value.params['id'] === '1');
    expect(transport.calls).toHaveLength(2);

    app.dispose();
  });
});

describe('a composed navigation whose response is still streaming', () => {
  it('keeps the page’s own read from issuing its own request, and fills it from the patch', async () => {
    const table = await routeTable();
    const releases: (() => void)[] = [];
    const calls: WireCall[] = [];
    const transport: TransportFn = (request) => {
      calls.push({ name: request.operationName, variables: request.variables });
      return Promise.resolve({
        data: {
          site: { name: 'Flamme', tagline: 'GraphQL for Vue' },
          species: { id: 1, name: 'Bulbasaur' },
        },
        hasNext: true,
        patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
          await new Promise<void>((resolve) => {
            releases.push(resolve);
          });
          yield {
            path: [],
            data: {
              site: { name: 'Flamme', tagline: 'GraphQL for Vue' },
              species: { id: 1, name: 'Bulbasaur', types: ['Grass'] },
            },
            hasNext: false,
          };
        })(),
      });
    };
    const counting: Counting = {
      fetch: transport,
      calls,
      inFlight: () => releases.length,
      release: async () => {
        for (const release of releases.splice(0)) {
          release();
        }
        await nextTick();
      },
      count: (name) => calls.filter((call) => call.name === name).length,
    };
    const app = await mount(counting, table, '/1/panel');

    await waitForRequests(counting, 1);
    expect(calls).toHaveLength(1);

    await counting.release();
    await app.navigation;
    await app.router.isReady();
    await nextTick();
    const page = app.reads.handles.find((entry) => entry.record === '[id].(body).panel')?.handle;
    expect(speciesNameOf(page?.data.value)).toBe('Bulbasaur');
    expect(calls).toHaveLength(1);

    app.dispose();
  });

  it('keeps composedRequestInFlight active across @defer patches so usePageQuery sends no participant request', async () => {
    const speciesField: FieldSpec = {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id)',
      visible: true,
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: scalarField('Int', 'id'),
          name: scalarField('String', 'name'),
          height: {
            ...scalarField('Int', 'height'),
            defer: { kind: 'fragment', label: 'a', path: ['species'] },
          },
          weight: {
            ...scalarField('Int', 'weight'),
            defer: { kind: 'fragment', label: 'b', path: ['species'] },
          },
        },
      },
    };
    const deferredSpecs = [
      { kind: 'fragment' as const, label: 'a', path: ['species'] },
      { kind: 'fragment' as const, label: 'b', path: ['species'] },
    ];
    const idInput = { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} };
    const deferredComposed: Artifact<'query', Record<string, unknown>> = {
      name: 'RouteDeferredStats',
      kind: 'query',
      hash: 'route-deferred-stats-hash',
      raw: 'query RouteDeferredStats($id: Int!) { site { name } species(id: $id) { id name ... @defer(label: "a") { height } ... @defer(label: "b") { weight } } }',
      rootType: 'Query',
      selection: {
        fields: {
          site: {
            type: 'Site',
            modifiers: 'Site',
            keyRaw: 'site',
            visible: true,
            selection: { fields: { name: scalarField('String', 'name') } },
          },
          species: speciesField,
        },
      },
      deferred: deferredSpecs,
      stripVariables: [],
      pluginData: {},
      input: idInput,
    };
    const deferredParticipant: Artifact<'query', Record<string, unknown>> = {
      name: 'SpeciesDeferredStats',
      kind: 'query',
      hash: 'species-deferred-stats-hash',
      raw: 'query SpeciesDeferredStats($id: Int!) { species(id: $id) { id name ... @defer(label: "a") { height } ... @defer(label: "b") { weight } } }',
      rootType: 'Query',
      selection: { fields: { species: speciesField } },
      deferred: deferredSpecs,
      stripVariables: [],
      pluginData: {},
      input: idInput,
    };

    const calls: WireCall[] = [];
    let releaseInitial: (() => void) | undefined;
    let releasePatch1: (() => void) | undefined;
    let releasePatch2: (() => void) | undefined;
    const transport: TransportFn = async (request) => {
      calls.push({ name: request.operationName, variables: request.variables });
      await new Promise<void>((resolve) => {
        releaseInitial = resolve;
      });
      return {
        data: {
          site: { name: 'Flamme' },
          species: { __typename: 'Species', id: request.variables['id'], name: 'Bulbasaur' },
        },
        hasNext: true,
        patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
          await new Promise<void>((resolve) => {
            releasePatch1 = resolve;
          });
          yield { path: ['species'], label: 'a', data: { height: 7 }, hasNext: true };
          await new Promise<void>((resolve) => {
            releasePatch2 = resolve;
          });
          yield { path: ['species'], label: 'b', data: { weight: 69 }, hasNext: false };
        })(),
      };
    };

    const idParam = [{ variable: 'id', param: 'id', coercion: 'int' as const }];
    const deferredRoutes: readonly FlammeRoute[] = [
      {
        name: '+layout',
        path: '/',
        component: defineComponent({ name: 'Layout', render: () => h(RouterView) }),
        params: [],
        meta: { flamme: 'layout' },
        loaders: [
          {
            load: (c: Client) =>
              createComposedPageLoader(c, deferredComposed, [], ['Layout'], true),
          },
        ],
        composedChain: ['Layout'],
      },
      {
        name: 'stats.[id]',
        path: '/stats/:id',
        parent: '+layout',
        segment: 'stats/:id',
        component: defineComponent({ name: 'Stats', render: () => h(RouterView) }),
        params: ['id'],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (c: Client) =>
              createComposedPageLoader(
                c,
                deferredComposed,
                idParam,
                ['Layout', 'SpeciesDeferredStats'],
                true,
              ),
          },
        ],
        unattachedLoaders: [
          {
            load: (c: Client) => createPageLoader(c, deferredParticipant, idParam, undefined, true),
          },
        ],
        composedChain: ['Layout', 'SpeciesDeferredStats'],
      },
    ];

    const counting: Counting = {
      fetch: transport,
      calls,
      inFlight: () => 0,
      release: () => Promise.resolve(),
      count: (name) => calls.filter((call) => call.name === name).length,
    };
    const app = await mount(counting, deferredRoutes, '/stats/1');
    await app.navigation;
    await app.router.isReady();
    await waitFor(() => calls.length === 1);
    expect(composedRequestInFlight(app.router.currentRoute.value)).toBe(true);
    expect(calls.map((c) => c.name)).toEqual(['RouteDeferredStats']);

    releaseInitial?.();
    const page = app.reads.handles.find((entry) => entry.record === 'stats.[id]')?.handle;
    await waitFor(() => speciesNameOf(page?.data.value) === 'Bulbasaur');
    await nextTick();
    expect(composedRequestInFlight(app.router.currentRoute.value)).toBe(true);
    expect(calls.map((c) => c.name)).toEqual(['RouteDeferredStats']);

    releasePatch1?.();
    await waitFor(() => speciesFieldOf(page?.data.value, 'height') === 7);
    await nextTick();
    expect(composedRequestInFlight(app.router.currentRoute.value)).toBe(true);
    expect(calls.map((c) => c.name)).toEqual(['RouteDeferredStats']);

    releasePatch2?.();
    await waitFor(() => speciesFieldOf(page?.data.value, 'weight') === 69);
    await waitFor(() => !composedRequestInFlight(app.router.currentRoute.value));
    expect(calls.map((c) => c.name)).toEqual(['RouteDeferredStats']);

    app.dispose();
  });

  it('clears composedRequestInFlight when a deferred stream fails or is cancelled', async () => {
    const speciesField: FieldSpec = {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id)',
      visible: true,
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: scalarField('Int', 'id'),
          name: scalarField('String', 'name'),
          height: scalarField('Int', 'height'),
        },
      },
    };
    const deferredComposed: Artifact<'query', Record<string, unknown>> = {
      name: 'RouteDeferredCleanup',
      kind: 'query',
      hash: 'route-deferred-cleanup-hash',
      raw: 'query RouteDeferredCleanup($id: Int!) { species(id: $id) { id name ... @defer(label: "a") { height } } }',
      rootType: 'Query',
      selection: { fields: { species: speciesField } },
      deferred: [{ kind: 'fragment', label: 'a', path: ['species'] }],
      stripVariables: [],
      pluginData: {},
      input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
    };

    const participantCleanup: Artifact<'query', Record<string, unknown>> = {
      ...deferredComposed,
      name: 'ParticipantDeferredCleanup',
      hash: 'participant-deferred-cleanup-hash',
    };

    let failPatch: ((err: Error) => void) | undefined;
    let firstAborted = false;
    let callIndex = 0;
    const calls: WireCall[] = [];
    const transport: TransportFn = (request, signal) => {
      callIndex += 1;
      const currentCall = callIndex;
      calls.push({ name: request.operationName, variables: request.variables });
      if (currentCall === 1) {
        return Promise.resolve({
          data: {
            species: { __typename: 'Species', id: request.variables['id'], name: 'Bulbasaur' },
          },
          hasNext: true,
          patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
            await new Promise<void>((_, reject) => {
              if (signal.aborted) {
                firstAborted = true;
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
                return;
              }
              signal.addEventListener('abort', () => {
                firstAborted = true;
                reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
              });
            });
            yield { path: ['species'], label: 'a', data: { height: 7 }, hasNext: false };
          })(),
        });
      }
      return Promise.resolve({
        data: { species: { __typename: 'Species', id: request.variables['id'], name: 'Ivysaur' } },
        hasNext: true,
        patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
          await new Promise<void>((_, reject) => {
            failPatch = reject;
          });
          yield { path: ['species'], label: 'a', data: { height: 10 }, hasNext: false };
        })(),
      });
    };

    const idParam = [{ variable: 'id', param: 'id', coercion: 'int' as const }];
    const routes: readonly FlammeRoute[] = [
      {
        name: 'stats.[id]',
        path: '/stats/:id',
        component: defineComponent({ name: 'Stats', render: () => h(RouterView) }),
        params: ['id'],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (c: Client) =>
              createComposedPageLoader(c, deferredComposed, idParam, [
                'ParticipantDeferredCleanup',
              ]),
          },
        ],
        unattachedLoaders: [
          { load: (c: Client) => createPageLoader(c, participantCleanup, idParam) },
        ],
        composedChain: ['ParticipantDeferredCleanup'],
      },
    ];
    const counting: Counting = {
      fetch: transport,
      calls,
      inFlight: () => 0,
      release: () => Promise.resolve(),
      count: (name) => calls.filter((call) => call.name === name).length,
    };

    const app = await mount(counting, routes, '/stats/1');
    await app.navigation;
    await app.router.isReady();
    const firstRoute = app.router.currentRoute.value;
    expect(composedRequestInFlight(firstRoute)).toBe(true);
    expect(calls.map((call) => call.name)).toEqual(['RouteDeferredCleanup']);

    const secondNav = app.router.push('/stats/2');
    await waitFor(() => firstAborted);
    await waitFor(() => !composedRequestInFlight(firstRoute));
    await secondNav;
    const secondRoute = app.router.currentRoute.value;
    expect(composedRequestInFlight(secondRoute)).toBe(true);
    expect(calls.map((call) => call.name)).toEqual([
      'RouteDeferredCleanup',
      'RouteDeferredCleanup',
    ]);

    failPatch?.(new Error('stream interrupted'));
    await waitFor(() => !composedRequestInFlight(secondRoute));
    await nextTick();
    expect(composedRequestInFlight(secondRoute)).toBe(false);
    expect(calls.map((call) => call.name)).toEqual([
      'RouteDeferredCleanup',
      'RouteDeferredCleanup',
    ]);

    app.dispose();
  });
});

describe('a composed navigation whose request fails', () => {
  it('surfaces the composed failure through the page’s own handle', async () => {
    const table = await routeTable();
    const calls: WireCall[] = [];
    const counting: Counting = {
      fetch: (request) => {
        calls.push({ name: request.operationName, variables: request.variables });
        return Promise.resolve({
          data: null,
          errors: [{ message: 'No Pokémon found with id 152' }],
        });
      },
      calls,
      inFlight: () => 0,
      release: () => Promise.resolve(),
      count: (name) => calls.filter((call) => call.name === name).length,
    };
    const app = await mount(counting, table, '/1/panel');
    await app.navigation;
    await app.router.isReady();
    await nextTick();

    expect(calls).toHaveLength(1);
    const page = app.reads.handles.find((entry) => entry.record === '[id].(body).panel')?.handle;
    expect(page?.loaderError.value).toBeInstanceOf(QueryLoaderError);
    expect(page?.errors.value?.map((error) => error.message)).toContain(
      'No Pokémon found with id 152',
    );

    app.dispose();
  });
});

describe('a carrier page with no document of its own', () => {
  it('reports FLM4010 instead of reading the composed artifact', async () => {
    const chrome = await participantArtifactOf('Chrome');
    const table: readonly FlammeRoute[] = [
      {
        name: 'carrier',
        path: '/carrier',
        component: defineComponent({ name: 'Carrier', render: () => null }),
        params: [],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (client: Client) => createComposedPageLoader(client, chrome, [], ['Chrome']),
          },
        ],
        composedChain: ['Chrome'],
      },
    ];
    const transport = countingTransport();
    const app = await mount(transport, table, '/carrier');
    await waitForRequests(transport, 1);
    await transport.release();
    await app.navigation;
    await app.router.isReady();
    await nextTick();

    const record = app.router.getRoutes().find((entry) => entry.name === 'carrier');
    expect(pageLoadersOf(record?.meta)).toBeUndefined();
    expect(app.reads.errors).toHaveLength(1);
    expect(String(app.reads.errors[0])).toMatch(/FLM4010/u);
    app.dispose();
  });
});

describe('a route that fell back to per-document loaders', () => {
  it('issues one request per document, concurrently', async () => {
    const table = await fallbackTable();
    const transport = countingTransport();
    const app = await mount(transport, table, '/1');

    await waitForRequests(transport, 2);
    expect(transport.calls).toHaveLength(2);
    expect(transport.inFlight()).toBe(2);
    expect(transport.calls.map((call) => call.name).toSorted()).toEqual(['Chrome', 'Species']);

    await transport.release();
    await app.navigation;
    await app.router.isReady();
    expect(transport.calls).toHaveLength(2);

    app.dispose();
  });
});
