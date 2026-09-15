/**
 * `.graphql` documents and the `routing.documentExtensions` knob, end to end.
 *
 * Flamme accepted only `.gql` before this: a `.graphql` file was neither discovered nor declared, so
 * `import Doc from './Doc.graphql'` had no ambient type, the compiler never saw the file, and a
 * `+page.graphql` was not a route document. The claim here is the whole path for both extensions at
 * once: **discovery and compilation** (the artifact exists), **the router loader** (the route table
 * carries the document of a `+page.graphql`), **the ambient declaration** (the `Doc.graphql` module spelling is
 * declared, and `vue-tsc` types the import), and a project that **narrows or extends** the list.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { extractProject, generate, loadConfig } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import { generateRoutes, writeRoutes } from '../src/routes.js';

const run = promisify(execFile);

/** The repository root, found from the working directory. */
const REPO = findRepo();

function findRepo(): string {
  let current = process.cwd();
  for (;;) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error('the repository root was not found from the working directory');
    }
    current = parent;
  }
}

/** Temp projects this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** The schema both fixture projects compile against. */
const SCHEMA = `type Query {
  species(id: Int!): Species
  favorites: [Species!]!
}

type Species {
  id: ID!
  name: String!
  flavorText: String
}
`;

/** One file of a fixture project. */
interface FixtureFile {
  readonly path: string;
  readonly content: string;
}

/** Writes a project into a temp directory (inside the repository, so `vue-tsc` resolves paths). */
async function project(files: readonly FixtureFile[]): Promise<string> {
  const dir = await mkdtemp(join(REPO, 'packages/vite/test/.extensions-'));
  created.push(dir);
  await Promise.all(
    files.map(async (file) => {
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, 'utf8');
    }),
  );
  return dir;
}

/** One page component: a template and nothing else, so `vue-tsc` sees a real SFC. */
function page(template: string): string {
  return `<template>${template}</template>\n`;
}

/** The exit code and output of a failed child process, without an assertion. */
function failureOf(error: unknown): { readonly code: number; readonly output: string } {
  if (typeof error !== 'object' || error === null) {
    return { code: 1, output: String(error) };
  }
  const code: unknown = Reflect.get(error, 'code');
  const stdout: unknown = Reflect.get(error, 'stdout');
  const stderr: unknown = Reflect.get(error, 'stderr');
  return {
    code: typeof code === 'number' ? code : 1,
    output: `${typeof stdout === 'string' ? stdout : ''}${typeof stderr === 'string' ? stderr : ''}`,
  };
}

/** Runs `vue-tsc` over one project and returns its exit code and output. */
async function typecheck(dir: string): Promise<{ readonly code: number; readonly output: string }> {
  try {
    const result = await run(
      join(REPO, 'node_modules/.bin/vue-tsc'),
      ['--noEmit', '-p', join(dir, 'tsconfig.json')],
      { cwd: REPO, maxBuffer: 16 * 1024 * 1024 },
    );
    return { code: 0, output: `${result.stdout}${result.stderr}` };
  } catch (error) {
    return failureOf(error);
  }
}

