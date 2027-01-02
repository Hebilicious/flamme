import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import SchemaBuilder from '@pothos/core';
import type { GraphQLSchema } from 'graphql';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { flamme } from '@flamme-graphql/vite';

import FlammePlugin, { type WriteFlammeSchemaResult } from '../src/index.js';
import { flammePothosSchema } from '../src/vite.js';

let workDir = '';

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'flamme-pothos-vite-'));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function buildVersionedSchema(version: number): GraphQLSchema {
  const builder = new SchemaBuilder({ plugins: [FlammePlugin] });
  builder.queryType({
    fields: (t) => ({
      ping: t.string({ resolve: () => `v${String(version)}` }),
      ...(version > 1 ? { extra: t.int({ resolve: () => version }) } : {}),
    }),
  });
  return builder.toSchema();
}

const noop = (): void => undefined;

function createDeferred(): { readonly promise: Promise<void>; resolve(): void } {
  let resolveFn: () => void = noop;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return {
    promise,
    resolve(): void {
      resolveFn();
    },
  };
}

function createSyncWaiter() {
  const queue: WriteFlammeSchemaResult[] = [];
  let resolver: ((result: WriteFlammeSchemaResult) => void) | null = null;
  return {
    onSync(result: WriteFlammeSchemaResult): void {
      if (resolver !== null) {
        const next = resolver;
        resolver = null;
        next(result);
      } else {
        queue.push(result);
      }
    },
    nextSync(): Promise<WriteFlammeSchemaResult> {
      const queued = queue.shift();
      if (queued !== undefined) {
        return Promise.resolve(queued);
      }
      return new Promise<WriteFlammeSchemaResult>((resolve) => {
        resolver = resolve;
      });
    },
  };
}

describe('@flamme-graphql/pothos/vite', () => {
  it('syncs schema on Vite dev start, skips unchanged rewrites, and recovers pending edits after a failed load', async () => {
    const devDir = join(workDir, 'dev-app');
    await mkdir(join(devDir, 'server/graphql'), { recursive: true });
    await writeFile(join(devDir, 'server/graphql/schema.ts'), 'export const v = 1;\n', 'utf8');

    const waiter = createSyncWaiter();
    const errors: unknown[] = [];
    let loaderCalls = 0;
    let mode: 'v1' | 'fail' | 'v2' = 'v1';
    const failingStarted = createDeferred();
    const releaseFailingLoad = createDeferred();

    const server = await createServer({
      root: devDir,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true },
      plugins: [
        flammePothosSchema({
          schema: async () => {
            loaderCalls += 1;
            if (mode === 'fail') {
              failingStarted.resolve();
              await releaseFailingLoad.promise;
              throw new Error('syntax error in schema.ts');
            }
            return buildVersionedSchema(mode === 'v2' ? 2 : 1);
          },
          output: './schema.graphql',
          watch: ['./server/graphql'],
          onSync: (result) => waiter.onSync(result),
          onError: (error) => errors.push(error),
        }),
      ],
    });

    try {
      const initial = await waiter.nextSync();
      expect(initial.written).toBe(true);
      expect(initial.changed).toBe(true);
      expect(loaderCalls).toBe(1);
      expect(await readFile(join(devDir, 'schema.graphql'), 'utf8')).toContain('ping: String');

      server.watcher.emit('change', join(devDir, 'src/unrelated.ts'));
      expect(loaderCalls).toBe(1);

      const unchangedPromise = waiter.nextSync();
      server.watcher.emit('change', join(devDir, 'server/graphql/schema.ts'));
      const unchanged = await unchangedPromise;
      expect(loaderCalls).toBe(2);
      expect(unchanged.written).toBe(false);
      expect(unchanged.changed).toBe(false);

      mode = 'fail';
      server.watcher.emit('change', join(devDir, 'server/graphql/schema.ts'));
      await failingStarted.promise;

      mode = 'v2';
      const recoveredPromise = waiter.nextSync();
      server.watcher.emit('change', join(devDir, 'server/graphql/schema.ts'));
      releaseFailingLoad.resolve();

      const recovered = await recoveredPromise;
      expect(errors).toHaveLength(1);
      expect(recovered.written).toBe(true);
      expect(recovered.changed).toBe(true);
      expect(await readFile(join(devDir, 'schema.graphql'), 'utf8')).toContain('extra: Int');
    } finally {
      await server.close();
    }
  });

  it('prevents an in-flight loader from entering the writer after server close', async () => {
    const closeDir = join(workDir, 'close-app');
    await mkdir(join(closeDir, 'server/graphql'), { recursive: true });
    await writeFile(join(closeDir, 'server/graphql/schema.ts'), 'export const v = 1;\n', 'utf8');

    const waiter = createSyncWaiter();
    let callCount = 0;
    let onSyncCount = 0;
    let writerEnteredAfterClose = false;
    const secondStarted = createDeferred();
    const releaseSecond = createDeferred();
    const secondReturned = createDeferred();

    const server = await createServer({
      root: closeDir,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true },
      plugins: [
        flammePothosSchema({
          schema: async () => {
            callCount += 1;
            if (callCount === 1) {
              return buildVersionedSchema(1);
            }
            secondStarted.resolve();
            await releaseSecond.promise;
            const built = buildVersionedSchema(2);
            const originalGetTypeMap = built.getTypeMap.bind(built);
            built.getTypeMap = () => {
              writerEnteredAfterClose = true;
              return originalGetTypeMap();
            };
            secondReturned.resolve();
            return built;
          },
          output: './schema.graphql',
          watch: ['./server/graphql'],
          onSync: (result) => {
            onSyncCount += 1;
            waiter.onSync(result);
          },
        }),
      ],
    });

    await waiter.nextSync();
    expect(onSyncCount).toBe(1);
    server.watcher.emit('change', join(closeDir, 'server/graphql/schema.ts'));
    await secondStarted.promise;

    await server.close();
    releaseSecond.resolve();
    await secondReturned.promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(callCount).toBe(2);
    expect(writerEnteredAfterClose).toBe(false);
    expect(onSyncCount).toBe(1);
    const sdlOnDisk = await readFile(join(closeDir, 'schema.graphql'), 'utf8');
    expect(sdlOnDisk).toContain('ping: String');
    expect(sdlOnDisk).not.toContain('extra: Int');
  });

  it('writes schema.graphql in Vite config hook before @flamme-graphql/vite compiles during vite build', async () => {
    const buildDir = join(workDir, 'build-app');
    await mkdir(join(buildDir, 'src'), { recursive: true });
    await writeFile(join(buildDir, 'schema.graphql'), 'type Query { ping: String }\n', 'utf8');
    await writeFile(join(buildDir, 'src/Ping.gql'), 'query Ping { ping extra }\n', 'utf8');
    await writeFile(
      join(buildDir, 'src/entry.ts'),
      "import Ping from './Ping.gql';\nexport const name = Ping.name;\n",
      'utf8',
    );

    const schema = buildVersionedSchema(2);
    await build({
      root: buildDir,
      configFile: false,
      logLevel: 'silent',
      plugins: [
        flammePothosSchema({
          schema,
          output: './schema.graphql',
        }),
        flamme({
          config: {
            schemaPath: './schema.graphql',
            include: ['src/**/*.gql'],
          },
        }),
      ],
      build: {
        write: false,
        lib: {
          entry: join(buildDir, 'src/entry.ts'),
          formats: ['es'],
        },
      },
    });

    const sdl = await readFile(join(buildDir, 'schema.graphql'), 'utf8');
    expect(sdl).toContain('extra: Int');
  });
});
