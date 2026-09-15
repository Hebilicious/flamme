/**
 * The type test of the generated per-record bindings: `vue-tsc` over a multi-record app.
 *
 * The claim is the one the feature exists for: a page writes `usePageQuery()` and its `data` is
 * **its own record's** document, with no type argument and no cast. The app under test is the real
 * shape (a page, a layout and a route group), and its record modules come from `emitRoutesModule`
 * verbatim; the artifacts are hand-written so each record's data has a different field, which is
 * what makes a swapped type visible instead of merely differently named.
 *
 * One `vue-tsc` run checks the app, then one more checks that a wrong field access is an error:
 * a type test that cannot fail proves nothing.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { extractProject, resolveConfig } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import { createArtifactIndex } from '../src/indexes.js';
import { rewriteFile } from '../src/rewrite.js';
import { generateRoutes, writeRoutes } from '../src/routes.js';

const execFileAsync = promisify(execFile);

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

/** Temp apps this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The artifact modules of the app, in the generated shape, with a field of their own each. */
const ARTIFACTS: Readonly<Record<string, string>> = {
  Home: artifact('HomeData', 'readonly message: string\nreadonly home: number'),
  Types: artifact('TypesData', 'readonly message: string\nreadonly types: readonly string[]'),
  Chrome: artifact('ChromeData', 'readonly message: string\nreadonly chrome: boolean'),
};

/** One artifact module with a distinctive data type, in the generated shape. */
function artifact(interfaceName: string, fields: string): string {
  return [
    "import type { Artifact } from '@flamme/runtime'",
    '',
    `export interface ${interfaceName} {`,
    ...fields.split('\n').map((line) => `  ${line}`),
    '}',
    '',
    `declare const document: Artifact<'query', ${interfaceName}, { readonly id: number }>`,
    'export default document',
    '',
  ].join('\n');
}

/** The page component, with the import the plugin's rewrite produced. */
function page(importFrom: string, body: string): string {
  return [
    '<template><p /></template>',
    '',
    '<script setup lang="ts">',
    `import { usePageQuery } from '${importFrom}'`,
    body,
    '</script>',
    '',
  ].join('\n');
}

/** Writes one project-relative file, creating its directory. */
async function write(dir: string, relative: string, content: string): Promise<void> {
  const target = join(dir, relative);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
}

/**
 * Writes the app: the pages (as the developer writes them), the generated tree through the same
 * `extractProject` + `generateRoutes` + `writeRoutes` path the plugin drives, the artifacts, and
 * the two page components as the transform's rewrite leaves them.
 */
