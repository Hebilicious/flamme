/**
 * Multiple clients in one app (`spec/spec.md` §4.10).
 *
 * The build-time half of the feature: `clients` in `flamme.config.ts`, ownership by path, one
 * generated tree per client under `$flamme/<name>`, and the generated client names the runtime
 * record is typed against.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { clientConfig, clientsOf, resolveConfig } from '../src/config.js';
import {
  clientOwnershipDiagnostics,
  claimingClients,
  documentCandidatesOf,
} from '../src/clients.js';
import { generate, compileDocuments } from '../src/generate.js';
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
    // A synchronous read keeps the assertions readable; the file exists because the run wrote it.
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
      // A source file with no document in it is ordinary code and is never reported.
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

describe('the generated multi-client tree', () => {
  it('writes one complete tree per client plus the root the runtime reads', async () => {
    const project = await twoClients();
    try {
      const config = clientsConfig(project.root);
      const result = await generate(config);
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);

      // The generated client names, and the root barrel that exports only them.
      expect(result.written).toContain('clients.ts');
      expect(result.written).toContain('index.ts');
      expect(result.written).toContain('manifest.json');
      expect(result.written).toContain('ambient.d.ts');
      expect(result.written).toContain('tsconfig.json');

      // Each client's own barrel and artifacts.
      expect(result.written).toContain('shop/index.ts');
      expect(result.written).toContain('shop/artifacts/Product.ts');
      expect(result.written).toContain('cms/index.ts');
      expect(result.written).toContain('cms/artifacts/Page.ts');
      expect(result.written.some((file) => file.startsWith('shop/'))).toBe(true);

      // The artifact carries the client it was compiled for, which is what the runtime resolves.
      expect(result.artifacts.map((artifact) => [artifact.client, artifact.name])).toEqual([
        ['shop', 'Product'],
        ['cms', 'Page'],
      ]);

      const generated = fileReader(config.runtimeDir);
      // `$flamme/shop` resolves through the wildcard alias to the client's own barrel.
      expect(generated('clients.ts')).toContain("'shop',");
      expect(generated('clients.ts')).toContain(
        'export type ClientName = (typeof clients)[number]',
      );
      expect(generated('index.ts')).toContain("export * from './clients'");
      expect(generated('shop/index.ts')).toContain('export { default as Product }');
      expect(generated('cms/index.ts')).toContain('export { default as Page }');
      // The artifact literal names its client, so `useQuery(Product)` resolves the shop client.
      expect(generated('shop/artifacts/Product.ts')).toContain('"client": "shop"');
      expect(generated('cms/artifacts/Page.ts')).toContain('"client": "cms"');
      // The merged declarations point at the client-qualified module.
      expect(generated('ambient.d.ts')).toContain("declare module '*/Product.gql'");
      expect(generated('ambient.d.ts')).toContain("typeof import('./shop/artifacts/Product')");
      expect(generated('ambient.d.ts')).toContain("typeof import('./cms/artifacts/Page')");
      // One program covers every client tree, and no per-client tsconfig shadows it.
      expect(generated('tsconfig.json')).toContain('"shop/**/*.ts"');
      expect(generated('tsconfig.json')).toContain('"cms/**/*.ts"');
      expect(result.written).not.toContain('shop/tsconfig.json');
      // The aggregate manifest names every document with the client that compiled it.
      const manifest: {
        clients: { name: string }[];
        documents: { client: string; file: string }[];
      } = JSON.parse(generated('manifest.json'));
      expect(manifest.clients.map((client) => client.name)).toEqual(['shop', 'cms']);
      expect(manifest.documents.map((document) => document.file)).toEqual([
        'cms/artifacts/Page.ts',
        'shop/artifacts/Product.ts',
      ]);
      // Each client keeps its own manifest, and the two schemas hash differently.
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

  it('validates a document against its own schema only', async () => {
    const project = await twoClients({
      // `title` exists on the CMS Page, not on the shop Product.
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
      // Nothing was written: an error diagnostic stops the write.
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
});
