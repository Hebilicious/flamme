/**
 * The generator's own fixture project (REQ-6): a real temp project with the whole convention matrix,
 * driven through `flamme generate`'s own extraction and the plugin's `generateRoutes`.
 *
 * The tree is deliberately the awkward case:
 *
 * - `index.vue`, `[id].vue`, `[[id]].vue` at the root;
 * - a nested directory with its own `+layout.vue` and a nested `[memberId]` page;
 * - a root `+layout.vue` with a colocated `+page.gql` query of its own;
 * - a page per query surface: a colocated `+page.gql` and a `+page.ts` page module whose `Page`
 *   export binds a colocated `.gql` document;
 * - `Int!` and `ID!` variables, so the coercion table is visible in the generated source;
 * - `plain.vue`, a page with **no** query at all: no loader, and the record must still be emitted.
 */
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';


import { extractProject, generate, loadConfig, resolveConfig, type ResolvedConfig } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ROUTES_FILE,
  ROUTES_SHIM_FILE,
  generateRoutes,
  routesAreCurrent,
  writeRoutes,
} from '../src/routes.js';

/** The temp projects this suite creates, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** One file of the fixture project. */
interface FixtureFile {
  readonly path: string;
  readonly content: string;
}

/** Writes a project into a temp directory and resolves its config. */
async function fixture(files: readonly FixtureFile[]): Promise<ResolvedConfig> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-routes-'));
  created.push(dir);
  await Promise.all(
    files.map(async (file) => {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, 'utf8');
    }),
  );
  return loadConfig(dir, { fallback: { schema: SCHEMA, include: ['src/**/*'] } });
}

/** A schema big enough for the fixture's documents; the route generator never reads it. */
const SCHEMA = `type Query {
  species(id: Int): Species
  speciesById(id: ID!): Species
  favorites: [Species!]!
  search(term: String!, first: Int): [Species!]!
}

type Species {
  id: ID!
  name: String!
  favorite: Boolean!
}
`;

/** The convention-matrix project. */
const FILES: readonly FixtureFile[] = [
  { path: 'schema.graphql', content: SCHEMA },
  {
    path: 'flamme.config.ts',
    content: "export default { schema: './schema.graphql', include: ['src/**/*'] }\n",
  },
  {
    path: 'src/pages/+layout.vue',
    content: [
      '<template><nav /><RouterView /></template>',
      '',
      '<script setup lang="ts">',
      "import { usePageQuery } from '@flamme/router/auto'",
      'const { data } = usePageQuery()',
      '</script>',
      '',
    ].join('\n'),
  },
  { path: 'src/pages/+layout.gql', content: 'query Favorites {\n  favorites {\n    id\n  }\n}\n' },
  { path: 'src/pages/index.vue', content: '<template><h1>Home</h1></template>\n' },
  {
    path: 'src/pages/[id].vue',
    content: '<template><p>{{ species?.name }}</p></template>\n',
  },
  {
    path: 'src/pages/[id]/species.gql',
    content: 'query Species($id: Int! = 1) { species(id: $id) { id name } }\n',
  },
  {
    path: 'src/pages/[id]/+page.ts',
    content: ["import Species from './species.gql'", 'export const Page = Species', ''].join('\n'),
  },
  {
    path: 'src/pages/[[optional]].vue',
    content: '<template><p /></template>\n',
  },
  {
    path: 'src/pages/[[optional]]/optional.gql',
    content: 'query Optional($optional: Int) {\n  species(id: $optional) {\n    id\n  }\n}\n',
  },
  {
    path: 'src/pages/[[optional]]/+page.ts',
    content: ["import Optional from './optional.gql'", 'export const Page = Optional', ''].join(
      '\n',
    ),
  },
  {
    path: 'src/pages/plain.vue',
    content: '<template><p>no query here</p></template>\n',
  },
  {
    path: 'src/pages/search/[term]/+page.gql',
    content: 'query Search($term: String!) {\n  search(term: $term) {\n    id\n  }\n}\n',
  },
  {
    path: 'src/pages/search/[term].vue',
    content: [
      '<template><p /></template>',
      '',
      '<script setup lang="ts">',
      "import Search from './[term]/+page.gql'",
      'void Search',
      '</script>',
      '',
    ].join('\n'),
  },
  {
    path: 'src/pages/teams/+layout.vue',
    content: '<template><RouterView /></template>\n',
  },
  { path: 'src/pages/teams/index.vue', content: '<template><p>teams</p></template>\n' },
  {
    path: 'src/pages/teams/[teamId].vue',
    content: '<template><p /></template>\n',
  },
  {
    path: 'src/pages/teams/[teamId]/team.gql',
    content: 'query Team($teamId: Int!) { species(id: $teamId) { id } }\n',
  },
  {
    path: 'src/pages/teams/[teamId]/+page.ts',
    content: ["import Team from './team.gql'", 'export const Page = Team', ''].join('\n'),
  },
  {
    path: 'src/pages/teams/members/[memberId].vue',
    content: '<template><p /></template>\n',
  },
  {
    path: 'src/pages/teams/members/[memberId]/member.gql',
    content: 'query Member($memberId: ID!) { speciesById(id: $memberId) { id name } }\n',
  },
  {
    path: 'src/pages/teams/members/[memberId]/+page.ts',
    content: ["import Member from './member.gql'", 'export const Page = Member', ''].join('\n'),
  },
];

