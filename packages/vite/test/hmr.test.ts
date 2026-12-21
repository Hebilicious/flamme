import { join } from 'node:path';

import { loadConfig } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { runConfig, runConfigResolved, runConfigureServer, runHotUpdate } from '../src/actions.js';
import { runCodegen, type GenerateCache } from '../src/codegen.js';
import { createHmrRunner, type ChangedArtifact, type HmrRunner } from '../src/hmr.js';
import { ARTIFACT_UPDATE_EVENT, CODEGEN_PLUGIN_NAME } from '../src/index.js';
import { createPluginState } from '../src/state.js';
import type { DevServerLike, PluginContextLike } from '../src/context.js';

import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  type TempProject,
} from './helpers/fixtures.js';

/** A runner plus the records it wrote. */
interface RunnerFixture {
  readonly runner: HmrRunner;
  readonly regenerated: string[][];
  readonly deleted: string[][];
  readonly invalidated: ChangedArtifact[][];
  readonly sent: unknown[];
}

/** Builds a runner over one fake project. */
function runnerFixture(
  options: {
    readonly regenerate?: (files: readonly string[]) => Promise<readonly ChangedArtifact[]>;
    readonly isOwnWrite?: (file: string) => boolean;
  } = {},
): RunnerFixture {
  const regenerated: string[][] = [];
  const deleted: string[][] = [];
  const invalidated: ChangedArtifact[][] = [];
  const sent: unknown[] = [];
  const artifact: ChangedArtifact = {
    path: '/app/.flamme/artifacts/Info.ts',
    name: 'Info',
    hash: 'abc',
  };
  const runner = createHmrRunner({
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    include: ['src/**/*.{vue,ts,gql,graphql}'],
    debounceMs: 50,
    regenerate: async (files) => {
      regenerated.push([...files]);
      return options.regenerate === undefined ? [artifact] : options.regenerate(files);
    },
    readFile: async (file) =>
      file === '/app/src/App.vue' ? "import { graphql } from '$flamme'\n" : undefined,
    isKnownDocumentFile: (file) => file === '/app/src/Known.gql',
    isOwnWrite: options.isOwnWrite ?? ((file) => file === '/app/.flamme/artifacts/Info.ts'),
    onDelete: (files) => {
      deleted.push([...files]);
    },
    invalidate: (artifacts) => {
      invalidated.push([...artifacts]);
    },
    send: (payload) => {
      sent.push(payload);
    },
  });
  return { runner, regenerated, deleted, invalidated, sent };
}

describe('HMR ownership', () => {
  it('classifies generated, owned and foreign files', async () => {
    const { runner } = runnerFixture();

    expect(await runner.ownership('/app/.flamme/artifacts/Info.ts')).toBe('generated');
    expect(await runner.ownership('/app/.flamme/manifest.json')).toBe('generated');
    expect(await runner.ownership('/app/src/Info.gql')).toBe('owned');
    expect(await runner.ownership('/app/src/App.vue')).toBe('owned');
    expect(await runner.ownership('/app/src/Known.gql')).toBe('owned');
    expect(await runner.ownership('/app/src/other.ts')).toBe('other');
  });
});

