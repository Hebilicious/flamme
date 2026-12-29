/**
 * Multiple clients in one app (`spec/spec.md` §4.10).
 *
 * The build-time half of the feature: `clients` in `flamme.config.ts`, ownership by path, one
 * generated tree per client under `$flamme/<name>`, and the generated client names the runtime
 * record is typed against.
 */

import { readFileSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { clientConfig, clientsOf, resolveConfig } from '../src/config.js';
import {
  clientOwnershipDiagnostics,
  claimingClients,
  documentCandidatesOf,
} from '../src/clients.js';
import { generate, compileDocuments, type GenerateOptions } from '../src/generate.js';
import { createFixtureProject } from './fixtures.js';

const SHOP_SCHEMA = `
type Query {
  product(id: ID!): Product
}

type Product {
  id: ID!
  name: String!
}
`;

const CMS_SCHEMA = `
type Query {
  page(slug: String!): Page
}

type Page {
  slug: String!
  title: String!
}
`;

const SHOP_QUERY = `
query Product($id: ID!) {
  product(id: $id) {
    id
    name
  }
}
`;

const CMS_QUERY = `
query Page($slug: String!) {
  page(slug: $slug) {
    slug
    title
  }
}
`;

/** One two-schema project: a shop document, a CMS document, and the config that separates them. */
async function twoClients(
  extra: Readonly<Record<string, string>> = {},
): Promise<Awaited<ReturnType<typeof createFixtureProject>>> {
  return createFixtureProject({
    'schema/shop.graphql': SHOP_SCHEMA,
    'schema/cms.graphql': CMS_SCHEMA,
    'src/shop/Product.gql': SHOP_QUERY,
    'src/cms/Page.gql': CMS_QUERY,
    ...extra,
  });
}

function clientsConfig(root: string, extra: Record<string, unknown> = {}) {
  return resolveConfig(
    {
      clients: {
        shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
        cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
      },
      ...extra,
    },
    root,
  );
}

/** Reads one generated file, relative to the project's generated directory. */
function fileReader(runtimeDir: string): (path: string) => string {
  const cache = new Map<string, string>();
  return (path: string): string => {
    const existing = cache.get(path);
    if (existing !== undefined) {
      return existing;
    }
    const contents = readFileSync(join(runtimeDir, path), 'utf8');
    cache.set(path, contents);
    return contents;
  };
}

describe('the clients config', () => {
  it('resolves every client with its globs and its own schema', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      expect(clientsOf(config).map((client) => client.name)).toEqual(['shop', 'cms']);
      expect(config.clients?.shop?.schemaPath).toBe('./schema/shop.graphql');
      expect(config.clients?.cms?.include).toEqual(['src/cms/**']);
      const shop = clientConfig(config, 'shop');
      expect(shop.include).toEqual(['src/shop/**']);
      expect(shop.schemaPath).toBe('./schema/shop.graphql');
      expect(shop.clientName).toBe('shop');
      expect(shop.runtimeDir.endsWith('/.flamme/shop')).toBe(true);
      expect(shop.clients).toBeUndefined();
    } finally {
      await project.dispose();
    }
  });

  it('rejects a top-level schema or include beside "clients"', async () => {
    const project = await twoClients();
    try {
      expect(() => clientsConfig(project.root, { include: ['src/**'] })).toThrowError(
        /"include" cannot be combined with "clients"/u,
      );
      expect(() => clientsConfig(project.root, { schemaPath: './schema/graphql' })).toThrowError(
        /"schemaPath" cannot be combined with "clients"/u,
      );
    } finally {
      await project.dispose();
    }
  });

  it('requires an include per client once there is more than one', async () => {
    const project = await twoClients();
    try {
      expect(() =>
        resolveConfig(
          {
            clients: {
              shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
              cms: { schemaPath: './schema/cms.graphql' },
            },
          },
          project.root,
        ),
      ).toThrowError(/"clients.cms.include" is required/u);
    } finally {
      await project.dispose();
    }
  });

  it('rejects a client name that is not an identifier', async () => {
    const project = await twoClients();
    try {
      expect(() =>
        resolveConfig(
          {
            clients: {
              'shop-api': { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            },
          },
          project.root,
        ),
      ).toThrowError(/must be a TypeScript identifier/u);
    } finally {
      await project.dispose();
    }
  });

  it('rejects a client with no schema source', async () => {
    const project = await twoClients();
    try {
      expect(() =>
        resolveConfig(
          {
            clients: {
              shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
              cms: { include: ['src/cms/**'] },
            },
          },
          project.root,
        ),
      ).toThrowError(/No schema source for client "cms"/u);
    } finally {
      await project.dispose();
    }
  });
});

