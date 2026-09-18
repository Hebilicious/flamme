/**
 * The generated per-record `usePageQuery()` bindings (REQ-3, the "no type argument" half).
 *
 * A route component writes `usePageQuery()` and must read **its own record's** document. The
 * compiler emits one typed module per record (`<runtimeDir>/records/<name>.ts`), the plugin rewrites
 * the component's import to that module, and this suite proves the three halves of that claim:
 *
 * 1. the plugin writes the record modules and the barrel beside `routes.ts`;
 * 2. the transform rewrites a route component's import to its own record's module, and leaves a file
 *    that is not a route component alone;
 * The runtime half (the emitted module, imported verbatim, still resolves the **record's** loader)
 * lives in `@flamme/router`'s `records-runtime.test.ts`, where a mounted app can be driven; the type
 * half is `records-types.test.ts`, which runs `vue-tsc` over a generated multi-record app.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { extractProject, resolveConfig } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { PluginContextLike } from '../src/context.js';
import {
  createPluginState,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runTransform,
} from '../src/index.js';
import { generateRoutes, writeRoutes } from '../src/routes.js';

import { FIXTURE_CONFIG, FIXTURE_SCHEMA, createTempProject } from './helpers/fixtures.js';

/** Temp directories this suite created, removed after each test. */
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A plugin-context stand-in. */
function context(): PluginContextLike & { readonly watched: string[] } {
  const watched: string[] = [];
  return {
    watched,
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: (id: string) => {
      watched.push(id);
    },
    getModuleIds: () => [][Symbol.iterator](),
  };
}

/**
 * The pages of the plugin fixture: a root layout, a page, and a page inside a route group whose
 * layout wraps it. Each record's own document is what its `usePageQuery()` reads.
 */