/** A fixture file list with its config replaced, so no two writes race for one path. */
function withConfig(files: readonly FixtureFile[], content: string): readonly FixtureFile[] {
  return [
    ...files.filter((file) => file.path !== 'flamme.config.ts'),
    { path: 'flamme.config.ts', content },
  ];
}

/** Runs the plugin's route generation over the fixture project. */
async function generateProject(files: readonly FixtureFile[] = FILES) {
  const config = await fixture(files);
  const extraction = await extractProject(config, {});
  const run = await generateRoutes({
    config,
    documents: extraction.documents,
    artifacts: extraction.documents.map((document) => document.name),
  });
  const code = run.files.get(ROUTES_FILE);
  if (code === undefined) {
    throw new Error('generateRoutes did not produce a routes module');
  }
  return { config, run, code };
}

/** The `page` entry of the generated `pages` map for one route name. */
function pageEntry(code: string, name: string): string {
  const quoted = `'${name}': {`;
  const plain = `${name}: {`;
  const line = code
    .split('\n')
    .find((entry) => entry.trimStart().startsWith(quoted) || entry.trimStart().startsWith(plain));
  if (line === undefined) {
    throw new Error(`no page entry for "${name}"`);
  }
  return line.trim();
}

/** The generated import line whose specifier ends with this file name. */
/** The line that lazily imports `file`, which is how every component is emitted. */
function dynamicImportOf(code: string, file: string): string | undefined {
  return code.split('\n').find((line) => line.includes(`import('${file}')`));
}