describe('HMR batching', () => {
  it('debounces a burst into one regeneration', async () => {
    const fixture = runnerFixture();

    fixture.runner.enqueue({ file: '/app/src/Info.gql', type: 'update' });
    fixture.runner.enqueue({ file: '/app/src/App.vue', type: 'update' });

    expect(fixture.runner.pending).toBe(2);
    expect(fixture.regenerated).toEqual([]);

    await fixture.runner.flush();

    expect(fixture.regenerated).toEqual([['/app/src/Info.gql', '/app/src/App.vue']]);
    expect(fixture.runner.pending).toBe(0);
  });

  it('drops events for files the plugin wrote itself', async () => {
    const fixture = runnerFixture();

    fixture.runner.enqueue({ file: '/app/.flamme/artifacts/Info.ts', type: 'update' });
    await fixture.runner.flush();

    expect(fixture.regenerated).toEqual([]);
    expect(fixture.sent).toEqual([]);
  });

  it('runs onDelete before regenerating and pushes both ws payloads', async () => {
    const fixture = runnerFixture();

    fixture.runner.enqueue({ file: '/app/src/Old.gql', type: 'delete' });
    fixture.runner.enqueue({ file: '/app/src/App.vue', type: 'update' });
    await fixture.runner.flush();

    expect(fixture.deleted).toEqual([['/app/src/Old.gql']]);
    expect(fixture.regenerated).toEqual([['/app/src/Old.gql', '/app/src/App.vue']]);
    expect(fixture.invalidated).toHaveLength(1);
    expect(fixture.sent).toHaveLength(2);
    expect(fixture.sent[0]).toMatchObject({
      type: 'update',
      updates: [{ type: 'js-update', path: '/app/.flamme/artifacts/Info.ts' }],
    });
    expect(fixture.sent[1]).toMatchObject({
      type: 'custom',
      event: ARTIFACT_UPDATE_EVENT,
      data: { artifacts: [{ name: 'Info', hash: 'abc', path: '/app/.flamme/artifacts/Info.ts' }] },
    });
  });

  it('sends nothing when no artifact changed', async () => {
    const fixture = runnerFixture({ regenerate: async () => [] });

    fixture.runner.enqueue({ file: '/app/src/App.vue', type: 'update' });
    await fixture.runner.flush();

    expect(fixture.sent).toEqual([]);
    expect(fixture.invalidated).toEqual([]);
  });

  it('serialises two batches behind the pipeline lock', async () => {
    const order: string[] = [];
    let release: (() => void) | undefined;
    let started: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fixture = runnerFixture({
      regenerate: async (files) => {
        order.push(`start:${files.join(',')}`);
        if (files.includes('/app/src/slow.vue')) {
          started?.();
          await gate;
        }
        order.push(`end:${files.join(',')}`);
        return [];
      },
    });

    fixture.runner.enqueue({ file: '/app/src/slow.vue', type: 'update' });
    const first = fixture.runner.flush();
    await firstStarted;
    fixture.runner.enqueue({ file: '/app/src/App.vue', type: 'update' });
    const second = fixture.runner.flush();

    release?.();
    await Promise.all([first, second]);

    expect(order).toEqual([
      'start:/app/src/slow.vue',
      'end:/app/src/slow.vue',
      'start:/app/src/App.vue',
      'end:/app/src/App.vue',
    ]);
  });
});

/** A dev-server stand-in for the plugin-level hotUpdate tests. */
function fakeServer(): {
  readonly server: DevServerLike;
  readonly sent: unknown[];
  readonly invalidated: unknown[];
} {
  const sent: unknown[] = [];
  const invalidated: unknown[] = [];
  const modules = new Map<string, ReadonlySet<unknown>>();
  return {
    sent,
    invalidated,
    server: {
      watcher: { on: () => undefined },
      moduleGraph: {
        invalidateModule: (module) => {
          invalidated.push(module);
        },
        getModulesByFile: (file) => modules.get(file),
      },
      ws: {
        send: (payload) => {
          sent.push(payload);
        },
      },
    },
  };
}

/** Runs the plugin hooks up to a wired dev server. */
async function prepareServer(project: TempProject) {
  const state = createPluginState({
    virtual: false,
    config: { schema: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] },
  });
  const warnings: string[] = [];
  const context: PluginContextLike = {
    warn: (message) => warnings.push(message),
    error: (message): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  };
  await runConfig(state, { root: project.dir });
  await runConfigResolved(state, {
    root: project.dir,
    command: 'serve',
    isProduction: false,
    plugins: [{ name: CODEGEN_PLUGIN_NAME }],
    logger: { warn: (message) => warnings.push(message), info: () => undefined },
  });
  const { server, sent, invalidated } = fakeServer();
  await runConfigureServer(state, server, context);
  return { state, server, sent, invalidated, warnings };
}

