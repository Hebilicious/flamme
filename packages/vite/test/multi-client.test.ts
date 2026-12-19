/**
 * Two clients through the Vite codegen driver (`spec/spec.md` §4.10).
 *
 * The claim is the whole dev/build path for a project that declares `clients`: every client compiles
 * against its own schema into its own tree, the route table is one table whose loaders name the
 * client each document belongs to, and a navigation across the two schemas composes one request per
 * client.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { clientConfig, resolveConfig } from '@flamme-graphql/core';
import { afterEach, describe, expect, it } from 'vitest';

import { composeClientRoutes, extractClients, planRoutesFor, runCodegen } from '../src/codegen.js';
import { artifactSpecifier, indexFromManifest } from '../src/indexes.js';
import { flammeRoutesPlugin } from '../src/plugin-config.js';

const SHOP_SCHEMA = `type Query {
  product(id: ID!): Product
}

type Product {
  id: ID!
  name: String!
}
`;

const CMS_SCHEMA = `type Query {
  page(slug: String!): Page
}

type Page {
  slug: String!
  title: String!
}
`;

/** Temp projects this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** Writes one two-client project: a shared page whose layout and page documents are different clients. */
async function twoClientProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-multi-client-'));
  created.push(root);
  const files: Record<string, string> = {
    'schema/shop.graphql': SHOP_SCHEMA,
    'schema/cms.graphql': CMS_SCHEMA,
    'src/pages/index.vue': '<template><RouterView /></template>',
    'src/pages/+layout.gql': 'query Chrome { page(slug: "home") { slug title } }',
    'src/pages/+layout.vue': '<template><RouterView /></template>',
    'src/pages/shop/+page.gql': 'query Home { product(id: "1") { id name } }',
    'src/pages/shop/+page.vue': '<template><div>{{ product }}</div></template>',
  };
  await Promise.all(
    Object.entries(files).map(async ([relative, content]) => {
      const absolute = join(root, relative);
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, content, 'utf8');
    }),
  );
  return root;
}

function configOf(root: string) {
  return resolveConfig(
    {
      clients: {
        shop: {
          schemaPath: './schema/shop.graphql',
          include: ['src/shop/**', 'src/pages/shop/**'],
        },
        cms: {
          schemaPath: './schema/cms.graphql',
          include: ['src/cms/**', 'src/pages/+layout.gql'],
        },
      },
      plugins: [flammeRoutesPlugin()],
    },
    root,
  );
}

describe('the client-aware index and manifest', () => {
  it('builds the transform index from the aggregate manifest', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    await runCodegen({ config });
    const index = await indexFromManifest(root, config.runtimeDir);
    const home = index.byFile(join(root, 'src/pages/shop/+page.gql'));
    expect(home?.client).toBe('shop');
    expect(home?.artifactFile).toBe('artifacts/Home.ts');
    expect(artifactSpecifier(home!)).toBe('$flamme/shop/artifacts/Home');
    const cms = index.byName('Chrome');
    expect(cms?.client).toBe('cms');
    expect(artifactSpecifier(cms!)).toBe('$flamme/cms/artifacts/Chrome');
    expect(artifactSpecifier({ name: 'Info', artifactFile: 'artifacts/Info.ts' })).toBe(
      '$flamme/artifacts/Info',
    );
  });

  it('reports a composed name that collides with a document', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    const plan = await composeClientRoutes(config, await extractClients(config, {}));
    const composed = plan.documents[0];
    expect(composed).toBeDefined();
    const colliding = join(root, 'src/pages/shop', `${composed!.name}.gql`);
    await writeFile(colliding, `query ${composed!.name} { product(id: "1") { id name } }`, 'utf8');
    const failed = await runCodegen({ config }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(String(failed)).toContain(composed!.name);
  });

  it('re-uses the per-client native cache on an incremental pass', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    const cache: NonNullable<Parameters<typeof runCodegen>[0]['cache']> = {};
    await runCodegen({ config, cache });
    expect(Object.keys(cache.clients ?? {})).toEqual(['shop', 'cms']);
    expect(cache.extraction).toBeUndefined();
    expect(cache.clientExtractions).toBeUndefined();
    await writeFile(
      join(root, 'src/pages/shop/+page.gql'),
      'query Home { product(id: "2") { id name } }',
      'utf8',
    );
    const run = await runCodegen({
      config,
      cache,
      files: ['src/pages/shop/+page.gql'],
    });
    expect(run.result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(run.index.byName('Home')?.client).toBe('shop');
    expect(run.result.compiled.some((file) => file.startsWith('shop/'))).toBe(true);
    expect(run.result.compiled.some((file) => file.startsWith('cms/'))).toBe(false);
    expect(run.result.written.some((file) => file.startsWith('cms/'))).toBe(false);
  });
});

