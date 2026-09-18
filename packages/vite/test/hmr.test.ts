import { join } from 'node:path';

import { loadConfig } from '@flamme/core';
import { describe, expect, it } from 'vitest';

import { runCodegen, type GenerateCache } from '../src/codegen.js';
import {
  ARTIFACT_UPDATE_EVENT,
  CODEGEN_PLUGIN_NAME,
  createHmrRunner,
  createPluginState,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runHotUpdate,
  type ChangedArtifact,
  type HmrRunner,
} from '../src/index.js';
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
    // Wait until the first batch is inside `regenerate` before queueing the next
    // one, so the second batch cannot be folded into the first.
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
  const state = createPluginState({ config: { schema: './schema.graphql' } });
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
    // The `+page.vue` spelling is the record's component beside its `+page.gql`. The dev server has
    // to resolve it through the same path a flat page takes: it is an owned source file, so
    // regeneration runs, `$flamme/records/<record>` stays the module its `usePageQuery()` import is
    // rewritten to, and Vite's own cascade updates the component module.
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
      // not a document file, so the component module keeps Vite's own cascade
      expect(result).toBeUndefined();

      await state.runner?.flush();
      // the record module is still what the rewrite resolves for the changed component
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
      // The HMR batch must not delete the artifact it did not mention.
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);
      // Nothing was invalidated because the fake graph has no matching module.
      expect(invalidated).toEqual([]);
    } finally {
      await project.cleanup();
    }
  });

  it('recompiles only the changed document on an edit, reusing the rest', async () => {
    // The dev loop's whole cost model: one edit re-parses one file, rebuilds one
    // document and re-serializes one artifact module. The native compiler keeps its
    // per-file and per-document state opaque in `GenerateCache.native`, so the
    // observables are the payload the batcher sends and the run's own report
    // (`compiled` / `written`); the incremental contract itself is covered from the
    // compiler's side by `packages/core/test/incremental.test.ts` and the Rust session
    // tests.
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

      // the payload names exactly the artifact whose bytes changed
      expect(sent[1]).toMatchObject({
        event: ARTIFACT_UPDATE_EVENT,
        data: { artifacts: [{ name: 'Info' }] },
      });
      // and the batch kept the artifact it did not mention
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);

      // the same edit through the driver the plugin runs: a full pass builds both
      // documents, and a change-set pass rebuilds and re-serializes only the edited one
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
    // A fragment edit rebuilds the fragment and every document that inlines it, and
    // nothing else. The native session state is opaque, so the observable is the
    // payload the batcher sends.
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

      // the fragment and every document that inlines it, and nothing else
      expect(sent[1]).toMatchObject({
        event: ARTIFACT_UPDATE_EVENT,
        data: { artifacts: [{ name: 'Child' }, { name: 'Parent' }] },
      });
      await expect(project.exists('.flamme/artifacts/Other.ts')).resolves.toBe(true);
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
    // The deleted document is still imported by `main.ts`, so codegen fails.
    // The batch must report that (logger + overlay), keep the debounce chain
    // alive, and prune the deleted document's artifact anyway (review C4).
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

      // The batch resolves; a rejection here is an unhandled rejection in the
      // debounced timer with no visible cause.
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