const FILES = [
  { path: 'schema.graphql', content: FIXTURE_SCHEMA },
  { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
  {
    path: 'src/pages/+layout.vue',
    content: page('<RouterView />'),
  },
  { path: 'src/pages/+layout.gql', content: 'query Favorites { favorites { id } }\n' },
  { path: 'src/pages/index.vue', content: page('<h1>Home</h1>') },
  { path: 'src/pages/index/+page.gql', content: 'query Home { favorites { id name } }\n' },
  {
    path: 'src/pages/(types)/+layout.vue',
    content: '<template><slot /></template>\n',
  },
  {
    path: 'src/pages/(types)/+layout.gql',
    content: 'query Chrome { favorites { id } }\n',
  },
  { path: 'src/pages/(types)/panel.vue', content: page('<p>types</p>') },
  { path: 'src/pages/(types)/panel/+page.gql', content: 'query Types { favorites { flavorText } }\n' },
];

/** One page component that reads its record's query with the untyped import the plugin rewrites. */
function page(template: string): string {
  return [
    `<template>${template}</template>`,
    '',
    '<script setup lang="ts">',
    "import { usePageQuery } from '@flamme/router/auto'",
    'const { data } = usePageQuery()',
    'void data',
    '</script>',
    '',
  ].join('\n');
}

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

describe('the generated record modules', () => {
  it('are written beside the route table, with the barrel', async () => {
    const project = await createTempProject(FILES);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());

      // a page and a route group each get their own module
      await expect(project.exists('.flamme/records/index.ts')).resolves.toBe(true);
      await expect(project.exists('.flamme/records/_types__panel.ts')).resolves.toBe(true);
      await expect(project.exists('.flamme/records.ts')).resolves.toBe(true);
      // the layout's `+layout.gql` gets no module: `usePageQuery()` never returns a layout record's
      // data (it runs in the guard, and the composable skips layout records by contract)
      await expect(project.exists('.flamme/records/_layout.ts')).resolves.toBe(false);

      const home = await project.read('.flamme/records/index.ts');
      expect(home).toContain("import type DocHome from '../artifacts/Home'");
      expect(home).toContain('export type PageQueryData = PageData<typeof DocHome>');
      // no cast, and no type parameter a call site could fill with another record's document
      expect(home).not.toContain('as unknown');
      expect(home).not.toContain('as any');
      expect(
        home.split('\n').find((line) => line.startsWith('export function usePageQuery(')),
      ).toBe(
        'export function usePageQuery(options?: UseRouteQueryOptions): RouteQueryHandle<PageQueryData> {',
      );
    } finally {
      await project.cleanup();
    }
  });

  it('rewrites a route component’s import to its own record, and only a route component’s', async () => {
    const project = await createTempProject([
      ...FILES,
      { path: 'src/components/Panel.vue', content: page('<p />') },
    ]);
    try {
      const state = await stateFor(project.dir);
      const ctx = context();
      await runBuildStart(state, ctx);

      const home = await runTransform(
        state,
        ctx,
        await project.read('src/pages/index.vue'),
        join(project.dir, 'src/pages/index.vue'),
      );
      expect(home?.code).toContain("import { usePageQuery } from '$flamme/records/index'");
      // the record's document stays on the page's watch list, now reached through the record module
      expect(ctx.watched).toContain(join(project.dir, '.flamme/artifacts/Home.ts'));

      const group = await runTransform(
        state,
        ctx,
        await project.read('src/pages/(types)/panel.vue'),
        join(project.dir, 'src/pages/(types)/panel.vue'),
      );
      expect(group?.code).toContain(
        "import { usePageQuery } from '$flamme/records/_types__panel'",
      );

      // a component that is not a route component keeps the untyped import and is left alone
      const panel = await runTransform(
        state,
        ctx,
        await project.read('src/components/Panel.vue'),
        join(project.dir, 'src/components/Panel.vue'),
      );
      expect(panel).toBeNull();

      // neither does a layout component: its record's document is not what `usePageQuery()` returns
      const layout = await runTransform(
        state,
        ctx,
        await project.read('src/pages/+layout.vue'),
        join(project.dir, 'src/pages/+layout.vue'),
      );
      expect(layout).toBeNull();
    } finally {
      await project.cleanup();
    }
  });

  it('rewrites a colocated +page.vue to its own record module, like any page component', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/pages/[[id]]/+page.vue', content: page('<h1>one</h1>') },
      { path: 'src/pages/[[id]]/+page.gql', content: 'query Info { favorites { id name } }\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      const ctx = context();
      await runBuildStart(state, ctx);

      await expect(project.exists('.flamme/records/__id__.ts')).resolves.toBe(true);
      const component = join(project.dir, 'src/pages/[[id]]/+page.vue');
      const rewritten = await runTransform(
        state,
        ctx,
        await project.read('src/pages/[[id]]/+page.vue'),
        component,
      );
      expect(rewritten?.code).toContain("import { usePageQuery } from '$flamme/records/__id__'");
      // the record's document is on the component's watch list, reached through the record module
      expect(ctx.watched).toContain(join(project.dir, '.flamme/artifacts/Info.ts'));
    } finally {
      await project.cleanup();
    }
  });

  it('writes the emitter’s own files, banner included', async () => {
    const project = await createTempProject(FILES);
    try {
      const config = resolveConfig(
        { schema: './schema.graphql', include: ['src/**/*'] },
        project.dir,
      );
      const extraction = await extractProject(config, {});
      const run = await generateRoutes({
        config,
        documents: extraction.documents,
        artifacts: extraction.documents.map((entry) => entry.name),
      });
      expect([...run.records.keys()].map((file) => file.replace(project.dir, ''))).toEqual([
        '/src/pages/(types)/panel.vue',
        '/src/pages/index.vue',
      ]);
      expect([...run.files.keys()]).toContain('records.ts');
      await writeRoutes(run, config.runtimeDir);
      const barrel = await readFile(join(config.runtimeDir, 'records.ts'), 'utf8');
      expect(barrel.startsWith('/** This file is automatically generated by Flamme.')).toBe(true);
    } finally {
      await project.cleanup();
    }
  });
});