describe('the generated route table', () => {
  it('plans one record per page, with the layout nesting', async () => {
    const { code } = await generateProject();

    expect(code).toContain("name: '+layout',");
    expect(code).toContain("name: '[id]',");
    expect(code).toContain("name: '[[optional]]',");
    expect(code).toContain("name: 'index',");
    expect(code).toContain("name: 'plain',");
    expect(code).toContain("name: 'search.[term]',");
    expect(code).toContain("name: 'teams',");
    expect(code).toContain("name: 'teams.+layout',");
    expect(code).toContain("name: 'teams.[teamId]',");
    expect(code).toContain("name: 'teams.members.[memberId]',");
    // the nested directory's layout nests under the root one
    expect(code).toContain("parent: '+layout',");
    expect(code.match(/parent: 'teams\.\+layout',/gu)).toHaveLength(2);
    // every record but the root layout carries a parent
    const records = code.slice(code.indexOf('export const records'), code.indexOf(']\n\n/**'));
    const names = [...records.matchAll(/name: '([^']+)',/gu)].map((match) => match[1]);
    const parents = [...records.matchAll(/parent: '([^']+)',/gu)].map((match) => match[1]);
    expect(parents).toHaveLength(names.length - 1);
    for (const parent of parents) {
      expect(names).toContain(parent);
    }
  });

  it('maps each file pattern to its route path and params', async () => {
    const { code } = await generateProject();

    expect(pageEntry(code, 'index')).toContain("path: '/'");
    expect(pageEntry(code, '[id]')).toContain("path: '/:id'");
    expect(pageEntry(code, '[[optional]]')).toContain("path: '/:optional?'");
    expect(pageEntry(code, 'search.[term]')).toContain("path: '/search/:term'");
    expect(pageEntry(code, 'teams')).toContain("path: '/teams'");
    expect(pageEntry(code, 'teams.[teamId]')).toContain("path: '/teams/:teamId'");
    expect(pageEntry(code, 'teams.members.[memberId]')).toContain(
      "path: '/teams/members/:memberId'",
    );
  });

  it('gives the layout the colocated +layout.gql and the page its own surfaces', async () => {
    const { code } = await generateProject();

    expect(pageEntry(code, '+layout')).toContain("documents: ['Favorites']");
    expect(pageEntry(code, 'index')).toContain('documents: []');
    expect(pageEntry(code, '[id]')).toContain("documents: ['Species']");
    expect(pageEntry(code, '[[optional]]')).toContain("documents: ['Optional']");
    expect(pageEntry(code, 'search.[term]')).toContain("documents: ['Search']");
    expect(pageEntry(code, 'teams.[teamId]')).toContain("documents: ['Team']");
    expect(pageEntry(code, 'teams.members.[memberId]')).toContain("documents: ['Member']");
  });

  it('leaves a page with no query without a loader', async () => {
    const { code } = await generateProject();
    const plain = code.slice(code.indexOf("name: 'plain',"));

    expect(pageEntry(code, 'plain')).toContain('documents: []');
    expect(plain.slice(0, plain.indexOf('},\n  {'))).toContain('loaders: [],');
    expect(pageEntry(code, 'teams.+layout')).toContain('documents: []');
    expect(pageEntry(code, 'teams')).toContain('documents: []');
  });

  it('emits the coerced param mapping for Int and ID variables', async () => {
    const { code } = await generateProject();

    expect(code).toContain("createPageLoader(client, DocSpecies, [{ variable: 'id', param: 'id', coercion: 'int' }])");
    expect(code).toContain("createPageLoader(client, DocTeam, [{ variable: 'teamId', param: 'teamId', coercion: 'int' }])");
    expect(code).toContain(
      "createPageLoader(client, DocMember, [{ variable: 'memberId', param: 'memberId', coercion: 'string' }])",
    );
    expect(code).toContain("createPageLoader(client, DocSearch, [{ variable: 'term', param: 'term', coercion: 'string' }])");
    expect(code).toContain(
      "createPageLoader(client, DocOptional, [{ variable: 'optional', param: 'optional', coercion: 'int' }])",
    );
  });

  it('lazily imports every component once, through a path relative to the generated tree', async () => {
    const { code } = await generateProject();

    // Components are dynamic imports, so a page lands in its own chunk instead of the entry.
    expect(dynamicImportOf(code, '../src/pages/+layout.vue')).toBeDefined();
    expect(dynamicImportOf(code, '../src/pages/[id].vue')).toBeDefined();
    expect(dynamicImportOf(code, '../src/pages/teams/members/[memberId].vue')).toBeDefined();
    // one import per file, never two
    expect(code.match(/import\('\.\.\/src\/pages\/index\.vue'\)/gu)).toHaveLength(1);
    const componentImports = code
      .split('\n')
      .filter((line) => line.includes('component: () => import(') && line.endsWith(".vue'),"));
    expect(componentImports).toHaveLength(10);
  });

  it('types the page registry so usePageQuery() needs no argument', async () => {
    const { code } = await generateProject();

    expect(code).toContain('export const pageQueries = {');
    expect(code).toContain("'[id]': null as unknown as PageData<typeof DocSpecies>,");
    expect(code).toContain("'teams.members.[memberId]': null as unknown as PageData<typeof DocMember>,");
    expect(code).toContain("declare module '@flamme/router/auto' {");
    expect(code).toContain("    readonly '[id]': PageData<typeof DocSpecies>");
    // the loader-less page is not in the registry
    expect(code).not.toContain("'plain': null as unknown as PageData");
    expect(code).not.toContain("readonly plain:");
  });

  it('reports the findings the plugin logs, and none for a conventional project', async () => {
    const { run } = await generateProject();

    expect(run.warnings).toEqual([]);
  });

  it('warns about a required variable with no matching param', async () => {
    const { run } = await generateProject([
      ...FILES,
      {
        path: 'src/pages/needs.vue',
        content: '<template><p /></template>\n',
      },
      {
        path: 'src/pages/needs/needs.gql',
        content: 'query Needs($missing: Int!) { species(id: $missing) { id } }\n',
      },
      {
        path: 'src/pages/needs/+page.ts',
        content: ["import Needs from './needs.gql'", 'export const Page = Needs', ''].join('\n'),
      },
    ]);

    const warning = run.warnings.find((entry) => entry.code === 'FLM3003');
    expect(warning?.file).toBe('src/pages/needs.vue');
    expect(warning?.message).toContain('$missing');
  });

  it('honours routing.pagesDir, pagesDir-relative documents and routing.params', async () => {
    const { code } = await generateProject([
      { path: 'schema.graphql', content: SCHEMA },
      {
        path: 'src/routes/+page.gql',
        content: 'query Favorites {\n  favorites {\n    id\n  }\n}\n',
      },
      {
        path: 'src/routes/pokemon/[pokemonId].vue',
        content: '<template><p /></template>\n',
      },
      {
        path: 'src/routes/pokemon/[pokemonId]/pokemon.gql',
        content: 'query Pokemon($id: Int!) { species(id: $id) { id } }\n',
      },
      {
        path: 'src/routes/pokemon/[pokemonId]/+page.ts',
        content: ["import Pokemon from './pokemon.gql'", 'export const Page = Pokemon', ''].join(
          '\n',
        ),
      },
      {
        path: 'flamme.config.ts',
        content: [
          'export default {',
          "  schema: './schema.graphql',",
          "  include: ['src/**/*'],",
          "  routing: { pagesDir: 'src/routes', params: { '/pokemon/:pokemonId': { pokemonId: 'id' } } },",
          '}',
          '',
        ].join('\n'),
      },
    ]);

    expect(code).toContain("path: '/pokemon/:pokemonId'");
    expect(code).toContain("createPageLoader(client, DocPokemon, [{ variable: 'id', param: 'pokemonId', coercion: 'int' }])");
    expect(pageEntry(code, 'pokemon.[pokemonId]')).toContain("file: 'src/routes/pokemon/[pokemonId].vue'");
  });
});

