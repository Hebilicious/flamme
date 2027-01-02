import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import SchemaBuilder from '@pothos/core';
import { createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import FlammePlugin from '../src/index.js';
import { flammePothosSchema } from '../src/vite.js';

let workDir = '';

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'flamme-pothos-vite-'));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function buildVersionedSchema(version: number) {
  const builder = new SchemaBuilder({ plugins: [FlammePlugin] });
  builder.queryType({
    fields: (t) => ({
      ping: t.string({ resolve: () => `v${String(version)}` }),
      ...(version > 1 ? { extra: t.int({ resolve: () => version }) } : {}),
    }),
  });
  return builder.toSchema();
}

describe('@flamme-graphql/pothos/vite', () => {
  it('syncs schema on Vite dev server start and re-syncs only when watched files change the SDL', async () => {
    await mkdir(join(workDir, 'server/graphql'), { recursive: true });
    await writeFile(join(workDir, 'server/graphql/schema.ts'), 'export const v = 1;\n', 'utf8');

    let version = 1;
    const events: { readonly written: boolean; readonly changed: boolean }[] = [];
    const server = await createServer({
      root: workDir,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true },
      plugins: [
        flammePothosSchema({
          schema: () => buildVersionedSchema(version),
          output: './schema.graphql',
          watch: ['./server/graphql'],
          onSync: (result) => {
            events.push({ written: result.written, changed: result.changed });
          },
        }),
      ],
    });

    try {
      expect(events).toEqual([{ written: true, changed: true }]);
      expect(await readFile(join(workDir, 'schema.graphql'), 'utf8')).toContain('ping: String');

      server.watcher.emit('change', join(workDir, 'src/unrelated.ts'));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      expect(events).toHaveLength(1);

      server.watcher.emit('change', join(workDir, 'server/graphql/schema.ts'));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
      expect(events).toHaveLength(2);
      expect(events[1]).toEqual({ written: false, changed: false });

      version = 2;
      server.watcher.emit('change', join(workDir, 'server/graphql/schema.ts'));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
      expect(events).toHaveLength(3);
      expect(events[2]).toEqual({ written: true, changed: true });
      expect(await readFile(join(workDir, 'schema.graphql'), 'utf8')).toContain('extra: Int');
    } finally {
      await server.close();
    }
  });
});
