/**
 * The two surviving document surfaces of a page (`spec/spec.md` §4.3): the
 * `graphql()` tag inside a component is a **fragment** surface only, and a
 * page's query comes from `+page.gql` or from the `Page` export of `+page.ts`
 * (or `+layout.ts`).
 *
 * These tests pin the rules the surface simplification introduced: FLM1027 for
 * an inline query, and the page-module resolution with FLM1028/FLM1029/FLM1030.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { extractProject } from '../src/extract.js';
import {
  resolvePageModule,
  routingDocumentName,
  routingPagesPrefix,
} from '../src/page-module.js';
import { parse } from 'graphql';

import { loadSchema } from '../src/schema.js';
import { validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';
import type { RawDocument } from '../src/extract.js';

const SCHEMA = 'type Query { post(id: ID!): Post } type Post { id: ID! }';

const openProjects: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(openProjects.splice(0).map((entry) => entry.dispose()));
});

/** Writes one small project and returns its extraction. */
async function extract(
  files: Readonly<Record<string, string>>,
  config: Partial<ResolvedConfig> = {},
): Promise<{ readonly result: Awaited<ReturnType<typeof extractProject>>; readonly root: string }> {
  const project = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  openProjects.push(project);
  const resolved = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'], ...config },
    project.root,
  );
  return { result: await extractProject(resolved), root: project.root };
}