describe('the generated shim', () => {
  it('installs the route table into @flamme/router/auto', async () => {
    const { run } = await generateProject();
    const shim = run.files.get(ROUTES_SHIM_FILE);

    expect(shim).toContain("import { setGeneratedRoutes } from '@flamme/router/auto'");
    expect(shim).toContain("import { records } from '$flamme/routes'");
    expect(shim).toContain('setGeneratedRoutes(records)');
  });
});

describe('a project without a pages directory', () => {
  it('plans no routes and emits an empty table rather than failing', async () => {
    const { code, run } = await generateProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'flamme.config.ts', content: "export default { schema: './schema.graphql' }\n" },
      { path: 'src/App.vue', content: '<template><p>no pages</p></template>\n' },
    ]);

    expect(run.plan.routes).toEqual([]);
    expect(code).toContain('export const records: readonly FlammeRoute[] = [');
    expect(code).toContain('export default routes');
  });
});

describe('a project whose resolveConfig supplies the routing defaults', () => {
  it('reads them from the resolved config', async () => {
    const config = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, process.cwd());
    const extraction = await extractProject(config, {});

    // a project that configured no `routing` still gets the resolved conventions, `documentExtensions`
    // included: the planner and the compiler have to agree on which files are documents
    expect(config.routing?.pagesDir).toBe('src/pages');
    expect(config.routing?.documentFile).toBe('+page.gql');
    expect(config.routing?.layoutDocumentFile).toBe('+layout.gql');
    expect(config.routing?.documentExtensions).toEqual(['.gql', '.graphql']);
    const run = await generateRoutes({
      config,
      documents: extraction.documents,
      artifacts: [],
    });
    expect(run.plan.pagesDir).toBe('src/pages');
    expect(run.plan.documentFile).toBe('+page.gql');
    expect(run.plan.documentFiles).toEqual(['+page.gql', '+page.graphql']);
  });
});

