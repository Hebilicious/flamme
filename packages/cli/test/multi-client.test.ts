/**
 * `--client <name>` and per-client reporting (`spec/spec.md` §4.10).
 *
 * A two-client fixture is a real temp project: two schemas, one document each, and a
 * `clients` record that decides which glob owns which file. Nothing here is mocked, so a
 * `--client` run compiles the client's own schema and the rest of the suite's
 * single-schema fixtures stay the proof that the flag changes nothing without a `clients`
 * record.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { parseArgs, run, usageLines, type CommandName } from '../src/index.js';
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

/** A shop document that compiles, and one that names a field the shop schema does not have. */
const SHOP_QUERY = 'query Product { product(id: "1") { id name } }\n';
const SHOP_BROKEN = 'query Product { product(id: "1") { id title } }\n';

/** The CMS document and the fragment the shop document spreads. */
const CMS_QUERY = 'query Page { page(slug: "home") { slug title } }\n';
const SHOP_FRAGMENT = 'fragment ProductName on Product { name }\n';
const SHOP_SPREADS = 'query Product { product(id: "1") { id ...ProductName } }\n';

/** The two-client config the flag is built for. */
const MULTI_CONFIG = `export default {
  clients: {
    shop: { schemaPath: './schema/shop.graphql', include: ['src/shop/**'] },
    cms: { schemaPath: './schema/cms.graphql', include: ['src/cms/**'] },
  },
};
`;

/**
 * The two-client project. `src/Info.gql` is the single-schema fixture's document, and no client
 * claims it: `createFixture` merges over this record, so the shared default has to be removed
 * explicitly or every run reports `FLM2006` for it.
 */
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

/** The object view of a parsed JSON value; `{}` for anything else. */
function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** Every record of a parsed JSON array of objects. */
function recordsOf(project: CliFixture): readonly Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(project.out.join('\n'));
  return Array.isArray(parsed) ? parsed.map((entry) => recordOf(entry)) : [];
}

/**
 * The diagnostic lines of a human `check` run, without the summary. The split is the first `":d:d"`
 * run, not a `src/` prefix: a persisted-manifest drift points at `.flamme/<client>/persisted.json`.
 */
function diagnosticLines(project: CliFixture): readonly string[] {
  return project.out.filter((line) => /^[^ ].*?:\d+:\d+ {2}FLM\d+ {2}/.test(line));
}

describe('--client in the command line', () => {
  it('parses on every command that accepts it, in both spellings', () => {
    const cases: readonly (readonly string[])[] = [
      ['check', '--client', 'shop'],
      ['check', '--client=cms'],
      ['generate', '--client', 'shop', '--persisted'],
      ['explain', 'Doc', '--client', 'cms'],
      ['refs', 'Frag', '--client=shop'],
    ];
    for (const argv of cases) {
      const result = parseArgs(argv);
      expect(`${argv.join(' ')} => ${result.kind}`).toBe(`${argv.join(' ')} => command`);
      // `init` is the one command that has no `--client`, and it is not in `cases`.
      const client =
        result.kind === 'command' && result.args.command !== 'init'
          ? result.args.client
          : undefined;
      expect(client).toBe(argv.join(' ').includes('cms') ? 'cms' : 'shop');
    }
    // Without the flag every parsed command still carries the field, as `undefined`.
    const bare = parseArgs(['check']);
    const bareClient =
      bare.kind === 'command' && bare.args.command !== 'init' ? bare.args.client : 'missing';
    expect(bareClient).toBeUndefined();
  });

  it('needs a value and lists itself in the help text', () => {
    const missing = parseArgs(['check', '--client']);
    expect(missing.kind).toBe('usage-error');
    expect(missing.kind === 'usage-error' ? missing.message : '').toContain('--client');
    expect(parseArgs(['check', '--client='])).toMatchObject({ kind: 'usage-error' });
    // `init` has no config to point at, so it has no clients to narrow either.
    expect(parseArgs(['init', '--client', 'shop'])).toMatchObject({ kind: 'usage-error' });

    // The flag reaches `--help`, globally and per command, and `init` does not have it.
    const global = usageLines();
    expect(
      global.some((line) =>
        /^ {2}--client <name> +one client of a multi-client project/.test(line),
      ),
    ).toBe(true);
    const accepts: readonly CommandName[] = ['generate', 'check', 'explain', 'refs'];
    for (const command of accepts) {
      expect(usageLines(command).join('\n')).toContain('--client <name>');
    }
    expect(usageLines('init').join('\n')).not.toContain('--client');
  });
});