/** The tsconfig a fixture project type-checks with: the generated tree plus the sources. */
async function writeTsconfig(dir: string): Promise<void> {
  const paths: Record<string, string[]> = {
    $flamme: ['./.flamme/index.ts'],
    '$flamme/*': ['./.flamme/*'],
  };
  for (const entry of ['core', 'runtime', 'vue', 'router', 'router/auto']) {
    const [packageName, subpath] = entry.split('/');
    paths[`@flamme/${entry}`] = [
      join(REPO, `packages/${packageName}/src/${subpath ?? 'index'}.ts`),
    ];
  }
  await writeFile(
    join(dir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        extends: join(REPO, 'tsconfig.base.json'),
        compilerOptions: { lib: ['ES2023', 'DOM', 'DOM.Iterable'], types: ['node'], paths },
        include: ['.flamme/**/*.ts', 'src/**/*.ts', 'src/**/*.vue'],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

/** The mixed-extension project: a `.graphql` page, a `.gql` page, a `.graphql` layout document. */
const MIXED: readonly FixtureFile[] = [
  { path: 'schema.graphql', content: SCHEMA },
  {
    path: 'flamme.config.ts',
    content: "export default { schema: './schema.graphql', include: ['src/**/*'] }\n",
  },
  { path: 'src/pages/+layout.vue', content: page('<RouterView />') },
  { path: 'src/pages/+layout.graphql', content: 'query Chrome { favorites { id } }\n' },
  { path: 'src/pages/index.vue', content: page('<h1>Home</h1>') },
  { path: 'src/pages/index/+page.graphql', content: 'query Home { favorites { id name } }\n' },
  // two routes with the same document basename: the routing convention's own document
  // (`+page.graphql`) is exempt from FLM1010 however many routes declare one
  { path: 'src/pages/other.vue', content: page('<p>Other</p>') },
  { path: 'src/pages/other/+page.graphql', content: 'query Other { favorites { name } }\n' },
  { path: 'src/pages/about.vue', content: page('<p>About</p>') },
  { path: 'src/pages/about/+page.gql', content: 'query About { favorites { flavorText } }\n' },
  // a standalone `.graphql` document, imported by ordinary source
  { path: 'src/documents/Info.graphql', content: 'query Info { favorites { name } }\n' },
  {
    path: 'src/used.ts',
    content: ["import Info from './documents/Info.graphql'", 'export const used = Info', ''].join(
      '\n',
    ),
  },
];

describe('.graphql documents', () => {
  it('compile, type their import and load a +page.graphql as a route document', async () => {
    const dir = await project(MIXED);
    const config = await loadConfig(dir);

    const result = await generate(config);
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    // the standalone `.graphql` document compiled like any other
    await expect(readFile(join(dir, '.flamme/artifacts/Info.ts'), 'utf8')).resolves.toContain(
      'query Info',
    );
    // and both extensions are declared for every document surface
    const ambient = await readFile(join(dir, '.flamme/ambient.d.ts'), 'utf8');
    expect(ambient).toContain("declare module '*/Info.graphql'");
    expect(ambient).toContain("declare module '*/Info.gql'");
    expect(ambient).toContain("declare module '*/Home.graphql'");

    // the router: `+page.graphql` is the page's document, `+page.gql` is the other page's
    const extraction = await extractProject(config, {});
    const routes = await generateRoutes({
      config,
      documents: extraction.documents,
      artifacts: extraction.documents.map((entry) => entry.name),
    });
    await writeRoutes(routes, config.runtimeDir);
    const table = await readFile(join(dir, '.flamme/routes.ts'), 'utf8');
    expect(table).toContain('createPageLoader(client, DocHome, [])');
    expect(table).toContain('createPageLoader(client, DocAbout, [])');
    expect(table).toContain("import DocHome from '$flamme/artifacts/Home'");
    expect(table).toContain('DocChrome');
    expect(routes.warnings).toEqual([]);

    // the typed import: `import Info from './documents/Info.graphql'` resolves
    await writeTsconfig(dir);
    const checked = await typecheck(dir);
    expect(checked.output).not.toMatch(/error TS/u);
    expect(checked.code).toBe(0);
  }, 180_000);

  it('declare the import with the narrowed default and fail without the declaration', async () => {
    const dir = await project(MIXED);
    const config = await loadConfig(dir);
    await generate(config);
    await writeTsconfig(dir);

    // removing the `.graphql` declaration is what "only `.gql`" used to mean: the same import is
    // an unresolved module, so the passing run above is not a vacuous one
    const ambientPath = join(dir, '.flamme/ambient.d.ts');
    const ambient = await readFile(ambientPath, 'utf8');
    await writeFile(
      ambientPath,
      ambient.replaceAll(/declare module '\*\/Info\.graphql' \{[\s\S]*?\n\}\n/gu, ''),
      'utf8',
    );
    const stripped = await readFile(ambientPath, 'utf8');
    expect(stripped).not.toContain("'*/Info.graphql'");
    const missing = await typecheck(dir);
    expect(missing.code).not.toBe(0);
    expect(missing.output).toContain("Cannot find module './documents/Info.graphql'");
  }, 180_000);

  it('honour a narrowed or extended routing.documentExtensions', async () => {
    const narrowed = await project([
      { path: 'schema.graphql', content: SCHEMA },
      {
        path: 'flamme.config.ts',
        content:
          "export default { schema: './schema.graphql', routing: { documentExtensions: ['.gql'] } }\n",
      },
      { path: 'src/pages/index.vue', content: page('<h1 />') },
      { path: 'src/pages/index/+page.gql', content: 'query Home { favorites { id } }\n' },
      { path: 'src/pages/extra/+page.graphql', content: 'query Extra { favorites { id } }\n' },
    ]);
    const narrowedConfig = await loadConfig(narrowed);
    // the default include is built from the list, so `.graphql` is not even discovered
    expect(narrowedConfig.include[0]).toBe('src/**/*.{vue,ts,tsx,gql}');
    const narrowedResult = await generate(narrowedConfig);
    expect(narrowedResult.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const narrowedAmbient = await readFile(join(narrowed, '.flamme/ambient.d.ts'), 'utf8');
    expect(narrowedAmbient).toContain("declare module '*/Home.gql'");
    expect(narrowedAmbient).not.toContain('Home.graphql');
    await expect(readFile(join(narrowed, '.flamme/artifacts/Extra.ts'), 'utf8')).rejects.toThrow(
      /ENOENT/u,
    );

    // extended to a custom extension: discovery, compilation, ambient and the route document
    const custom = await project([
      { path: 'schema.graphql', content: SCHEMA },
      {
        path: 'flamme.config.ts',
        content:
          "export default { schema: './schema.graphql', routing: { documentExtensions: ['.graphqls'] } }\n",
      },
      { path: 'src/pages/index.vue', content: page('<h1 />') },
      { path: 'src/pages/index/+page.graphqls', content: 'query Home { favorites { id } }\n' },
      { path: 'src/documents/Info.graphqls', content: 'query Info { favorites { name } }\n' },
      {
        path: 'src/used.ts',
        content: [
          "import Info from './documents/Info.graphqls'",
          'export const used = Info',
          '',
        ].join('\n'),
      },
    ]);
    const customConfig = await loadConfig(custom);
    expect(customConfig.include[0]).toBe('src/**/*.{vue,ts,tsx,graphqls}');
    const customResult = await generate(customConfig);
    expect(customResult.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const customAmbient = await readFile(join(custom, '.flamme/ambient.d.ts'), 'utf8');
    expect(customAmbient).toContain("declare module '*/Home.graphqls'");
    expect(customAmbient).toContain("declare module '*/Info.graphqls'");
    expect(customAmbient).not.toContain("'*/Info.gql'");

    const extraction = await extractProject(customConfig, {});
    const routes = await generateRoutes({
      config: customConfig,
      documents: extraction.documents,
      artifacts: extraction.documents.map((entry) => entry.name),
    });
    await writeRoutes(routes, customConfig.runtimeDir);
    const table = await readFile(join(custom, '.flamme/routes.ts'), 'utf8');
    expect(table).toContain('createPageLoader(client, DocHome, [])');
    expect(routes.warnings).toEqual([]);

    await writeTsconfig(custom);
    const checked = await typecheck(custom);
    expect(checked.output).not.toMatch(/error TS/u);
    expect(checked.code).toBe(0);
  }, 240_000);
});
