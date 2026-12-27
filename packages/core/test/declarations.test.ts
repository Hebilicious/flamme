import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { emitDeclarations, emitProjectDeclaration } from '../src/declarations.js';
import { createFixtureProject } from './fixtures.js';

describe('declaration sidecars', () => {
  it('updates only changed documents and emits no project file for a single client', async () => {
    const project = await createFixtureProject({
      'src/Ping.gql': 'query Ping { ping }',
      'src/other.ts': 'export {}',
    });
    try {
      const config = resolveConfig(
        { schema: 'type Query { ping: String! pong: Int! }', include: ['src/**'] },
        project.root,
      );
      const sidecar = join(project.root, 'src/Ping.d.gql.ts');
      expect(emitProjectDeclaration(config)).toContain('export type ClientName = never;');
      expect((await emitDeclarations(config)).written).toEqual([sidecar]);
      expect(await readFile(sidecar, 'utf8')).toContain('readonly ping: string;');
      expect((await emitDeclarations(config)).written).toEqual([]);
      await writeFile(join(project.root, 'src/Ping.gql'), 'query Ping { pong }');
      expect((await emitDeclarations(config)).written).toEqual([sidecar]);
      expect(await readFile(sidecar, 'utf8')).toContain('readonly pong: number;');
    } finally {
      await project.dispose();
    }
  });

  it('emits both schema and operation sidecars and the client name union once', async () => {
    const project = await createFixtureProject({
      'a.graphql': 'type Query { foo: String! }',
      'b.graphql': 'type Query { bar: Int! }',
      'src/a/Foo.graphql': 'query Foo { foo }',
      'src/b/Bar.gql': 'query Bar { bar }',
    });
    try {
      const config = resolveConfig(
        {
          clients: {
            a: { schemaPath: './a.graphql', include: ['src/a/**'] },
            b: { schemaPath: './b.graphql', include: ['src/b/**'] },
          },
        },
        project.root,
      );
      const files = [
        'a.d.graphql.ts',
        'b.d.graphql.ts',
        'src/a/Foo.d.graphql.ts',
        'src/b/Bar.d.gql.ts',
        '.flamme/project.d.ts',
      ];
      expect((await emitDeclarations(config)).written).toEqual(
        files.map((file) => join(project.root, file)),
      );
      expect(await readFile(join(config.runtimeDir, 'project.d.ts'), 'utf8')).toContain(
        'export type ClientName = "a" | "b";',
      );
      expect((await emitDeclarations(config)).written).toEqual([]);
    } finally {
      await project.dispose();
    }
  });

  it('skips schema and document sidecars outside projectDir and inlines schema types', async () => {
    const project = await createFixtureProject({
      'app-api/schema.graphql': 'enum Status { OK FAIL }\ntype Query { status: Status! }\n',
      'app-api/External.gql': 'query External { status }\n',
      'app/src/Ping.gql': 'query Ping { status }\n',
    });
    try {
      const appDir = join(project.root, 'app');
      const config = resolveConfig(
        {
          schemaPath: '../app-api/schema.graphql',
          include: ['src/**/*.gql', '../app-api/**/*.gql'],
        },
        appDir,
      );
      const result = await emitDeclarations(config);
      const operationSidecar = join(appDir, 'src/Ping.d.gql.ts');

      expect(result.written).toEqual([operationSidecar]);
      expect(existsSync(join(project.root, 'app-api/schema.d.graphql.ts'))).toBe(false);
      expect(existsSync(join(project.root, 'app-api/External.d.gql.ts'))).toBe(false);
      const operationDts = await readFile(operationSidecar, 'utf8');
      expect(operationDts).toContain('type Status$options = "OK" | "FAIL";');
      expect(operationDts).toContain('readonly status: Status$options;');
      expect(operationDts).not.toContain('app-api/schema.graphql');
    } finally {
      await project.dispose();
    }
  });
});
