/**
 * The multi-client branches `spec/spec.md` §4.10 adds, at the seams the end-to-end suites do not
 * reach: every config refusal, the ownership diagnostics, the synthesized root of the generated tree
 * and the driver paths that exist for one caller only (a planned composition, a check run, a
 * second run's cache).
 */

import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  emitAggregateManifest,
  emitClientBindings,
  emitClientsModule,
  emitRootIndex,
  emitRootTsconfig,
  mergeAmbient,
  rootOwnedPath,
  type ClientAmbientDeclaration,
} from '../src/client-tree.js';
import {
  clientOwnershipDiagnostics,
  claimingClients,
  documentCandidatesOf,
} from '../src/clients.js';
import {
  clientConfig,
  clientRuntimeDirName,
  clientsOf,
  isMultiClient,
  resolveConfig,
} from '../src/config.js';
import {
  compileDocuments,
  compileProject,
  generate,
  type GenerateOptions,
} from '../src/generate.js';
import type { CompilerPlugin } from '../src/plugins/host.js';
import { createFixtureProject } from './fixtures.js';

const SHOP_SCHEMA =
  'type Query { product(id: ID!): Product }\ntype Product { id: ID! name: String! }';
const CMS_SCHEMA =
  'type Query { page(slug: String!): Page }\ntype Page { slug: String! title: String! }';

const SHOP_QUERY = 'query Product($id: ID!) { product(id: $id) { id name } }';
const CMS_QUERY = 'query Page($slug: String!) { page(slug: $slug) { slug title } }';

/** A two-client project with one document each. */
async function project(extra: Readonly<Record<string, string>> = {}) {
  return createFixtureProject({
    'schema/shop.graphql': SHOP_SCHEMA,
    'schema/cms.graphql': CMS_SCHEMA,
    'src/shop/Product.gql': SHOP_QUERY,
    'src/cms/Page.gql': CMS_QUERY,
    ...extra,
  });
}

/** The two-client config, with `clients` overridable per case. */
function configOf(
  root: string,
  clients: Record<string, unknown> = {
    shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
    cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
  },
  extra: Record<string, unknown> = {},
) {
  const raw: Record<string, unknown> = { clients, ...extra };
  return resolveConfig(raw, root);
}

/** One client's contribution to `mergeAmbient`, as the driver builds it. */
function declaration(client: string, name: string, imported: boolean): ClientAmbientDeclaration {
  return {
    client,
    name,
    filename: `${name}.gql`,
    modulePath: `./${client}/artifacts/${name}`,
    imported,
  };
}

