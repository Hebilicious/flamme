/**
 * `--client <name>` and per-client reporting (`spec/spec.md` §4.10).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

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

const SHOP_QUERY = 'query Product { product(id: "1") { id name } }\n';
const SHOP_BROKEN = 'query Product { product(id: "1") { id title } }\n';
const CMS_QUERY = 'query Page { page(slug: "home") { slug title } }\n';
const SHOP_FRAGMENT = 'fragment ProductName on Product { name }\n';
const SHOP_SPREADS = 'query Product { product(id: "1") { id ...ProductName } }\n';

const MULTI_CONFIG = `export default {
  clients: {
    shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
    cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
  },
};
`;

const MULTI_FILES: FixtureOverrides = {
  'src/Info.gql': null,
  'flamme.config.ts': MULTI_CONFIG,
  'schema/shop.graphql': SHOP_SCHEMA,
  'schema/cms.graphql': CMS_SCHEMA,
  'src/shop/Product.gql': SHOP_QUERY,
  'src/cms/Page.gql': CMS_QUERY,
};

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = MULTI_FILES): Promise<CliFixture> {
  const created = await createFixture({ ...MULTI_FILES, ...overrides });
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

function diagnosticsOf(project: CliFixture): readonly Record<string, unknown>[] {
  const parsed = recordOf(JSON.parse(project.out.join('\n')));
  const raw = parsed['diagnostics'];
  return Array.isArray(raw) ? raw.map((entry) => recordOf(entry)) : [];
}

function diagnosticLines(project: CliFixture): readonly string[] {
  return project.out
    .join('\n')
    .split('\n')
    .filter((line) => /^[^ ].*?:\d+:\d+ {2}FLM\d+ {2}/.test(line));
}

describe('--client in the command line', () => {
  it('lists --client in command help for every command that accepts it', async () => {
    const helps = await Promise.all(
      ['generate', 'check', 'explain', 'refs', 'lsp'].map(async (command) => {
        const out: string[] = [];
        const code = await run([command, '--help'], { stdout: (line) => out.push(line) });
        return { command, code, text: out.join('\n') };
      }),
    );
    for (const { code, text } of helps) {
      expect(code).toBe(0);
      expect(text).toContain('--client');
    }
    const initHelp: string[] = [];
    expect(await run(['init', '--help'], { stdout: (line) => initHelp.push(line) })).toBe(0);
    expect(initHelp.join('\n')).not.toContain('--client');
  });

  it('rejects missing --client value or --client on init with exit 3', async () => {
    const project = await fixture();
    expect(await run(['check', '--client'], project.io)).toBe(3);
    expect(await run(['check', '--client='], project.io)).toBe(3);
    expect(await run(['init', '--client', 'shop'], project.io)).toBe(3);
  });
});

describe('check --client', () => {
  it('reports only the named client diagnostics under --human', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['check', '--client', 'shop', '--human'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^src\/shop\/Broken\.gql:1:\d+ {2}FLM1007 {2}shop {2}/);
    expect(project.out.join('\n')).not.toContain('cms');
    expect(project.out.join('\n').split('\n').at(-1)).toBe(
      'flamme: checked 0 document(s) in client "shop": 1 error(s), 0 warning(s).',
    );
  });

  it('exits 0 on a clean client even when the other client is broken', async () => {
    const project = await fixture({
      'src/cms/Page.gql': null,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(0);
    expect(diagnosticsOf(project)).toEqual([]);
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('names the client on each diagnostic record in JSON', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(1);
    const records = diagnosticsOf(project);
    expect(records).toHaveLength(1);
    expect(records[0]?.['code']).toBe('FLM1007');
    expect(records[0]?.['client']).toBe('shop');
    expect(records[0]?.['file']).toBe('src/shop/Broken.gql');
  });
});

describe('check on a two-client project', () => {
  it('reports both clients under --human, each diagnostic naming its own', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/cms/Page.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check', '--human'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^src\/cms\/Broken\.gql:1:\d+ {2}FLM1007 {2}cms {2}/);
    expect(lines[1]).toMatch(/^src\/shop\/Broken\.gql:1:\d+ {2}FLM1007 {2}shop {2}/);
  });

  it('reports clients on a clean run in JSON and --human', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toEqual({
      ok: true,
      documents: 2,
      diagnostics: [],
      clients: ['shop', 'cms'],
    });

    project.clear();
    expect(await run(['check', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toBe(
      'flamme: checked 2 document(s) in clients shop, cms: 0 error(s), 0 warning(s).',
    );
  });

  it('names every client on each record of check JSON', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/cms/Page.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check'], project.io)).toBe(1);
    const records = diagnosticsOf(project);
    expect(records).toHaveLength(2);
    expect(records.map((record) => record['client'])).toEqual(['cms', 'shop']);
    expect(Object.keys(records[0] ?? {}).toSorted()).toEqual([
      'client',
      'code',
      'column',
      'file',
      'hint',
      'line',
      'message',
      'severity',
    ]);
  });
});

describe('explain --client', () => {
  it('explains the document as that client compiled it', async () => {
    const project = await fixture();
    expect(await run(['explain', '--client', 'cms', 'Page'], project.io)).toBe(0);
    const report = recordOf(JSON.parse(project.out.join('\n')));
    expect(report['client']).toBe('cms');
    const document = recordOf(report['document']);
    expect(document['name']).toBe('Page');
    expect(document['rootType']).toBe('Query');
    expect(document['source']).toBe('src/cms/Page.gql');
  });

  it('marks the client in --human form too', async () => {
    const project = await fixture();
    expect(await run(['explain', '--client', 'shop', 'Product', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toContain('client      shop');
    expect(project.out.join('\n')).toContain('rootType    Query');
    expect(project.out.join('\n')).toContain('src/shop/Product.gql');
  });

  it('explains a document of any client when --client is omitted', async () => {
    const project = await fixture();
    for (const name of ['Product', 'Page']) {
      project.clear();
      // oxlint-disable-next-line eslint/no-await-in-loop -- one document per client, in order
      expect(await run(['explain', name], project.io)).toBe(0);
      const report = recordOf(JSON.parse(project.out.join('\n')));
      expect(report['document']).toMatchObject({ name, rootType: 'Query' });
    }
  });

  it('cannot reach a document of the other client', async () => {
    const project = await fixture();
    expect(await run(['explain', '--client', 'shop', 'Page'], project.io)).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toEqual({
      _tag: 'NotFound',
      kind: 'document',
      name: 'Page',
      available: ['Product'],
    });
  });
});

describe('refs --client', () => {
  it('finds the spread sites among that client documents', async () => {
    const project = await fixture({
      'src/shop/ProductName.gql': SHOP_FRAGMENT,
      'src/shop/Product.gql': SHOP_SPREADS,
    });
    expect(await run(['refs', '--client', 'shop', 'ProductName'], project.io)).toBe(0);
    const report = recordOf(JSON.parse(project.out.join('\n')));
    expect(report['client']).toBe('shop');
    expect(report['definition']).toMatchObject({
      file: 'src/shop/ProductName.gql',
      onType: 'Product',
    });
    expect(report['references']).toHaveLength(1);
  });

  it('marks the client in --human form', async () => {
    const project = await fixture({
      'src/shop/ProductName.gql': SHOP_FRAGMENT,
      'src/shop/Product.gql': SHOP_SPREADS,
    });
    expect(await run(['refs', '--client', 'shop', 'ProductName', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toContain('client      shop');
    expect(project.out.join('\n')).toContain('spreads     1');
  });
});

describe('generate --client', () => {
  it('writes the whole project tree so the root files stay correct', async () => {
    const project = await fixture();
    expect(await run(['generate', '--client', 'shop'], project.io)).toBe(0);
    const parsed = recordOf(JSON.parse(project.out.join('\n')));
    const written = Array.isArray(parsed['written']) ? parsed['written'] : [];
    expect(written).toContain('.flamme/clients.ts');
    expect(written).toContain('.flamme/shop/artifacts/Product.ts');
    expect(written).toContain('.flamme/cms/artifacts/Page.ts');
    const manifest: { readonly clients: readonly { readonly name: string }[] } = JSON.parse(
      await project.read('.flamme/manifest.json'),
    );
    expect(manifest.clients.map((client) => client.name)).toEqual(['shop', 'cms']);
  });

  it('reports a compile error of the named client with CompileFailed', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['generate', '--client', 'shop', '--human'], project.io)).toBe(1);
    expect(project.out.join('\n')).toMatch(/FLM1007 {2}shop {2}/);
    expect(await project.exists('.flamme')).toBe(false);
  });
});

describe('--client errors', () => {
  it('refuses a client on a single-schema project', async () => {
    const project = await fixture({
      'flamme.config.ts':
        "export default { schemaPath: './schema/shop.graphql', include: ['src/**/*.gql'] };\n",
      'src/Info.gql': null,
    });
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: expect.stringContaining('multi-client project'),
    });
  });

  it('lists the declared clients when the name is not one of them', async () => {
    const project = await fixture();
    const cases: readonly (readonly string[])[] = [
      ['check', '--client', 'nope'],
      ['generate', '--client', 'nope'],
      ['explain', 'Page', '--client', 'nope'],
      ['refs', 'ProductName', '--client', 'nope'],
    ];
    for (const argv of cases) {
      project.clear();
      // oxlint-disable-next-line eslint/no-await-in-loop -- one assertion per command, in order
      const code = await run(argv, project.io);
      expect(`${argv.join(' ')} => ${code}`).toBe(`${argv.join(' ')} => 1`);
      expect(JSON.parse(project.out.join('\n'))).toMatchObject({
        _tag: 'ConfigError',
        code: 'FLM2001',
        message: expect.stringContaining('shop, cms'),
      });
    }
    expect(await project.exists('.flamme')).toBe(false);
  });
});