describe('client ownership', () => {
  it('attributes a file to the client whose globs match it', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      expect(claimingClients(config, 'src/shop/Product.gql')).toEqual(['shop']);
      expect(claimingClients(config, 'src/cms/Page.gql')).toEqual(['cms']);
      expect(claimingClients(config, 'src/other/Thing.gql')).toEqual([]);
    } finally {
      await project.dispose();
    }
  });

  it('reports a document no client claims (FLM2006)', () => {
    const config = resolveConfig(
      {
        clients: {
          shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
          cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
        },
      },
      process.cwd(),
    );
    const diagnostics = clientOwnershipDiagnostics(config, [
      { relativePath: 'src/shop/Product.gql', document: true },
      { relativePath: 'src/floating/Orphan.gql', document: true },
      { relativePath: 'src/floating/util.ts', document: false },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('FLM2006');
    expect(diagnostics[0]?.message).toContain('src/floating/Orphan.gql');
  });

  it('reports a document two clients claim (FLM2007)', () => {
    const config = resolveConfig(
      {
        clients: {
          shop: { schemaPath: './schema/shop.graphql', include: ['src/**'] },
          cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
        },
      },
      process.cwd(),
    );
    const diagnostics = clientOwnershipDiagnostics(config, [
      { relativePath: 'src/cms/Page.gql', document: true },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe('FLM2007');
    expect(diagnostics[0]?.message).toContain('"shop" and "cms"');
  });

  it('discovers the files a run has to attribute', async () => {
    const project = await twoClients({ 'src/loose/orphan.gql': SHOP_QUERY });
    try {
      const config = clientsConfig(project.root);
      const candidates = await documentCandidatesOf(config, [
        'src/shop/Product.gql',
        'src/cms/Page.gql',
      ]);
      const orphan = candidates.find(
        (candidate) => candidate.relativePath === 'src/loose/orphan.gql',
      );
      expect(orphan?.document).toBe(true);
    } finally {
      await project.dispose();
    }
  });
});

/** Reads every file under `root` as sorted `[relativePath, content]` pairs. */
async function readTree(root: string): Promise<[string, string][]> {
  const entries: [string, string][] = [];
  const visit = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- small test tree
        await visit(full);
      } else {
        entries.push([
          relative(root, full).replaceAll('\\', '/'),
          // oxlint-disable-next-line eslint/no-await-in-loop -- small test tree
          await readFile(full, 'utf8'),
        ]);
      }
    }
  };
  await visit(root);
  return entries.toSorted((left, right) => left[0].localeCompare(right[0]));
}