describe('the CLI codegen path', () => {
  it('writes the route table in the same pass as the artifacts', async () => {
    const config = await fixture(
      withConfig(
        FILES,
        [
          "import { defineConfig } from '@flamme/core'",
          "import { flammeRoutesPlugin } from '@flamme/vite'",
          '',
          'export default defineConfig({',
          "  schema: './schema.graphql',",
          "  include: ['src/**/*'],",
          '  plugins: [flammeRoutesPlugin()],',
          '})',
          '',
        ].join('\n'),
      ),
    );

    // the CLI driver: `generate()` runs the plugin's `afterEmit`, which plans from the IR documents
    // the pass just emitted and writes both modules synchronously
    const result = await generate(config);

    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const routes = await readFile(join(config.runtimeDir, ROUTES_FILE), 'utf8');
    const shim = await readFile(join(config.runtimeDir, ROUTES_SHIM_FILE), 'utf8');
    expect(routes).toContain("name: '[[optional]]',");
    expect(routes).toContain("createPageLoader(client, DocOptional,");
    expect(shim).toContain('setGeneratedRoutes(records)');
    // the CLI driver writes the per-record modules too: a route component's rewritten
    // `$flamme/records/<record>` import has to resolve in a tree the CLI generated
    const records = await readdir(join(config.runtimeDir, 'records'));
    // one module per page record, named after the record (`[[optional]]` -> `__optional__`)
    expect(records.toSorted()).toEqual([
      '__optional__.ts',
      '_id_.ts',
      'search__term_.ts',
      'teams__teamId_.ts',
      'teams_members__memberId_.ts',
    ]);
    await expect(
      readFile(join(config.runtimeDir, 'records', records[0] ?? 'missing.ts'), 'utf8'),
    ).resolves.toContain('export function usePageQuery(');
    await expect(readFile(join(config.runtimeDir, 'records.ts'), 'utf8')).resolves.toContain(
      "export * from './routes'",
    );
  });

  it('leaves the generated modules alone when the plan has not changed', async () => {
    const config = await fixture(FILES);
    const extraction = await extractProject(config, {});
    const run = await generateRoutes({
      config,
      documents: extraction.documents,
      artifacts: extraction.documents.map((document) => document.name),
    });

    // first write creates both, the second finds them current
    const first = await writeRoutes(run, config.runtimeDir);
    const second = await writeRoutes(run, config.runtimeDir);
    // the route table, the shim, the barrel and one module per record that declares a loader
    expect(first).toContain(ROUTES_FILE);
    expect(first).toContain(ROUTES_SHIM_FILE);
    expect(first).toContain('records.ts');
    expect(first.filter((file) => file.startsWith('records/')).length).toBeGreaterThan(0);
    expect(first.toSorted()).toEqual(
      [...new Set([ROUTES_FILE, ROUTES_SHIM_FILE, 'records.ts', ...first])].toSorted(),
    );
    expect(second).toEqual([]);
    await expect(routesAreCurrent(run, config.runtimeDir)).resolves.toBe(true);
  });
});