describe('the clients config refusals', () => {
  it('rejects a clients record that is not an object of configs', async () => {
    const root = await project();
    try {
      const notAnObject: Record<string, unknown> = { clients: [] };
      const empty: Record<string, unknown> = { clients: {} };
      expect(() => resolveConfig(notAnObject, root.root)).toThrowError(
        /"clients" must be an object/u,
      );
      expect(() => resolveConfig(empty, root.root)).toThrowError(/at least one client/u);
    } finally {
      await root.dispose();
    }
  });

  it('rejects every top-level option the clients record replaces', async () => {
    const root = await project();
    try {
      const cases: [Record<string, unknown>, RegExp][] = [
        [{ schemaPath: './schema/shop.graphql' }, /"schemaPath" cannot be combined/u],
        [{ schema: SHOP_SCHEMA }, /"schema" cannot be combined/u],
        [{ url: '/graphql' }, /"url" cannot be combined/u],
        [{ headers: { a: 'b' } }, /"headers" cannot be combined/u],
        [{ include: ['src/**'] }, /"include" cannot be combined/u],
        [{ exclude: ['src/**'] }, /"exclude" cannot be combined/u],
        [{ scalars: { Date: { type: 'string' } } }, /"scalars" cannot be combined/u],
        [{ types: { Product: { keys: ['id'] } } }, /"types" cannot be combined/u],
      ];
      for (const [extra, message] of cases) {
        expect(() => configOf(root.root, undefined, extra)).toThrowError(message);
      }
    } finally {
      await root.dispose();
    }
  });

  it('rejects a malformed client entry', async () => {
    const root = await project();
    try {
      const cases: [Record<string, unknown>, RegExp][] = [
        [{ 'shop-api': { schemaPath: './s.graphql' } }, /must be a TypeScript identifier/u],
        [{ shop: 'nope' }, /"clients.shop" must be an object/u],
        [{ shop: { schemaPath: 1 } }, /"clients.shop.schemaPath" must be a string/u],
        [{ shop: { url: 1 } }, /"clients.shop.url" must be a string/u],
        [
          { shop: { schema: 1 } },
          /"clients.shop.schema" must be a string or an introspection object/u,
        ],
        [
          { shop: { schemaPath: './s.graphql', include: 'src/**' } },
          /must be an array of strings/u,
        ],
        [
          { shop: { schemaPath: './s.graphql', include: [1] } },
          /"clients.shop.include" must be an array of strings/u,
        ],
        [
          { shop: { schemaPath: './s.graphql', exclude: [1] } },
          /"clients.shop.exclude" must be an array of strings/u,
        ],
        [
          { shop: { schemaPath: './s.graphql', headers: 'nope' } },
          /"clients.shop.headers" must be an object of strings/u,
        ],
        [
          { shop: { schemaPath: './s.graphql', headers: { a: 1 } } },
          /"clients.shop.headers.a" must be a string/u,
        ],
      ];
      for (const [clients, message] of cases) {
        expect(() => configOf(root.root, clients)).toThrowError(message);
      }
    } finally {
      await root.dispose();
    }
  });

  it('requires an include and a schema source for every client of a multi-client project', async () => {
    const root = await project();
    try {
      expect(() =>
        configOf(root.root, {
          shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
          cms: { schemaPath: './schema/cms.graphql' },
        }),
      ).toThrowError(/"clients.cms.include" is required/u);
      expect(() =>
        configOf(root.root, {
          shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
          cms: { include: ['src/cms/**'] },
        }),
      ).toThrowError(/No schema source for client "cms"/u);
    } finally {
      await root.dispose();
    }
  });

  it('rejects a generated directory that overlaps a client include', async () => {
    const root = await project();
    try {
      expect(() =>
        configOf(root.root, {
          shop: { schemaPath: './schema/shop.graphql', include: ['.flamme/**'] },
        }),
      ).toThrowError(/"runtimeDir" \(\.flamme\) is inside "include"/u);
    } finally {
      await root.dispose();
    }
  });

  it('takes the schema.graphql convention for a single client, and nothing for two', async () => {
    const root = await project({ 'schema.graphql': SHOP_SCHEMA });
    try {
      const single = resolveConfig({ clients: { shop: { include: ['src/shop/**'] } } }, root.root);
      expect(single.clients?.shop?.schemaPath).toBe('./schema.graphql');
      expect(() =>
        resolveConfig(
          {
            clients: {
              shop: { include: ['src/shop/**'] },
              cms: { include: ['src/cms/**'] },
            },
          },
          root.root,
        ),
      ).toThrowError(/No schema source for client "shop"/u);
    } finally {
      await root.dispose();
    }
  });

  it('keeps the project globs the union of the clients and gives a lone client the routing surfaces', async () => {
    const root = await project();
    try {
      const two = configOf(root.root);
      expect(two.include).toEqual(['src/shop/**', 'src/cms/**']);
      expect(isMultiClient(two)).toBe(true);
      expect(clientsOf(two).map((client) => client.name)).toEqual(['shop', 'cms']);
      expect(clientRuntimeDirName(two, 'shop')).toBe('.flamme/shop');
      expect(() => clientConfig(two, 'nope')).toThrowError(
        /"nope" is not one of the project's clients/u,
      );

      const one = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
          },
        },
        root.root,
      );
      expect(one.include).toContain('src/pages/**/+page.gql');
      const single = resolveConfig({ schemaPath: './schema/shop.graphql' }, root.root);
      expect(isMultiClient(single)).toBe(false);
      expect(clientsOf(single)).toEqual([]);
      expect(single.runtimeDir.endsWith('.flamme')).toBe(true);
    } finally {
      await root.dispose();
    }
  });

  it('names the excludes a client declares', async () => {
    const root = await project();
    try {
      const config = configOf(root.root, {
        shop: {
          schemaPath: './schema/shop.graphql',
          include: ['src/**'],
          exclude: ['src/cms/**'],
        },
        cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
      });
      expect(claimingClients(config, 'src/cms/Page.gql')).toEqual(['cms']);
      expect(config.clients?.shop?.exclude).toEqual(['src/cms/**']);
    } finally {
      await root.dispose();
    }
  });
});