describe('FLM1027: an inline query in a component', () => {
  it('is an error naming the file, the document and the operation', async () => {
    const { result } = await extract({
      'src/components/Panel.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const panel = graphql\`query Panel { post(id: "1") { id } }\`
</script>
`,
    });
    expect(result.documents.map((document) => document.name)).toEqual([]);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1027');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe('error');
    expect(diagnostic?.location.file).toBe('src/components/Panel.vue');
    expect(diagnostic?.message).toContain('src/components/Panel.vue');
    expect(diagnostic?.message).toContain('query "Panel"');
    expect(diagnostic?.message).toContain('+page.gql');
    expect(diagnostic?.message).toContain('+page.ts');
  });

  it('leaves a fragment colocated in a component alone', async () => {
    const { result } = await extract({
      'src/components/Panel.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const panel = graphql\`fragment Panel on Post { id }\`
</script>
`,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.documents.map((document) => document.name)).toEqual(['Panel']);
  });

  it('leaves a mutation and a subscription colocated in a component alone', async () => {
    const { result } = await extract({
      'src/components/Panel.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const change = graphql\`mutation Change { post(id: "1") { id } }\`
const watch = graphql\`subscription Watch { post(id: "1") { id } }\`
</script>
`,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.documents.map((document) => document.kind)).toEqual(['mutation', 'subscription']);
  });
});

describe('the Page export of a page module', () => {
  it('resolves a graphql() tag to the page document', async () => {
    const source = `import { graphql } from '$flamme'

export const Page = graphql\`query Info { post(id: "1") { id } }\`
`;
    const { result, root } = await extract({ 'src/pages/+page.ts': source });
    expect(result.diagnostics).toEqual([]);
    const resolution = resolvePageModule({
      file: `${root}/src/pages/+page.ts`,
      relativePath: 'src/pages/+page.ts',
      source,
      documents: result.documents,
    });
    expect(resolution.diagnostic).toBeUndefined();
    expect(resolution.document?.name).toBe('Info');
  });

  it('follows an identifier imported from a shared module to its document', async () => {
    const shared = `import { graphql } from '$flamme'

export const SpeciesDocument = graphql\`query Species { post(id: "1") { id } }\`
`;
    const page = `import { SpeciesDocument } from '../documents/species.js'

export const Page = SpeciesDocument
`;
    const { result, root } = await extract({
      'src/documents/species.ts': shared,
      'src/pages/+page.ts': page,
    });
    expect(result.diagnostics).toEqual([]);
    const resolution = resolvePageModule({
      file: `${root}/src/pages/+page.ts`,
      relativePath: 'src/pages/+page.ts',
      source: page,
      documents: result.documents,
    });
    expect(resolution.diagnostic).toBeUndefined();
    expect(resolution.document?.name).toBe('Species');
    expect(resolution.document?.relativePath).toBe('src/documents/species.ts');
  });

  it('follows an identifier imported from a .gql file to its document', async () => {
    const page = `import Info from '../documents/Info.gql'

export const Page = Info
`;
    const { result, root } = await extract({
      'src/documents/Info.gql': 'query Info { post(id: "1") { id } }',
      'src/pages/+page.ts': page,
    });
    expect(result.diagnostics).toEqual([]);
    const resolution = resolvePageModule({
      file: `${root}/src/pages/+page.ts`,
      relativePath: 'src/pages/+page.ts',
      source: page,
      documents: result.documents,
    });
    expect(resolution.document?.name).toBe('Info');
  });

  it('FLM1028: reports a page module with no Page export', async () => {
    const { result } = await extract({
      'src/pages/+page.ts': `import { graphql } from '$flamme'

export const Other = graphql\`query Other { post(id: "1") { id } }\`
`,
    });
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1028');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe('error');
    expect(diagnostic?.location.file).toBe('src/pages/+page.ts');
    expect(diagnostic?.message).toContain('"Page"');
  });

  it('FLM1029: reports a Page export that is not a document', async () => {
    const { result } = await extract({
      'src/pages/+page.ts': 'export const Page = 42\n',
    });
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1029');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe('error');
    expect(diagnostic?.message).toContain('"Page"');
  });

  it('FLM1029: reports a Page import that names no document', async () => {
    const { result } = await extract({
      'src/documents/empty.ts': 'export const Nothing = 1\n',
      'src/pages/+page.ts': "import { Nothing } from '../documents/empty.js'\n\nexport const Page = Nothing\n",
    });
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1029');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.message).toContain('empty');
  });

  it('FLM1030: reports a directory that declares both +page.gql and +page.ts', async () => {
    const { result } = await extract({
      'src/pages/+page.gql': 'query Info { post(id: "1") { id } }',
      'src/pages/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query Shadow { post(id: "2") { id } }\`
`,
    });
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1030');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.severity).toBe('error');
    expect(diagnostic?.message).toContain('+page.gql');
    expect(diagnostic?.message).toContain('+page.ts');
  });

  it('FLM1030: reports +layout.ts beside +layout.gql the same way', async () => {
    const { result } = await extract({
      'src/pages/+layout.gql': 'query Favorites { post(id: "1") { id } }',
      'src/pages/+layout.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query Shadow { post(id: "2") { id } }\`
`,
    });
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM1030');
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.message).toContain('+layout.gql');
  });
});

describe('resolvePageModule', () => {
  const documents: readonly RawDocument[] = [];

  it('stays silent on a module the scanner could not parse, because FLM1011 covers it', () => {
    const resolution = resolvePageModule({
      file: '/app/src/pages/+page.ts',
      relativePath: 'src/pages/+page.ts',
      source: 'const = (',
      documents,
    });
    expect(resolution.document).toBeUndefined();
    expect(resolution.diagnostic).toBeUndefined();
  });
});

describe('the pages-directory scope of the Page export', () => {
  it('ignores a +page.ts outside routing.pagesDir', async () => {
    const { result } = await extract({
      'src/routes/+page.ts': 'export const unrelated = 1\n',
    });
    expect(result.diagnostics).toEqual([]);
  });
});

describe('two pages with a colocated document file', () => {
  it('does not report FLM1010 for the routing convention\'s own documents', async () => {
    const { result, root } = await extract({
      'src/pages/a/+page.gql': 'query A { post(id: "1") { id } }',
      'src/pages/b/+page.gql': 'query B { post(id: "2") { id } }',
    });
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'] },
      root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const diagnostics = validateProject({ config, schema, documents: result.documents });
    expect(diagnostics.map((entry) => entry.code)).toEqual([]);
  });

  it('still reports FLM1010 for two documents a .gql import could not tell apart', async () => {
    const { result, root } = await extract({
      'src/one/Info.gql': 'query One { post(id: "1") { id } }',
      'src/two/Info.gql': 'query Two { post(id: "2") { id } }',
    });
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'] },
      root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const diagnostics = validateProject({ config, schema, documents: result.documents });
    expect(diagnostics.map((entry) => entry.code)).toEqual(['FLM1010']);
  });

  it('does not report FLM1010 for two pages declaring the same document handle', async () => {
    // `+page.<handle>.gql` is scoped to its own directory (the router reads it by handle), so two
    // routes may each declare `types` — the exemption is the documentFile's *pattern*, not one name
    const { result, root } = await extract({
      'src/pages/a/+page.gql': 'query A { post(id: "1") { id } }',
      'src/pages/a/+page.types.gql': 'query ATypes { post(id: "1") { id } }',
      'src/pages/b/+page.gql': 'query B { post(id: "2") { id } }',
      'src/pages/b/+page.types.gql': 'query BTypes { post(id: "2") { id } }',
    });
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'] },
      root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const diagnostics = validateProject({ config, schema, documents: result.documents });
    expect(diagnostics.map((entry) => entry.code)).toEqual([]);
  });

  it('does not exempt a name the documentFile pattern does not match', async () => {
    // a file that only looks like a named document (`+pagefoo.gql` has no `.handle` infix, and a
    // handle is `[A-Za-z0-9_]+`) is still imported by path, so FLM1010 keeps reporting it
    const { result, root } = await extract({
      'src/pages/a/+pagefoo.gql': 'query A { post(id: "1") { id } }',
      'src/pages/b/+pagefoo.gql': 'query B { post(id: "2") { id } }',
    });
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'] },
      root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const diagnostics = validateProject({ config, schema, documents: result.documents });
    expect(diagnostics.map((entry) => entry.code)).toEqual(['FLM1010']);
  });
});

/** A stand-in document: the resolver only reads `name` and `file`. */
function doc(name: string, file: string): RawDocument {
  return {
    name,
    kind: 'query',
    raw: `query ${name} { post(id: "1") { id } }`,
    file,
    relativePath: file.replace('/app/', ''),
    surface: 'tag',
    offset: 0,
    start: 0,
    end: 0,
    sourceOffsets: [],
    ast: parse(`query ${name} { post(id: "1") { id } }`),
    source: '',
  };
}

/** A `+page.ts` whose `Page` export is a `graphql()` tag in the module itself. */
const PAGE_TAG = `import { graphql } from '$flamme'

export const Page = graphql\`query Info { post(id: "1") { id } }\`
`;

/** Resolves the fixture module against `documents`. */
function resolvePage(source: string, documents: readonly RawDocument[] = []) {
  return resolvePageModule({
    file: '/app/src/pages/+page.ts',
    relativePath: 'src/pages/+page.ts',
    source,
    documents,
  });
}

describe('resolvePageModule, branch by branch', () => {
  it('reports an alias cycle', () => {
    const resolution = resolvePage('const Page = Other\nexport { Page }\nconst Other = Page\n');
    expect(resolution.document).toBeUndefined();
    expect(resolution.diagnostic?.message).toContain('is a cycle');
  });

  it('reports an export with no declaration', () => {
    const resolution = resolvePage('export { Page }\n');
    expect(resolution.diagnostic?.message).toContain('is not declared in the module');
  });

  it('reports a Page binding that is not a document at all', () => {
    const resolution = resolvePage('const helper = 1\nexport const Page = helper\n');
    expect(resolution.diagnostic?.code).toBe('FLM1029');
    expect(resolution.diagnostic?.message).toContain('not a document');
  });

  it('finds the document by name when it was extracted from another file', () => {
    const resolution = resolvePage(PAGE_TAG, [doc('Info', '/app/src/documents/info.ts')]);
    expect(resolution.document?.file).toBe('/app/src/documents/info.ts');
  });

  it('reports a tag whose document was never extracted', () => {
    const resolution = resolvePage(PAGE_TAG, []);
    expect(resolution.diagnostic?.code).toBe('FLM1029');
    expect(resolution.diagnostic?.message).toContain('declares no document');
  });

  it('follows an import with no extension at all', () => {
    const shared = "import { graphql } from '$flamme'\nexport const SpeciesDocument = graphql`query Species { post(id: \"1\") { id } }`\n";
    const page = "import { SpeciesDocument } from '../documents/species'\n\nexport const Page = SpeciesDocument\n";
    const resolution = resolvePageModule({
      file: '/app/src/documents/shared.ts',
      relativePath: 'src/documents/shared.ts',
      source: page,
      documents: [
        { ...doc('Species', '/app/src/documents/species.ts'), source: shared },
      ],
    });
    expect(resolution.document?.name).toBe('Species');
  });

  it('follows an absolute import specifier', () => {
    const page = "import Info from '/app/src/documents/Info.gql'\n\nexport const Page = Info\n";
    const resolution = resolvePage(page, [doc('Info', '/app/src/documents/Info.gql')]);
    expect(resolution.document?.name).toBe('Info');
  });

  it('reports a package import as no document', () => {
    const page = "import { Thing } from '$flamme'\n\nexport const Page = Thing\n";
    const resolution = resolvePage(page, [doc('Info', '/app/src/documents/Info.gql')]);
    expect(resolution.diagnostic?.message).toContain('"$flamme" declares no document');
  });

  it('resolves an ambiguous module through the <Name>Document spelling', () => {
    const page = "import { SpeciesDocument } from '../documents/species'\n\nexport const Page = SpeciesDocument\n";
    const resolution = resolvePage(page, [
      doc('Species', '/app/src/documents/species.ts'),
      doc('Other', '/app/src/documents/species.ts'),
    ]);
    expect(resolution.document?.name).toBe('Species');
  });

  it('reports an import that names none of several documents', () => {
    const page = "import { Whatever } from '../documents/species'\n\nexport const Page = Whatever\n";
    const resolution = resolvePage(page, [
      doc('Species', '/app/src/documents/species.ts'),
      doc('Other', '/app/src/documents/species.ts'),
    ]);
    expect(resolution.diagnostic?.message).toContain('declares 2 documents');
    expect(resolution.diagnostic?.message).toContain('import one by name');
  });

  it('reads a fragment document and an unparsable tag name as no name', () => {
    const fragment = "import { graphql } from '$flamme'\n\nexport const Page = graphql`fragment Panel on Post { id }`\n";
    expect(resolvePage(fragment, [doc('Panel', '/app/src/pages/+page.ts')]).document?.name).toBe('Panel');
    expect(resolvePage(fragment, []).diagnostic?.code).toBe('FLM1029');
  });
});

describe('the routing convention helpers', () => {
  const CONFIG = (routing?: Readonly<Record<string, unknown>>): ResolvedConfig =>
    resolveConfig(
      routing === undefined ? { schema: SCHEMA } : { schema: SCHEMA, routing },
      '/app',
    );

  it('falls back to src/pages for a missing, empty or escaping pagesDir', () => {
    expect(routingPagesPrefix(CONFIG())).toBe('src/pages/');
    expect(routingPagesPrefix(CONFIG({ pagesDir: './' }))).toBe('src/pages/');
    expect(routingPagesPrefix(CONFIG({ pagesDir: '/absolute' }))).toBe('src/pages/');
    expect(routingPagesPrefix(CONFIG({ pagesDir: '../outside' }))).toBe('src/pages/');
  });

  it('normalizes a configured pagesDir', () => {
    expect(routingPagesPrefix(CONFIG({ pagesDir: 'app/pages/' }))).toBe('app/pages/');
    expect(routingPagesPrefix(CONFIG({ pagesDir: './app/pages' }))).toBe('app/pages/');
  });

  it('reads the configured document file names, with a default per role', () => {
    expect(routingDocumentName(CONFIG(), 'page')).toBe('+page.gql');
    expect(routingDocumentName(CONFIG(), 'layout')).toBe('+layout.gql');
    expect(routingDocumentName(CONFIG({ documentFile: 'query.gql' }), 'page')).toBe('query.gql');
    expect(routingDocumentName(CONFIG({ layoutDocumentFile: 'shell.gql' }), 'layout')).toBe(
      'shell.gql',
    );
    expect(routingDocumentName(CONFIG({ documentFile: 'nested/query.gql' }), 'page')).toBe(
      '+page.gql',
    );
  });
});