/** A minimal project whose `include` names only `.vue` files. */
const NARROW_FILES: readonly FixtureFile[] = [
  { path: 'schema.graphql', content: SCHEMA },
  {
    path: 'flamme.config.ts',
    content: "export default { schema: './schema.graphql', include: ['src/**/*.vue'] }\n",
  },
  { path: 'src/pages/+layout.vue', content: '<template><RouterView /></template>\n' },
  { path: 'src/pages/index.vue', content: '<template><p>home</p></template>\n' },
  { path: 'src/pages/+layout.gql', content: 'query Layout {\n  favorites {\n    id\n  }\n}\n' },
];

describe('the colocated documents a narrow include would have missed', () => {
  const NARROW = NARROW_FILES;

  it('resolves the convention’s documents into include', async () => {
    const config = await fixture(NARROW);

    // the user's own glob is kept, and the two convention globs are added
    expect(config.include).toContain('src/**/*.vue');
    expect(config.include).toContain('src/pages/**/+page.gql');
    expect(config.include).toContain('src/pages/**/+layout.gql');
  });

  it('compiles a layout’s +layout.gql without the user listing it', async () => {
    const config = await fixture(NARROW);
    const extraction = await extractProject(config, {});
    const run = await generateRoutes({
      config,
      documents: extraction.documents,
      artifacts: extraction.documents.map((document) => document.name),
    });
    const result = await generate(config);

    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(extraction.documents.map((document) => document.name)).toContain('Layout');
    expect(run.files.get(ROUTES_FILE)).toContain("documents: ['Layout']");
    // and the artifact is emitted, so the generated loader names a module that exists
    await expect(readFile(join(config.runtimeDir, 'artifacts/Layout.ts'), 'utf8')).resolves.toContain(
      'query Layout',
    );
  });
});

describe('the convention with a routing configuration of its own', () => {
  it('adds the configured document names and the page modules of the convention', async () => {
    const config = await fixture([
      ...withConfig(
        NARROW_FILES,
        [
          'export default {',
          "  schema: './schema.graphql',",
          "  include: ['src/**/*.vue'],",
          "  routing: { pagesDir: 'app/routes', documentFile: '+query.graphql', layoutDocumentFile: '+shell.graphql' },",
          '}',
          '',
        ].join('\n'),
      ),
      { path: 'app/routes/index.vue', content: '<template><p>home</p></template>\n' },
      { path: 'app/routes/+query.graphql', content: 'query Home {\n  favorites {\n    id\n  }\n}\n' },
    ]);

    // one glob per configured extension for each document name: `+query.graphql` keeps its stem and
    // the default pair names both spellings
    expect(config.include).toEqual([
      'src/**/*.vue',
      'app/routes/**/+query.gql',
      'app/routes/**/+query.graphql',
      'app/routes/**/+shell.gql',
      'app/routes/**/+shell.graphql',
      'app/routes/**/+page.ts',
      'app/routes/**/+layout.ts',
    ]);
    const extraction = await extractProject(config, {});
    expect(extraction.documents.map((document) => document.name)).toContain('Home');
  });

  it('claims nothing for a pages directory that escapes the project', async () => {
    const config = await fixture(
      withConfig(
        NARROW_FILES,
        [
          'export default {',
          "  schema: './schema.graphql',",
          "  include: ['src/**/*.vue'],",
          "  routing: { pagesDir: '../pages', documentFile: 'nested/+page.gql' },",
          '}',
          '',
        ].join('\n'),
      ),
    );

    // only the globs the convention can name are added; an escaping directory and a path-shaped
    // document name add nothing
    expect(config.include).toEqual(['src/**/*.vue']);
  });
});