describe('check --client', () => {
  it('reports only the named client diagnostics', async () => {
    // The broken document replaces the shop one: `Product` is one name, declared once.
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^src\/shop\/Broken\.gql:1:\d+ {2}FLM1007 {2}shop {2}/);
    expect(project.out.join('\n')).not.toContain('cms');
    // Core emits no artifacts for a failed run, so the count is the run's own.
    expect(project.out.at(-1)).toBe(
      'flamme: checked 0 document(s) in client "shop": 1 error(s), 0 warning(s).',
    );
  });

  it('exits 0 on a clean client even when the other client is broken', async () => {
    // `--client` compiles one client, so a failure in the other one is not this run's business.
    const project = await fixture({
      'src/cms/Page.gql': null,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(0);
    expect(diagnosticLines(project)).toEqual([]);
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('names the client on each record of check --json', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['check', '--json', '--client', 'shop'], project.io)).toBe(1);
    const records = recordsOf(project);
    expect(records).toHaveLength(1);
    expect(records[0]?.['code']).toBe('FLM1007');
    expect(records[0]?.['client']).toBe('shop');
    expect(records[0]?.['file']).toBe('src/shop/Broken.gql');
  });
});

describe('check on a two-client project', () => {
  it('reports both clients, each diagnostic naming its own', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/cms/Page.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^src\/cms\/Broken\.gql:1:\d+ {2}FLM1007 {2}cms {2}/);
    expect(lines[1]).toMatch(/^src\/shop\/Broken\.gql:1:\d+ {2}FLM1007 {2}shop {2}/);
    expect(project.out.at(-1)).toBe(
      'flamme: checked 0 document(s) in clients shop, cms (shop 1 error(s), cms 1 error(s)): 2 error(s), 0 warning(s).',
    );
  });

  it('says which clients it checked on a clean run', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    // A clean run names the clients it covered and has no per-client breakdown to add.
    expect(project.out).toEqual([
      'flamme: checked 2 document(s) in clients shop, cms: 0 error(s), 0 warning(s).',
    ]);
  });

  it('names every client on each record of check --json', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/cms/Page.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
      'src/cms/Broken.gql': 'query Page { page(slug: "x") { nope } }\n',
    });
    expect(await run(['check', '--json'], project.io)).toBe(1);
    const records = recordsOf(project);
    expect(records).toHaveLength(2);
    expect(records.map((record) => record['client'])).toEqual(['cms', 'shop']);
    // The record still has every documented member; a multi-client run only adds the client.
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
    expect(await run(['explain', '--client', 'cms', 'Page', '--json'], project.io)).toBe(0);
    const report = recordOf(JSON.parse(project.out.join('\n')));
    expect(report['client']).toBe('cms');
    expect(report['names']).toEqual(['Page']);
    const document = recordOf(report['document']);
    expect(document['name']).toBe('Page');
    expect(document['rootType']).toBe('Query');
    expect(document['source']).toBe('src/cms/Page.gql');
    // The shop client's document is not part of this compile.
    expect(report['names']).not.toContain('Product');
  });

  it('marks the client in the human form too', async () => {
    const project = await fixture();
    expect(await run(['explain', '--client', 'shop', 'Product'], project.io)).toBe(0);
    expect(project.out).toContain('client      shop');
    expect(project.out.join('\n')).toContain('rootType    Query');
    expect(project.out.join('\n')).toContain('src/shop/Product.gql');
  });

  it('cannot reach a document of the other client', async () => {
    const project = await fixture();
    // `Page` belongs to cms: compiled as shop, it does not exist.
    expect(await run(['explain', '--client', 'shop', 'Page'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('no document named "Page"');
    expect(project.err.join('\n')).toContain('Product');
  });
});

describe('refs --client', () => {
  it('finds the spread sites among that client documents', async () => {
    const project = await fixture({
      'src/shop/ProductName.gql': SHOP_FRAGMENT,
      'src/shop/Product.gql': SHOP_SPREADS,
    });
    expect(await run(['refs', '--client', 'shop', 'ProductName', '--json'], project.io)).toBe(0);
    const report = recordOf(JSON.parse(project.out.join('\n')));
    expect(report['client']).toBe('shop');
    expect(report['definition']).toMatchObject({
      file: 'src/shop/ProductName.gql',
      onType: 'Product',
    });
    expect(report['references']).toHaveLength(1);
  });

  it('marks the client in the human form', async () => {
    const project = await fixture({
      'src/shop/ProductName.gql': SHOP_FRAGMENT,
      'src/shop/Product.gql': SHOP_SPREADS,
    });
    expect(await run(['refs', '--client', 'shop', 'ProductName'], project.io)).toBe(0);
    expect(project.out).toContain('client      shop');
    expect(project.out.join('\n')).toContain('spreads     1');
  });
});

describe('generate --client', () => {
  it('writes the whole project tree so the root files stay correct', async () => {
    const project = await fixture();
    expect(await run(['generate', '--client', 'shop'], project.io)).toBe(0);
    // The root files describe every client, so a narrowed write could not keep them correct; the
    // flag narrows the report only, and the tree is the one a plain generate writes.
    expect(project.out).toContain('.flamme/clients.ts');
    expect(project.out).toContain('.flamme/shop/artifacts/Product.ts');
    expect(project.out).toContain('.flamme/cms/artifacts/Page.ts');
    const manifest: { readonly clients: readonly { readonly name: string }[] } = JSON.parse(
      await project.read('.flamme/manifest.json'),
    );
    expect(manifest.clients.map((client) => client.name)).toEqual(['shop', 'cms']);
  });

  it('reports a compile error of the named client on stderr', async () => {
    const project = await fixture({
      'src/shop/Product.gql': null,
      'src/shop/Broken.gql': SHOP_BROKEN,
    });
    expect(await run(['generate', '--client', 'shop'], project.io)).toBe(1);
    expect(project.err.join('\n')).toMatch(/FLM1007 {2}shop {2}/);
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
    expect(await run(['check', '--client', 'shop'], project.io)).toBe(2);
    expect(project.out).toEqual([]);
    const text = project.err.join('\n');
    expect(text).toContain('flamme: FLM2001:');
    expect(text).toContain('multi-client project');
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
      // Sequential on purpose: each case asserts on the output the previous one cleared.
      // oxlint-disable-next-line eslint/no-await-in-loop -- one assertion per command, in order
      const code = await run(argv, project.io);
      expect(`${argv.join(' ')} => ${code}`).toBe(`${argv.join(' ')} => 2`);
      const text = project.err.join('\n');
      expect(text).toContain("--client nope is not one of the project's clients");
      expect(text).toContain('shop, cms');
    }
    // Nothing was written by the two runs that would have written a tree.
    expect(await project.exists('.flamme')).toBe(false);
  });
});