describe('the hotUpdate hook', () => {
  it('treats a colocated `+page.vue` as a route component, not a generated or foreign file', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/pages/[[id]]/+page.vue',
        content: '<template><h1>one</h1></template>\n',
      },
      {
        path: 'src/pages/[[id]]/+page.gql',
        content: 'query Info { favorites { id name } }\n',
      },
    ]);
    try {
      const { state } = await prepareServer(project);
      const component = join(project.dir, 'src/pages/[[id]]/+page.vue');
      expect(state.recordModules?.get(component)?.document).toBe('Info');

      await project.write('src/pages/[[id]]/+page.vue', '<template><h1>two</h1></template>\n');
      const result = await runHotUpdate(state, {
        type: 'update',
        file: component,
        timestamp: 2,
        read: async () => project.read('src/pages/[[id]]/+page.vue'),
      });
      expect(result).toBeUndefined();

      await state.runner?.flush();
      expect(state.recordModules?.get(component)?.specifier).toBe('$flamme/records/__id__');
    } finally {
      await project.cleanup();
    }
  });

  it('suppresses the cascade for generated paths and ignores foreign files', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
      { path: 'src/Foreign.ts', content: 'export const a = 1\n' },
    ]);
    try {
      const { state } = await prepareServer(project);

      expect(
        await runHotUpdate(state, {
          type: 'update',
          file: join(project.dir, '.flamme/artifacts/Info.ts'),
          timestamp: 1,
          read: async () => '',
        }),
      ).toEqual([]);
      expect(
        await runHotUpdate(state, {
          type: 'update',
          file: join(project.dir, 'src/Foreign.ts'),
          timestamp: 1,
          read: async () => 'export const a = 1\n',
        }),
      ).toBeUndefined();
    } finally {
      await project.cleanup();
    }
  });

  it('regenerates and invalidates on a document change, keeping other artifacts', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
      { path: 'src/Other.gql', content: 'query Other { species(id: 1) { name } }\n' },
    ]);
    try {
      const { state, sent, invalidated } = await prepareServer(project);

      await project.write('src/Info.gql', 'query Info { species(id: 1) { id name } }\n');
      const updated = await runHotUpdate(state, {
        type: 'update',
        file: join(project.dir, 'src/Info.gql'),
        timestamp: 2,
        read: async () => project.read('src/Info.gql'),
      });
      expect(updated).toEqual([]);

      await state.runner?.flush();

      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({
        event: ARTIFACT_UPDATE_EVENT,
        data: { artifacts: [{ name: 'Info' }] },
      });
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);
      expect(invalidated).toEqual([]);
    } finally {
      await project.cleanup();
    }
  });

  it('recompiles only the changed document on an edit, reusing the rest', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
      { path: 'src/Other.gql', content: 'query Other { species(id: 1) { name } }\n' },
    ]);
    try {
      const { state, sent } = await prepareServer(project);

      await project.write('src/Info.gql', 'query Info { species(id: 1) { id name } }\n');
      await runHotUpdate(state, {
        type: 'update',
        file: join(project.dir, 'src/Info.gql'),
        timestamp: 5,
        read: async () => project.read('src/Info.gql'),
      });
      await state.runner?.flush();

      expect(sent[1]).toMatchObject({
        event: ARTIFACT_UPDATE_EVENT,
        data: { artifacts: [{ name: 'Info' }] },
      });
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);

      const config = await loadConfig(project.dir);
      const cache: GenerateCache = {};
      const first = await runCodegen({ config, cache });
      expect(first.result.compiled.toSorted()).toEqual(['Info', 'Other']);

      await project.write('src/Info.gql', 'query Info { species(id: 1) { id name flavorText } }\n');
      const second = await runCodegen({ config, files: ['src/Info.gql'], cache });
      expect(second.result.compiled).toEqual(['Info']);
      expect(second.result.written).toContain('artifacts/Info.ts');
      expect(second.result.written).not.toContain('artifacts/Other.ts');
    } finally {
      await project.cleanup();
    }
  });

  it('recompiles the parents of an edited fragment', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/Child.vue',
        content:
          '<script setup lang="ts">\nimport { graphql } from \'$flamme\'\nconst fragment = graphql(`fragment Child on Species {\n\tid\n}\n`)\n</script>\n\n<template><div /></template>\n',
      },
      {
        path: 'src/Parent.gql',
        content: 'query Parent { species(id: 1) { ...Child } }\n',
      },
      { path: 'src/Other.gql', content: 'query Other { species(id: 1) { name } }\n' },
    ]);
    try {
      const { state, sent } = await prepareServer(project);

      await project.write(
        'src/Child.vue',
        (await project.read('src/Child.vue')).replace('\tid\n', '\tid\n\tname\n'),
      );
      await runHotUpdate(state, {
        type: 'update',
        file: join(project.dir, 'src/Child.vue'),
        timestamp: 6,
        read: async () => project.read('src/Child.vue'),
      });
      await state.runner?.flush();

      expect(sent[1]).toMatchObject({
        event: ARTIFACT_UPDATE_EVENT,
        data: { artifacts: [{ name: 'Child' }, { name: 'Parent' }] },
      });
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);
    } finally {
      await project.cleanup();
    }
  });

  it('re-emits a fragment whose key changes when a document starts spreading it under a condition', async () => {
    const plain = 'query C { species(id: 1) { id ...X } }\n';
    const conditional = 'query C($c: Boolean!) { species(id: 1) { id ...X @include(if: $c) } }\n';
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/X.gql', content: 'fragment X on Species { name }\n' },
      { path: 'src/Q.gql', content: 'query Q { species(id: 1) { id ...X } }\n' },
      { path: 'src/C.gql', content: plain },
    ]);
    try {
      const { state } = await prepareServer(project);
      const edit = async (text: string, timestamp: number) => {
        await project.write('src/C.gql', text);
        await runHotUpdate(state, {
          type: 'update',
          file: join(project.dir, 'src/C.gql'),
          timestamp,
          read: async () => project.read('src/C.gql'),
        });
        await state.runner?.flush();
        return project.read('.flamme/artifacts/X.ts');
      };

      expect(await edit(conditional, 7)).toContain('\t\treadonly X: FragmentRef | undefined;\n');
      expect(await edit(plain, 8)).toContain('\t\treadonly X: FragmentRef;\n');
    } finally {
      await project.cleanup();
    }
  });

  it('removes a deleted document and its artifact', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Gone.gql', content: 'query Gone { species(id: 1) { id } }\n' },
    ]);
    try {
      const { state } = await prepareServer(project);
      await expect(project.exists('.flamme/artifacts/Gone.ts')).resolves.toBe(true);

      await project.write('src/keep.txt', 'keep\n');
      const { rm } = await import('node:fs/promises');
      await rm(join(project.dir, 'src/Gone.gql'));

      const result = await runHotUpdate(state, {
        type: 'delete',
        file: join(project.dir, 'src/Gone.gql'),
        timestamp: 3,
        read: async () => '',
      });
      expect(result).toEqual([]);
      await state.runner?.flush();

      await expect(project.exists('.flamme/artifacts/Gone.ts')).resolves.toBe(false);
    } finally {
      await project.cleanup();
    }
  });

  it('reports a failing regeneration after a delete instead of rejecting', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
      {
        path: 'src/main.ts',
        content: ["import Info from './Info.gql'", 'console.log(Info)', ''].join('\n'),
      },
    ]);
    try {
      const { state, sent, warnings } = await prepareServer(project);
      await expect(project.exists('.flamme/artifacts/Info.ts')).resolves.toBe(true);

      const { rm } = await import('node:fs/promises');
      await rm(join(project.dir, 'src/Info.gql'));

      const result = await runHotUpdate(state, {
        type: 'delete',
        file: join(project.dir, 'src/Info.gql'),
        timestamp: 4,
        read: async () => '',
      });
      expect(result).toEqual([]);

      await expect(state.runner?.flush()).resolves.toBeUndefined();

      expect(warnings.join('\n')).toContain('FLM1017');
      expect(warnings.join('\n')).toContain('src/Info.gql');
      expect(
        sent.some(
          (payload) =>
            typeof payload === 'object' &&
            payload !== null &&
            Reflect.get(payload, 'type') === 'error',
        ),
      ).toBe(true);
      await expect(project.exists('.flamme/artifacts/Info.ts')).resolves.toBe(false);
    } finally {
      await project.cleanup();
    }
  });
});