describe('the ownership check', () => {
  it('says nothing about a single-schema project', async () => {
    const root = await project();
    try {
      const config = resolveConfig({ schemaPath: './schema/shop.graphql' }, root.root);
      expect(
        clientOwnershipDiagnostics(config, [
          { relativePath: 'src/loose/Orphan.gql', document: true },
        ]),
      ).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('discovers candidates that carry no document, and documents outside the project shape', async () => {
    const root = await project({
      'src/shop/util.ts': 'export const answer = 42\n',
      'outside/Orphan.gql': SHOP_QUERY,
    });
    try {
      const config = configOf(root.root, {
        shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**/*'] },
        cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**/*'] },
      });
      const candidates = await documentCandidatesOf(config, ['outside/Orphan.gql']);
      const byPath = new Map(candidates.map((candidate) => [candidate.relativePath, candidate]));
      expect(byPath.get('src/shop/util.ts')).toBeUndefined();
      expect(byPath.get('outside/Orphan.gql')?.document).toBe(true);
    } finally {
      await root.dispose();
    }
  });
});

describe('the synthesized root of the generated tree', () => {
  it('writes the client names, the root barrel and the one program', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const clients = emitClientsModule(config);
      expect(clients).toContain("export const clients = [\n  'shop',\n  'cms',\n] as const");
      expect(clients).toContain('export type ClientName = (typeof clients)[number]');
      expect(emitRootIndex()).toContain("export * from './clients'");
      const tsconfig: { include: string[]; compilerOptions: { paths: Record<string, string[]> } } =
        JSON.parse(emitRootTsconfig(config));
      expect(tsconfig.include).toContain('shop/**/*.ts');
      expect(tsconfig.include).toContain('../src/**/*.vue');
      expect(tsconfig.compilerOptions.paths.$flamme).toEqual(['./index.ts']);
      const shopBindings = emitClientBindings('shop');
      expect(shopBindings).toContain("bindClient('shop')");
      expect(shopBindings).toContain('useFragments');
      expect(rootOwnedPath('tsconfig.json')).toBe(true);
      expect(rootOwnedPath('shop/index.ts')).toBe(false);
    } finally {
      await root.dispose();
    }
  });

  it('merges the declarations, and reports the ambiguity only when something imports it', () => {
    const clean = mergeAmbient([
      declaration('shop', 'Product', false),
      { ...declaration('cms', 'PageCard', false), kind: 'fragment', hasInput: true },
    ]);
    expect(clean.diagnostics).toEqual([]);
    expect(clean.contents).toContain("declare module '*/Product.gql'");
    expect(clean.contents).toContain("typeof import('./shop/artifacts/Product')");
    expect(clean.contents).toContain(
      "export type Product$result = import('./shop/artifacts/Product').Product$result",
    );
    expect(clean.contents).toContain(
      "export type Product$input = import('./shop/artifacts/Product').Product$input",
    );
    expect(clean.contents).toContain(
      "export type PageCard$data = import('./cms/artifacts/PageCard').PageCard$data",
    );
    expect(clean.contents).toContain(
      "export type PageCard$key = import('./cms/artifacts/PageCard').PageCard$key",
    );
    expect(clean.contents).toContain(
      "export type PageCard$input = import('./cms/artifacts/PageCard').PageCard$input",
    );

    const ambiguous = mergeAmbient([
      declaration('shop', 'Info', false),
      declaration('cms', 'Info', true),
    ]);
    expect(ambiguous.diagnostics).toHaveLength(1);
    expect(ambiguous.diagnostics[0]?.code).toBe('FLM2008');
    expect(ambiguous.diagnostics[0]?.message).toContain('"shop" and "cms"');
    expect(ambiguous.diagnostics[0]?.message).toContain('Rename one of the files');

    const quiet = mergeAmbient([
      declaration('shop', 'Info', false),
      declaration('cms', 'Info', false),
    ]);
    expect(quiet.diagnostics).toEqual([]);
    expect(quiet.contents).toContain("typeof import('./shop/artifacts/Info')");

    const asymmetric = mergeAmbient([
      { ...declaration('shop', 'TeamInfo', true), filename: 'src/shop/teams/Info.gql' },
      { ...declaration('shop', 'UserInfo', false), filename: 'src/shop/users/Info.gql' },
      { ...declaration('cms', 'CmsInfo', false), filename: 'src/cms/Info.gql' },
    ]);
    expect(asymmetric.diagnostics).toHaveLength(1);
    expect(asymmetric.diagnostics[0]?.code).toBe('FLM2008');
    expect(asymmetric.contents).toContain("declare module '*/teams/Info.gql'");
    expect(asymmetric.contents).toContain("declare module '*/users/Info.gql'");
    expect(asymmetric.contents).not.toContain("declare module '*/Info.gql'");

    const withRegistry = mergeAmbient(
      [declaration('shop', 'Product', false)],
      [
        {
          client: 'shop',
          name: 'ProductCard',
          owner: 'Product',
          modulePath: './shop/artifacts/ProductCard',
          inlineData: true,
        },
      ],
    );
    expect(withRegistry.diagnostics).toEqual([]);
    expect(withRegistry.contents).toContain('interface FlammeFragmentRegistry {');
    expect(withRegistry.contents).toContain('readonly "shop:ProductCard": {');
    expect(withRegistry.contents).toContain(
      "readonly unmasked: import('./shop/artifacts/ProductCard').ProductCard$unmasked;",
    );
  });

  it('aggregates the manifest per client and per document', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const manifest: {
        clients: { name: string; schemaHash: string }[];
        documents: { client: string; file: string; name: string }[];
      } = JSON.parse(
        emitAggregateManifest(config, { shop: 'aaa', cms: 'bbb' }, [
          {
            client: 'shop',
            name: 'Product',
            kind: 'query',
            hash: 'h1',
            file: 'shop/artifacts/Product.ts',
            sources: ['src/shop/Product.gql'],
          },
          {
            client: 'cms',
            name: 'Page',
            kind: 'query',
            hash: 'h2',
            file: 'cms/artifacts/Page.ts',
            sources: ['src/cms/Page.gql'],
          },
          {
            client: 'shop',
            name: 'Category',
            kind: 'query',
            hash: 'h3',
            file: 'shop/artifacts/Category.ts',
            sources: ['src/shop/Category.gql'],
          },
        ]),
      );
      expect(manifest.clients).toEqual([
        { name: 'shop', schemaHash: 'aaa' },
        { name: 'cms', schemaHash: 'bbb' },
      ]);
      expect(manifest.documents.map((document) => document.file)).toEqual([
        'cms/artifacts/Page.ts',
        'shop/artifacts/Category.ts',
        'shop/artifacts/Product.ts',
      ]);
    } finally {
      await root.dispose();
    }
  });
});