describe('the generated multi-client tree', () => {
  it('writes one complete tree per client plus the root the runtime reads', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      const result = await generate(config);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);

      expect(result.written).toContain('clients.ts');
      expect(result.written).toContain('index.ts');
      expect(result.written).toContain('manifest.json');
      expect(result.written).toContain('ambient.d.ts');
      expect(result.written).toContain('tsconfig.json');

      expect(result.written).toContain('shop/index.ts');
      expect(result.written).toContain('shop/artifacts/Product.ts');
      expect(result.written).toContain('cms/index.ts');
      expect(result.written).toContain('cms/artifacts/Page.ts');
      expect(result.written.some((file) => file.startsWith('shop/'))).toBe(true);

      expect(result.artifacts.map((artifact) => [artifact.client, artifact.name])).toEqual([
        ['shop', 'Product'],
        ['cms', 'Page'],
      ]);

      const generated = fileReader(config.runtimeDir);
      expect(generated('clients.ts')).toContain("'shop',");
      expect(generated('clients.ts')).toContain(
        'export type ClientName = (typeof clients)[number]',
      );
      expect(generated('index.ts')).toContain("export * from './clients'");
      expect(generated('shop/index.ts')).toContain('export { default as Product }');
      expect(generated('cms/index.ts')).toContain('export { default as Page }');
      expect(generated('shop/artifacts/Product.ts')).toContain('"client": "shop"');
      expect(generated('cms/artifacts/Page.ts')).toContain('"client": "cms"');
      expect(generated('ambient.d.ts')).toContain("declare module '*/Product.gql'");
      expect(generated('ambient.d.ts')).toContain("typeof import('./shop/artifacts/Product')");
      expect(generated('ambient.d.ts')).toContain("typeof import('./cms/artifacts/Page')");
      expect(generated('ambient.d.ts')).toContain('export { document as Product }');
      expect(generated('ambient.d.ts')).toContain('export { document as Page }');
      expect(generated('tsconfig.json')).toContain('"shop/**/*.ts"');
      expect(generated('tsconfig.json')).toContain('"cms/**/*.ts"');
      expect(result.written).not.toContain('shop/tsconfig.json');
      const manifest: {
        clients: { name: string }[];
        documents: { client: string; file: string }[];
      } = JSON.parse(generated('manifest.json'));
      expect(manifest.clients.map((client) => client.name)).toEqual(['shop', 'cms']);
      expect(manifest.documents.map((document) => document.file)).toEqual([
        'cms/artifacts/Page.ts',
        'shop/artifacts/Product.ts',
      ]);
      const shopManifest: { client: string; schemaHash: string } = JSON.parse(
        generated('shop/manifest.json'),
      );
      const cmsManifest: { client: string; schemaHash: string } = JSON.parse(
        generated('cms/manifest.json'),
      );
      expect(shopManifest.client).toBe('shop');
      expect(cmsManifest.client).toBe('cms');
      expect(shopManifest.schemaHash).not.toBe(cmsManifest.schemaHash);
    } finally {
      await project.dispose();
    }
  });

  it('declares multi-client ambient modules by actual basename and includes fragment files', async () => {
    const project = await twoClients({
      'src/shop/pendingInvites.graphql':
        'query GetPendingInvites($id: ID!) { product(id: $id) { id ...ProductCard } }\n',
      'src/shop/productCard.gql': 'fragment ProductCard on Product { name }\n',
    });
    try {
      const config = clientsConfig(project.root);
      const result = await generate(config);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const ambient = fileReader(config.runtimeDir)('ambient.d.ts');
      expect(ambient).toContain("declare module '*/pendingInvites.graphql'");
      expect(ambient).toContain("typeof import('./shop/artifacts/GetPendingInvites')['default']");
      expect(ambient).toContain('export { document as GetPendingInvites }');
      expect(ambient).toContain("declare module '*/productCard.gql'");
      expect(ambient).toContain("typeof import('./shop/artifacts/ProductCard')['default']");
      expect(ambient).toContain('export { document as ProductCard }');
      expect(ambient).not.toContain('GetPendingInvites.graphql');
    } finally {
      await project.dispose();
    }
  });

  it('validates a document against its own schema only', async () => {
    const project = await twoClients({
      'src/shop/Wrong.gql': `
query WrongProduct {
  product(id: "1") {
    id
    title
  }
}
`,
    });
    try {
      const result = await generate(clientsConfig(project.root));
      const errors = result.diagnostics.filter((entry) => entry.severity === 'error');
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((entry) => entry.message.includes('title'))).toBe(true);
      expect(result.written).toEqual([]);
    } finally {
      await project.dispose();
    }
  });

  it('maps the client onto the compiled documents the inspectors read', async () => {
    const project = await twoClients();
    try {
      const compiled = await compileDocuments(clientsConfig(project.root));
      expect(compiled.documents.map((document) => [document.client, document.name])).toEqual([
        ['shop', 'Product'],
        ['cms', 'Page'],
      ]);
      expect(compiled.clients?.map((client) => client.name)).toEqual(['shop', 'cms']);
      expect(compiled.clients?.[0]?.schema).toBeDefined();
      expect(compiled.clients?.[1]?.schema).toBeDefined();
    } finally {
      await project.dispose();
    }
  });

  it('writes a persisted allowlist per endpoint', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      const result = await generate(config, { persisted: true });
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(result.written).toContain('shop/persisted.json');
      expect(result.written).toContain('cms/persisted.json');
    } finally {
      await project.dispose();
    }
  });

  it('skips unaffected clients during incremental generation and matches clean output after shared changes', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      const cache: NonNullable<GenerateOptions['cache']> = {};
      let nativeCalls = 0;
      const onPhase: NonNullable<GenerateOptions['onPhase']> = (timing) => {
        if (timing.phase === 'native') {
          nativeCalls += 1;
        }
      };

      const cold = await generate(config, { cache, onPhase });
      expect(nativeCalls).toBe(2);
      expect(cold.compiled.toSorted()).toEqual([
        'cms/artifacts/Page.ts',
        'shop/artifacts/Product.ts',
      ]);

      nativeCalls = 0;
      await writeFile(
        join(project.root, 'src/shop/Product.gql'),
        'query Product($id: ID!) { product(id: $id) { id } }\n',
        'utf8',
      );
      const edited = await generate(config, {
        cache,
        files: ['src/shop/Product.gql'],
        onPhase,
      });
      expect(edited.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(nativeCalls).toBe(1);
      expect(edited.compiled).toEqual(['shop/artifacts/Product.ts']);
      expect(edited.written.some((file) => file.startsWith('cms/'))).toBe(false);
      const incrementalTree = await readTree(config.runtimeDir);

      await rm(config.runtimeDir, { recursive: true, force: true });
      await generate(config);
      expect(incrementalTree).toEqual(await readTree(config.runtimeDir));

      const sharedConfig = resolveConfig(
        {
          defaultCachePolicy: 'NetworkOnly',
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
        },
        project.root,
      );
      nativeCalls = 0;
      const afterConfig = await generate(sharedConfig, {
        cache,
        files: ['src/shop/Product.gql'],
        onPhase,
      });
      expect(nativeCalls).toBe(2);
      expect(afterConfig.compiled.toSorted()).toEqual([
        'cms/artifacts/Page.ts',
        'shop/artifacts/Product.ts',
      ]);
      const afterConfigTree = await readTree(sharedConfig.runtimeDir);

      await rm(sharedConfig.runtimeDir, { recursive: true, force: true });
      await generate(sharedConfig);
      expect(afterConfigTree).toEqual(await readTree(sharedConfig.runtimeDir));

      await writeFile(
        join(project.root, 'schema/cms.graphql'),
        `${CMS_SCHEMA}\nextend type Page { summary: String }\n`,
        'utf8',
      );
      nativeCalls = 0;
      const afterSchema = await generate(sharedConfig, {
        cache,
        files: [],
        onPhase,
      });
      expect(nativeCalls).toBe(1);
      expect(afterSchema.compiled).toEqual(['cms/artifacts/Page.ts']);
      const afterSchemaTree = await readTree(sharedConfig.runtimeDir);

      await rm(sharedConfig.runtimeDir, { recursive: true, force: true });
      await generate(sharedConfig);
      expect(afterSchemaTree).toEqual(await readTree(sharedConfig.runtimeDir));

      await rm(join(sharedConfig.runtimeDir, 'cms/props.ts'));
      await rm(join(sharedConfig.runtimeDir, 'cms/ambient.d.ts'));
      nativeCalls = 0;
      const afterMissingOutput = await generate(sharedConfig, {
        cache,
        files: ['src/shop/Product.gql'],
        onPhase,
      });
      expect(afterMissingOutput.diagnostics.filter((entry) => entry.severity === 'error')).toEqual(
        [],
      );
      expect(nativeCalls).toBe(2);
      expect(await readTree(sharedConfig.runtimeDir)).toEqual(afterSchemaTree);

      await writeFile(
        join(project.root, 'src/shop/Product.gql'),
        'query Product($id: ID!) { product(id: $id) { doesNotExist } }\n',
        'utf8',
      );
      const failed = await generate(sharedConfig, {
        cache,
        files: ['src/shop/Product.gql'],
      });
      expect(failed.diagnostics.some((entry) => entry.severity === 'error')).toBe(true);
      expect(await readTree(sharedConfig.runtimeDir)).toEqual(afterSchemaTree);

      await writeFile(
        join(project.root, 'src/cms/Page.gql'),
        'query Page($slug: String!) { page(slug: $slug) { slug } }\n',
        'utf8',
      );
      const otherClientBatch = await generate(sharedConfig, {
        cache,
        files: ['src/cms/Page.gql'],
      });
      expect(
        otherClientBatch.diagnostics.some(
          (entry) => entry.severity === 'error' && entry.location.file === 'src/shop/Product.gql',
        ),
      ).toBe(true);
      expect(await readTree(sharedConfig.runtimeDir)).toEqual(afterSchemaTree);

      await writeFile(
        join(project.root, 'src/shop/Product.gql'),
        'query Product($id: ID!) { product(id: $id) { id name } }\n',
        'utf8',
      );
      const recovered = await generate(sharedConfig, {
        cache,
        files: ['src/shop/Product.gql'],
      });
      expect(recovered.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const recoveredTree = await readTree(sharedConfig.runtimeDir);

      await rm(sharedConfig.runtimeDir, { recursive: true, force: true });
      await generate(sharedConfig);
      expect(recoveredTree).toEqual(await readTree(sharedConfig.runtimeDir));

      nativeCalls = 0;
      await generate(sharedConfig, { cache, files: ['flamme.config.ts'], onPhase });
      expect(nativeCalls).toBe(2);

      const inspected = await compileDocuments(sharedConfig, {
        cache,
        files: ['src/shop/Product.gql'],
      });
      expect(inspected.clients?.map((entry) => entry.name)).toEqual(['shop', 'cms']);
      expect(inspected.documents.length).toBeGreaterThanOrEqual(2);
    } finally {
      await project.dispose();
    }
  });

  it('recompiles an untouched client when its composed route documents change without duplicating warnings', async () => {
    const project = await twoClients();
    try {
      await writeFile(
        join(project.root, 'src/cms/Page.gql'),
        'query Page($slug: String!) { page(slug: $slug) { slug @required title } }\n',
        'utf8',
      );
      let cmsSelection = 'slug';
      const config = resolveConfig(
        {
          clients: {
            shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
            cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
          },
          plugins: [
            {
              name: 'test:route-compose',
              routeDocuments: () => ({
                documents: [
                  {
                    name: 'RouteCmsPage',
                    raw: `query RouteCmsPage($slug: String!) { page(slug: $slug) { ${cmsSelection} } }`,
                    relativePath: 'src/cms/RouteCmsPage.gql',
                    absolute: join(project.root, 'src/cms/RouteCmsPage.gql'),
                    participants: ['Page'],
                    record: 'cms-page',
                    file: 'src/cms/Page.gql',
                    client: 'cms',
                  },
                ],
              }),
            },
          ],
        },
        project.root,
      );
      const cache: NonNullable<GenerateOptions['cache']> = {};
      let nativeCalls = 0;
      const onPhase: NonNullable<GenerateOptions['onPhase']> = (timing) => {
        if (timing.phase === 'native') {
          nativeCalls += 1;
        }
      };

      const cold = await generate(config, { cache, onPhase });
      expect(cold.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(cold.diagnostics.filter((entry) => entry.code === 'FLM1072')).toHaveLength(1);
      expect(cold.artifacts.some((artifact) => artifact.name === 'RouteCmsPage')).toBe(true);

      nativeCalls = 0;
      const unchangedComposed = await generate(config, {
        cache,
        files: ['src/shop/Product.gql'],
        onPhase,
      });
      expect(unchangedComposed.diagnostics.filter((entry) => entry.severity === 'error')).toEqual(
        [],
      );
      expect(
        unchangedComposed.diagnostics.filter((entry) => entry.code === 'FLM1072'),
      ).toHaveLength(1);
      expect(nativeCalls).toBe(1);

      cmsSelection = 'slug title';
      nativeCalls = 0;
      const updated = await generate(config, {
        cache,
        files: ['src/shop/Product.gql'],
        onPhase,
      });
      expect(updated.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(updated.diagnostics.filter((entry) => entry.code === 'FLM1072')).toHaveLength(1);
      expect(nativeCalls).toBe(2);
      expect(updated.compiled).toContain('cms/artifacts/RouteCmsPage.ts');
      const incrementalTree = await readTree(config.runtimeDir);

      await rm(config.runtimeDir, { recursive: true, force: true });
      await generate(config);
      expect(incrementalTree).toEqual(await readTree(config.runtimeDir));
    } finally {
      await project.dispose();
    }
  });
});