describe('per-client persisted reporting', () => {
  it('reports one missing manifest per client', async () => {
    const project = await fixture();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    const records = diagnosticsOf(project);
    expect(records).toHaveLength(2);
    expect(records.some((record) => String(record['file']).includes('cms/persisted.json'))).toBe(
      true,
    );
    expect(records.some((record) => String(record['file']).includes('shop/persisted.json'))).toBe(
      true,
    );
  });

  it('passes once generate --persisted wrote both, and fails again when one drifts', async () => {
    const project = await fixture();
    expect(await run(['generate', '--persisted'], project.io)).toBe(0);
    expect(await project.exists('.flamme/shop/persisted.json')).toBe(true);
    expect(await project.exists('.flamme/cms/persisted.json')).toBe(true);

    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(0);

    await project.write('.flamme/shop/persisted.json', '{"operations":[]}\n');
    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    const records = diagnosticsOf(project);
    expect(records).toHaveLength(1);
    expect(String(records[0]?.['file'])).toContain('shop/persisted.json');
    expect(String(records[0]?.['message'])).toContain('Product');
  });

  it('checks one client manifest with --client', async () => {
    const project = await fixture();
    expect(await run(['check', '--persisted', '--client', 'shop'], project.io)).toBe(1);
    const records = diagnosticsOf(project);
    expect(records).toHaveLength(1);
    expect(String(records[0]?.['file'])).toContain('shop/persisted.json');
    expect(project.out.join('\n')).not.toContain('cms/persisted.json');
  });
});