describe('the CLI planning path', () => {
  it('extracts every client, plans once over the union, then compiles per client', async () => {
    const root = await project();
    try {
      const seen: { clients: readonly string[] | undefined; documents: number }[] = [];
      const plugin: CompilerPlugin = {
        name: 'test:composer',
        routeDocuments(input) {
          seen.push({
            clients: input.clients?.map((client) => client.name),
            documents: input.documents.length,
          });
          return { documents: [] };
        },
      };
      const config = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [plugin],
        },
        root.root,
      );
      const result = await generate(config);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(seen).toEqual([{ clients: ['shop', 'cms'], documents: 2 }]);
      expect(result.written).toContain('shop/artifacts/Product.ts');
      expect(result.written).toContain('cms/artifacts/Page.ts');
    } finally {
      await root.dispose();
    }
  });

  it('compiles the composed documents a plugin planned for one client', async () => {
    const root = await project();
    try {
      const plugin: CompilerPlugin = {
        name: 'test:composer',
        routeDocuments() {
          return {
            documents: [
              {
                name: 'RouteHome_shop_test1',
                raw: 'query RouteHome_shop_test1 { product(id: "1") { id name } }',
                relativePath: '.flamme/composed/RouteHome_shop_test1.composed.gql',
                absolute: join(root.root, '.flamme/composed/RouteHome_shop_test1.composed.gql'),
                participants: ['Product'],
                record: 'index',
                file: 'src/shop/Product.gql',
                client: 'shop',
              },
            ],
          };
        },
      };
      const config = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [plugin],
        },
        root.root,
      );
      const result = await generate(config);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(result.written).toContain('shop/artifacts/RouteHome_shop_test1.ts');
      expect(result.written).not.toContain('cms/artifacts/RouteHome_shop_test1.ts');
      expect(result.artifacts.some((artifact) => artifact.name === 'RouteHome_shop_test1')).toBe(
        true,
      );
    } finally {
      await root.dispose();
    }
  });

  it('reads a document that no client claims before it plans anything', async () => {
    const root = await project({ 'src/loose/Orphan.gql': SHOP_QUERY });
    try {
      let planned = false;
      const plugin: CompilerPlugin = {
        name: 'test:composer',
        routeDocuments() {
          planned = true;
          return { documents: [] };
        },
      };
      const config = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [plugin],
        },
        root.root,
      );
      const result = await generate(config);
      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2006');
      expect(planned).toBe(false);
      expect(result.written).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('reports a client whose schema cannot be read before it plans', async () => {
    const root = await project();
    try {
      let planned = false;
      const plugin: CompilerPlugin = {
        name: 'test:composer',
        routeDocuments() {
          planned = true;
          return { documents: [] };
        },
      };
      const config = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [plugin],
        },
        root.root,
      );
      await rm(join(root.root, 'schema/cms.graphql'));
      const result = await generate(config);
      expect(result.diagnostics.some((entry) => entry.code === 'FLM2002')).toBe(true);
      expect(planned).toBe(false);
    } finally {
      await root.dispose();
    }
  });
});