describe('per-client persisted reporting', () => {
  it('reports one missing manifest per client', async () => {
    const project = await fixture();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(2);
    expect(lines.some((line) => line.includes('.flamme/cms/persisted.json'))).toBe(true);
    expect(lines.some((line) => line.includes('.flamme/shop/persisted.json'))).toBe(true);
  });

  it('passes once generate --persisted wrote both, and fails again when one drifts', async () => {
    const project = await fixture();
    expect(await run(['generate', '--persisted'], project.io)).toBe(0);
    expect(await project.exists('.flamme/shop/persisted.json')).toBe(true);
    expect(await project.exists('.flamme/cms/persisted.json')).toBe(true);

    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(0);

    // Only the shop manifest drifts: the run still reports the shop one, and only it.
    await project.write('.flamme/shop/persisted.json', '{"operations":[]}\n');
    project.clear();
    expect(await run(['check', '--persisted'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('.flamme/shop/persisted.json');
    expect(lines[0]).toContain('shop');
    expect(lines[0]).toContain('"Product"');
  });

  it('checks one client manifest with --client', async () => {
    const project = await fixture();
    expect(await run(['check', '--persisted', '--client', 'shop'], project.io)).toBe(1);
    const lines = diagnosticLines(project);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('.flamme/shop/persisted.json');
    expect(project.out.join('\n')).not.toContain('.flamme/cms/persisted.json');
  });
});