async function writeApp(dir: string): Promise<void> {
  await write(dir, 'schema.graphql', 'type Query { message(id: Int!): String }\n');
  await write(
    dir,
    'src/pages/+layout.vue',
    page('@flamme/router/auto', 'const { data } = usePageQuery()\nvoid data'),
  );
  await write(dir, 'src/pages/+layout.gql', 'query Chrome { message(id: 3) }\n');
  await write(
    dir,
    'src/pages/index.vue',
    page('@flamme/router/auto', 'const { data } = usePageQuery()\nvoid data'),
  );
  await write(dir, 'src/pages/index/+page.gql', 'query Home { message(id: 1) }\n');
  await write(
    dir,
    'src/pages/(types)/+page.vue',
    page('@flamme/router/auto', 'const { data } = usePageQuery()\nvoid data'),
  );
  await write(dir, 'src/pages/(types)/+page.gql', 'query Types { message(id: 2) }\n');

  const config = resolveConfig({ schema: './schema.graphql', include: ['src/**/*'] }, dir);
  const extraction = await extractProject(config, {});
  const routes = await generateRoutes({
    config,
    documents: extraction.documents,
    artifacts: extraction.documents.map((entry) => entry.name),
  });
  await writeRoutes(routes, config.runtimeDir);

  await Promise.all(
    Object.entries(ARTIFACTS).map(([name, source]) =>
      write(dir, `.flamme/artifacts/${name}.ts`, source),
    ),
  );

  // the pages as the rewrite leaves them: the page and the group import their own record module,
  // the layout keeps the untyped import (its record is not a page record)
  for (const [relative, record] of [
    ['src/pages/index.vue', '$flamme/records/index'],
    ['src/pages/(types)/+page.vue', '$flamme/records/index__types_'],
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one file at a time, in order
    const source = await readFile(join(dir, relative), 'utf8');
    const rewritten = rewriteFile(source, {
      filename: join(dir, relative),
      relativePath: relative,
      // the rewrite only needs the page-query record here; the document/artifact lookup is empty
      index: createArtifactIndex([]),
      pageQueryRecord: record,
    });
    expect(rewritten.code).toContain(`from '${record}'`);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one file at a time, in order
    await writeFile(join(dir, relative), rewritten.code, 'utf8');
  }

  await write(
    dir,
    'src/checks.ts',
    [
      '/** `true` only when `T` is `any`, so a leak is a compile error rather than a silent pass. */',
      'type IsAny<T> = 0 extends 1 & T ? true : false',
      '',
      'export type Assert<T extends true> = T',
      '',
      "export type HomeData = import('../.flamme/artifacts/Home.js').HomeData",
      "export type TypesData = import('../.flamme/artifacts/Types.js').TypesData",
      "export type ChromeData = import('../.flamme/artifacts/Chrome.js').ChromeData",
      '',
      'export type HomeQueryData = import("../.flamme/records/index.js").PageQueryData',
      'export type TypesQueryData = import("../.flamme/records/index__types_.js").PageQueryData',
      '',
      '// each record module is typed to its own record’s document, and to nothing else',
      'export type HomeIsExact = Assert<HomeQueryData extends HomeData ? true : false>',
      'export type TypesIsExact = Assert<TypesQueryData extends TypesData ? true : false>',
      'export type HomeIsNotTypes = Assert<HomeQueryData extends TypesData ? false : true>',
      'export type TypesIsNotHome = Assert<TypesQueryData extends HomeData ? false : true>',
      '// neither is `any`',
      'export type HomeIsNotAny = Assert<IsAny<HomeQueryData> extends true ? false : true>',
      'export type TypesIsNotAny = Assert<IsAny<TypesQueryData> extends true ? false : true>',
      '',
    ].join('\n'),
  );

  await write(
    dir,
    'tsconfig.json',
    `${JSON.stringify(
      {
        extends: join(REPO, 'tsconfig.base.json'),
        compilerOptions: {
          lib: ['ES2023', 'DOM', 'DOM.Iterable'],
          types: ['node'],
          paths: {
            $flamme: ['./.flamme/index.ts'],
            '$flamme/*': ['./.flamme/*'],
            ...Object.fromEntries(
              ['core', 'runtime', 'vue', 'router', 'router/auto', 'router/codegen'].map((entry) => [
                `@flamme/${entry}`,
                [
                  join(
                    REPO,
                    `packages/${entry.split('/')[0]}/src/${entry.split('/')[1] ?? 'index'}.ts`,
                  ),
                ],
              ]),
            ),
          },
        },
        include: ['.flamme/**/*.ts', 'src/**/*.ts', 'src/**/*.vue'],
      },
      null,
      2,
    )}\n`,
  );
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

/** Runs `vue-tsc` over one app and returns its exit code and output. */
async function typecheck(dir: string): Promise<{ readonly code: number; readonly output: string }> {
  try {
    const result = await execFileAsync(
      join(REPO, 'node_modules/.bin/vue-tsc'),
      ['--noEmit', '-p', join(dir, 'tsconfig.json')],
      { cwd: REPO, maxBuffer: 16 * 1024 * 1024 },
    );
    return { code: 0, output: `${result.stdout}${result.stderr}` };
  } catch (error) {
    return failureOf(error);
  }
}

describe('the record bindings, checked by vue-tsc', () => {
  it('gives every routed call site its own record’s data, with no any and no cast', async () => {
    const dir = await mkdtemp(join(REPO, 'packages/vite/test/.records-types-'));
    created.push(dir);
    await writeApp(dir);

    const checked = await typecheck(dir);
    expect(checked.output).not.toMatch(/error TS/u);
    expect(checked.code).toBe(0);

    // the emitted modules carry no cast and no `any` either
    for (const file of ['index.ts', 'index__types_.ts']) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- two files, read in order
      const source = await readFile(join(dir, '.flamme/records', file), 'utf8');
      expect(source).not.toMatch(/\bas any\b|\bas unknown\b|@ts-expect-error|@ts-ignore/u);
      expect(source).toMatch(/export function usePageQuery\(options\?: UseRouteQueryOptions\)/u);
    }
  }, 120_000);

  it('fails on a field the record’s own document does not select', async () => {
    const dir = await mkdtemp(join(REPO, 'packages/vite/test/.records-types-'));
    created.push(dir);
    await writeApp(dir);

    // `home` belongs to the page's document, `types` to the group's: reading the other record's
    // field from either call site is an error, which is what "no type argument" must not lose
    await writeFile(
      join(dir, 'src/pages/index.vue'),
      page('$flamme/records/index', 'const { data } = usePageQuery()\ndata.value?.types'),
      'utf8',
    );
    const wrongField = await typecheck(dir);
    expect(wrongField.code).not.toBe(0);
    expect(wrongField.output).toMatch(/error TS2339/u);
    expect(wrongField.output).toContain("Property 'types' does not exist");

    // the same file with its own field compiles
    await writeFile(
      join(dir, 'src/pages/index.vue'),
      page('$flamme/records/index', 'const { data } = usePageQuery()\ndata.value?.home'),
      'utf8',
    );
    const ownField = await typecheck(dir);
    expect(ownField.output).not.toMatch(/error TS/u);
  }, 120_000);
});