describe('the routes-only planning pass', () => {
  it('composes only the records whose artifact module is on disk', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    await runCodegen({ config });
    const artifactDirs = ['.flamme/shop/artifacts', '.flamme/cms/artifacts'];
    const composed = await Promise.all(
      artifactDirs.map(async (directory) =>
        (await readdir(join(root, directory)))
          .filter((entry) => entry.startsWith('Route'))
          .map((entry) => join(root, directory, entry)),
      ),
    );
    await Promise.all(composed.flat().map((file) => rm(file)));
    const planned = await planRoutesFor(config);
    const routes = planned.files.get('routes.ts') ?? '';
    expect(routes).not.toContain('createComposedPageLoader');
    expect(routes).toContain('createPageLoader');
    for (const match of routes.matchAll(/from '\$flamme\/([^']+)'/gu)) {
      const modulePath = join(root, '.flamme', `${match[1]}.ts`);
      expect(
        existsSync(modulePath) || existsSync(join(root, '.flamme', match[1]!, 'index.ts')),
      ).toBe(true);
    }
  });
});

describe('the multi-client codegen pass', () => {
  it('compiles every client into its own tree and writes one route table', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    const run = await runCodegen({ config });
    expect(run.result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(existsSync(join(root, '.flamme/clients.ts'))).toBe(true);
    expect(existsSync(join(root, '.flamme/shop/artifacts/Home.ts'))).toBe(true);
    expect(existsSync(join(root, '.flamme/cms/artifacts/Chrome.ts'))).toBe(true);
    expect(existsSync(join(root, '.flamme/shop/index.ts'))).toBe(true);
    expect(existsSync(join(root, '.flamme/cms/index.ts'))).toBe(true);
    expect(existsSync(join(root, '.flamme/shop/tsconfig.json'))).toBe(false);

    const home = run.index.byFile(join(root, 'src/pages/shop/+page.gql'));
    expect(home?.client).toBe('shop');
    expect(run.index.byName('Chrome')?.client).toBe('cms');

    const routes = run.routes.files.get('routes.ts') ?? '';
    expect(routes).toContain("import DocShopHome from '$flamme/shop/artifacts/Home'");
    expect(routes).toContain("import DocCmsChrome from '$flamme/cms/artifacts/Chrome'");
    expect(routes).toContain('load: (client) => [');
    expect(routes).toMatch(/_shop_[a-z0-9]+,/u);
    expect(routes).toMatch(/_cms_[a-z0-9]+,/u);
    const shopBlock = routes.slice(routes.indexOf("name: 'shop'"));
    expect(shopBlock.indexOf('_shop_')).toBeLessThan(shopBlock.indexOf('_cms_'));
    const loadAt = shopBlock.indexOf('load: (client) => [');
    const array = shopBlock.slice(loadAt, shopBlock.indexOf('        ],', loadAt));
    expect(array).toContain('createComposedPageLoader(client,');
    expect(array).not.toContain('(client) => createComposedPageLoader');
    const imported = new Set(
      [...routes.matchAll(/^import (\w+) from /gmu)].map((match) => match[1] ?? ''),
    );
    const registry = routes.slice(routes.indexOf('interface FlammeGeneratedRoutes'));
    for (const match of registry.matchAll(/typeof (\w+)>/gu)) {
      expect(imported.has(match[1] ?? '')).toBe(true);
    }
    for (const match of routes.matchAll(/from '(\$flamme\/([^']+))'/gu)) {
      const modulePath = join(root, '.flamme', `${match[2]}.ts`);
      expect(
        existsSync(modulePath) || existsSync(join(root, '.flamme', match[2]!, 'index.ts')),
      ).toBe(true);
    }
  });

  it('gives each client its own barrel and its own generated bindings', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    await runCodegen({ config });
    const barrel = await readFile(join(root, '.flamme/shop/index.ts'), 'utf8');
    expect(barrel).toContain('export { default as Home }');
    expect(barrel).toContain("export * from './bindings'");
    const bindings = await readFile(join(root, '.flamme/shop/bindings.ts'), 'utf8');
    expect(bindings).toContain("bindClient('shop')");
    const clients = await readFile(join(root, '.flamme/clients.ts'), 'utf8');
    expect(clients).toContain("'shop',");
    expect(clients).toContain("'cms',");
  });

  it('compiles each client against its own schema only', async () => {
    const root = await twoClientProject();
    await writeFile(
      join(root, 'src/pages/shop/+page.gql'),
      'query Home { product(id: "1") { id title } }',
      'utf8',
    );
    const result = await runCodegen({ config: configOf(root) }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(result).toBeDefined();
    expect(String(result)).toContain('title');
  });

  it('names the per-client config the compiler reads', async () => {
    const root = await twoClientProject();
    const config = configOf(root);
    const shop = clientConfig(config, 'shop');
    expect(shop.clientName).toBe('shop');
    expect(shop.runtimeDir.endsWith(join('.flamme', 'shop'))).toBe(true);
    expect(shop.include).toEqual(['src/shop/**', 'src/pages/shop/**']);
  });
});