describe('the multi-client driver paths', () => {
  it('stops before the write when a document is claimed twice', async () => {
    const root = await project();
    try {
      const config = configOf(root.root, {
        shop: { schemaPath: './schema/shop.graphql', include: ['src/**'] },
        cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
      });
      const result = await generate(config);
      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2007');
      expect(result.written).toEqual([]);
      expect(result.artifacts).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('reports a document no client claims', async () => {
    const root = await project({ 'src/loose/Orphan.gql': SHOP_QUERY });
    try {
      const result = await generate(configOf(root.root));
      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2006');
      expect(result.written).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('compiles a caller-planned composition in one pass per client', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const extracted = await compileDocuments(config);
      const options: GenerateOptions = {
        routeDocuments: [],
        clientsExtraction: {
          shop: {
            documents: extracted.clients?.[0]?.documents.map((document) => document.document) ?? [],
            diagnostics: [],
            imports: [],
            importedNames: [],
            files: [],
            byFile: new Map(),
          },
          cms: {
            documents: extracted.clients?.[1]?.documents.map((document) => document.document) ?? [],
            diagnostics: [],
            imports: [],
            importedNames: [],
            files: [],
            byFile: new Map(),
          },
        },
      };
      const result = await generate(config, options);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(result.written).toContain('shop/artifacts/Product.ts');
      expect(result.written).toContain('cms/artifacts/Page.ts');
    } finally {
      await root.dispose();
    }
  });

  it('plans the composition itself when the caller only extracted', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const compiled = await compileDocuments(config);
      const extractionOf = (name: string) => {
        const documents = compiled.clients?.find((client) => client.name === name)?.documents ?? [];
        return {
          documents: documents.map((document) => document.document),
          diagnostics: [],
          imports: [],
          importedNames: [],
          files: [],
          byFile: new Map(),
        };
      };
      const plugin: CompilerPlugin = {
        name: 'test:composer',
        routeDocuments() {
          return { documents: [] };
        },
      };
      const planned = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [plugin],
        },
        root.root,
      );
      const result = await generate(planned, {
        clientsExtraction: { shop: extractionOf('shop'), cms: extractionOf('cms') },
      });
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(result.written).toContain('shop/artifacts/Product.ts');
    } finally {
      await root.dispose();
    }
  });

  it('reports a write failure as one diagnostic instead of throwing', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      await writeFile(config.runtimeDir, 'not a directory', 'utf8');
      const result = await generate(config);
      expect(result.written).toEqual([]);
      expect(result.diagnostics.some((entry) => entry.severity === 'error')).toBe(true);
    } finally {
      await rm(join(root.root, '.flamme'), { force: true, recursive: true });
      await root.dispose();
    }
  });

  it('writes nothing in check mode', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const result = await generate(config, { check: true });
      expect(result.written).toEqual([]);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      await expect(
        import('node:fs/promises').then((fs) => fs.stat(join(config.runtimeDir, 'shop'))),
      ).rejects.toThrowError(/ENOENT/u);
    } finally {
      await root.dispose();
    }
  });

  it('keeps one session state per client across runs', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const cache: NonNullable<GenerateOptions['cache']> = {};
      await generate(config, { cache });
      expect(Object.keys(cache.clients ?? {})).toEqual(['shop', 'cms']);
      expect(cache.native).toBeUndefined();
      const second = await generate(config, { cache });
      expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(second.written).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('re-emits an artifact whose module a rollback removed', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const cache: NonNullable<GenerateOptions['cache']> = {};
      const first = await generate(config, { cache });
      expect(first.written).toContain('shop/artifacts/Product.ts');
      await rm(join(config.runtimeDir, 'shop/artifacts/Product.ts'));
      const second = await generate(config, { cache });
      expect(second.written).toContain('shop/artifacts/Product.ts');
    } finally {
      await root.dispose();
    }
  });

  it('reports one persisted manifest per endpoint, and checks each one', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const missing = await generate(config, { persisted: true, check: true });
      const codes = missing.diagnostics.filter((entry) => entry.code === 'FLM1025');
      expect(codes).toHaveLength(2);
      const written = await generate(config, { persisted: true });
      expect(written.written).toContain('shop/persisted.json');
      expect(written.written).toContain('cms/persisted.json');
      const clean = await generate(config, { persisted: true, check: true });
      expect(clean.diagnostics.filter((entry) => entry.code === 'FLM1025')).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('fails the run when a client schema cannot be read', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      await rm(join(root.root, 'schema/cms.graphql'));
      const result = await generate(config);
      expect(result.diagnostics.some((entry) => entry.code === 'FLM2002')).toBe(true);
      expect(result.written).toEqual([]);
    } finally {
      await root.dispose();
    }
  });

  it('reports the compile for the read-only drivers, including a client without a schema', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const compiled = await compileProject(config);
      expect(compiled.artifacts.map((artifact) => [artifact.client, artifact.name])).toEqual([
        ['shop', 'Product'],
        ['cms', 'Page'],
      ]);
      await rm(join(root.root, 'schema/shop.graphql'));
      const failed = await compileProject(config).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(String(failed)).toContain('schema');
    } finally {
      await root.dispose();
    }
  });

  it('keeps a single client readable through the shared schema member', async () => {
    const root = await createFixtureProject({
      'schema/shop.graphql': SHOP_SCHEMA,
      'src/shop/Product.gql': SHOP_QUERY,
    });
    try {
      const config = resolveConfig(
        { clients: { shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] } } },
        root.root,
      );
      const compiled = await compileDocuments(config);
      expect(compiled.clients?.map((client) => client.name)).toEqual(['shop']);
      expect(compiled.schema).toBeDefined();
    } finally {
      await root.dispose();
    }
  });

  it('writes a client barrel whose bindings are part of the client surface', async () => {
    const root = await project();
    try {
      const config = configOf(root.root);
      const result = await generate(config);
      expect(result.written).toContain('shop/bindings.ts');
      const barrel = await import('node:fs/promises').then((fs) =>
        fs.readFile(join(config.runtimeDir, 'shop/index.ts'), 'utf8'),
      );
      expect(barrel).toContain("export * from './bindings'");
    } finally {
      await root.dispose();
    }
  });

  it('keeps the project-wide write gate for a run whose other client is broken', async () => {
    const root = await project({
      'src/cms/Wrong.gql': 'query Wrong { page(slug: "x") { id } }',
    });
    try {
      const config = configOf(root.root);
      const result = await generate(config);
      expect(
        result.diagnostics.filter((entry) => entry.severity === 'error').length,
      ).toBeGreaterThan(0);
      expect(result.written).toEqual([]);
    } finally {
      await root.dispose();
    }
  });
});
