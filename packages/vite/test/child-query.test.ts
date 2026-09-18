/**
 * A component-owned query is first class: a standalone `.gql` document in a route directory
 * compiles into its own artifact, is exported from the `$flamme` barrel with generated types, and
 * takes no part in the route's request.
 *
 * The document has no `+page` prefix, so it is not a page document: it is a query some component
 * owns, read with `useQuery(Artifact, variables)`. This suite compiles a real project through the
 * plugin's codegen and pins the compiler half; the runtime half (its own request, its own cache
 * read, the route's document untouched) is `@flamme/router`'s `child-query.test.ts`.
 */
import { rm } from 'node:fs/promises';

import { extractProject, resolveConfig } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { PluginContextLike } from '../src/context.js';
import { createPluginState, runBuildStart, runConfig, runConfigResolved } from '../src/index.js';
import { generateRoutes } from '../src/routes.js';

import { FIXTURE_CONFIG, FIXTURE_SCHEMA, createTempProject } from './helpers/fixtures.js';

/** Temp directories this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A plugin-context stand-in. */
function context(): PluginContextLike {
  return {
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  };
}

/**
 * The pages of the fixture: a page, its document, and a **component-owned** query beside it.
 *
 * `Chrome.gql` is a standalone query in the route's directory with no `+page` prefix. Nothing
 * declares it as a loader, so it is the component's own request.
 */
const FILES = [
  { path: 'schema.graphql', content: FIXTURE_SCHEMA },
  { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
  { path: 'src/pages/index.vue', content: '<template><h1>Home</h1></template>\n' },
  { path: 'src/pages/index/+page.gql', content: 'query Home { favorites { id name } }\n' },
  { path: 'src/pages/index/Chrome.gql', content: 'query Chrome { favorites { id } }\n' },
];

/** Runs the plugin's config hooks for a temp project and returns its state. */
async function stateFor(dir: string): Promise<ReturnType<typeof createPluginState>> {
  const state = createPluginState({
    config: { schema: './schema.graphql', include: ['src/**/*'] },
  });
  await runConfig(state, { root: dir });
  await runConfigResolved(state, {
    root: dir,
    command: 'build',
    isProduction: false,
    plugins: [],
    logger: { info: () => undefined, warn: () => undefined },
  });
  return state;
}

describe('a standalone document in a route directory', () => {
  it('compiles into its own artifact and is exported from the $flamme barrel', async () => {
    const project = await createTempProject(FILES);
    created.push(project.dir);
    const state = await stateFor(project.dir);
    await runBuildStart(state, context());

    // its own artifact module, exactly like any other document
    const artifact = await project.read('.flamme/artifacts/Chrome.ts');
    expect(artifact).toContain('query Chrome');

    // the barrel exports the value and the generated types under the document's name
    const barrel = await project.read('.flamme/index.ts');
    expect(barrel).toContain("export { default as Chrome } from './artifacts/Chrome'");
    expect(barrel).toContain(
      "export type { Chrome$result, Chrome$input, Chrome$unmasked, Chrome$artifact } from './artifacts/Chrome'",
    );
    expect(barrel).toContain("export { default as Home } from './artifacts/Home'");
  });

  it('is a loader of no route record, so the route’s request never carries it', async () => {
    const project = await createTempProject(FILES);
    created.push(project.dir);
    const config = resolveConfig(
      { schema: './schema.graphql', include: ['src/**/*'] },
      project.dir,
    );
    const extraction = await extractProject(config);
    const run = await generateRoutes({
      config,
      documents: extraction.documents,
      artifacts: extraction.documents.map((document) => document.name),
    });

    const loaders = run.plan.routes.flatMap((route) => route.loaders);
    expect(loaders.map((loader) => loader.document)).toEqual(['Home']);
    expect(loaders.some((loader) => loader.document === 'Chrome')).toBe(false);
    // and the generated module says the same: the route imports its own document and nothing else
    const generated = run.files.get('routes.ts') ?? '';
    expect(generated).toContain("import DocHome from '$flamme/artifacts/Home'");
    expect(generated).not.toContain('$flamme/artifacts/Chrome');
  });
});
