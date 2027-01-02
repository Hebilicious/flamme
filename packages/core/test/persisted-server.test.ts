import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSchema, graphql } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generate } from '../src/generate.js';
import { hashDocument } from '../src/hash.js';
import {
  PERSISTED_MANIFEST_FORMAT,
  PERSISTED_MANIFEST_VERSION,
  PersistedManifestError,
  createPersistedOperations,
  loadPersistedManifest,
  loadPersistedManifests,
  parsePersistedManifest,
} from '../src/persisted.js';

let workDir = '';

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'flamme-persisted-server-'));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function manifestJson(
  operations: readonly {
    readonly name: string;
    readonly type: 'query' | 'mutation' | 'subscription';
    readonly body: string;
    readonly id?: string;
  }[],
): string {
  return JSON.stringify(
    {
      format: PERSISTED_MANIFEST_FORMAT,
      version: PERSISTED_MANIFEST_VERSION,
      idRule: 'sha256(raw)',
      compiler: '0.1.0',
      operations: operations.map((op) => ({
        id: op.id ?? hashDocument(op.body),
        name: op.name,
        type: op.type,
        body: op.body,
      })),
    },
    null,
    2,
  );
}

describe('@flamme-graphql/core/persisted', () => {
  it('loads and validates a real manifest emitted by flamme generate --persisted', async () => {
    const projectDir = join(workDir, 'compiled-project');
    const srcDir = join(projectDir, 'src');
    await import('node:fs/promises').then((fs) => fs.mkdir(srcDir, { recursive: true }));
    await writeFile(
      join(projectDir, 'schema.graphql'),
      'type Query { viewer: User }\ntype User { id: ID! name: String! }\n',
      'utf8',
    );
    await writeFile(join(srcDir, 'Viewer.gql'), 'query Viewer { viewer { id name } }\n', 'utf8');

    const generated = await generate(
      {
        projectDir,
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
      },
      { persisted: true },
    );
    expect(generated.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);

    const manifestPath = join(projectDir, '.flamme', 'persisted.json');
    const store = loadPersistedManifest(manifestPath);
    expect(store.size).toBe(1);
    const viewer = store.getByName('Viewer');
    expect(viewer).toBeDefined();
    expect(viewer?.type).toBe('query');
    expect(store.get(viewer!.id)).toBe(viewer?.body);

    const handler = createPersistedOperations(store);
    expect(handler.getPersistedOperation(viewer!.id)).toBe(viewer?.body);
    expect(handler.getPersistedOperation('0'.repeat(64))).toBeNull();
    expect(
      handler.extractPersistedOperationId({
        extensions: { persistedQuery: { version: 1, sha256Hash: viewer!.id } },
      }),
    ).toBe(viewer?.id);
    expect(handler.extractPersistedOperationId({})).toBeNull();
    expect(handler.verifyDocument(viewer!.body)).toEqual({
      id: viewer!.id,
      allowed: true,
      entry: viewer,
    });
    expect(handler.verifyDocument('query Evil { __typename }\n').allowed).toBe(false);
    expect(handler.toRecord()).toEqual({ [viewer!.id]: viewer!.body });

    expect(Object.isFrozen(store)).toBe(true);
    expect(Object.isFrozen(store.byId)).toBe(true);
    expect(Object.isFrozen(store.byName)).toBe(true);
    expect('set' in store.byId).toBe(false);
    expect('clear' in store.byId).toBe(false);
    expect('delete' in store.byId).toBe(false);
    expect(store.byId.get(viewer!.id)).toEqual(viewer);

    const schema = buildSchema(
      'type Query { viewer: User }\ntype User { id: ID! name: String! }\n',
    );
    const executePersisted = async (request: {
      readonly query?: string;
      readonly extensions?: Readonly<Record<string, unknown>>;
    }) => {
      const id = handler.extractPersistedOperationId(request);
      const source = id !== null ? handler.getPersistedOperation(id) : null;
      if (source === null) {
        return { errors: [{ message: 'PersistedQueryNotFound' }] };
      }
      return graphql({
        schema,
        source,
        rootValue: { viewer: { id: 'u1', name: 'Flamme' } },
      });
    };

    const okResult = await executePersisted({
      extensions: { persistedQuery: { version: 1, sha256Hash: viewer!.id } },
    });
    expect(okResult).toEqual({
      data: { viewer: { __typename: 'User', id: 'u1', name: 'Flamme' } },
    });

    const missResult = await executePersisted({
      extensions: { persistedQuery: { version: 1, sha256Hash: '0'.repeat(64) } },
    });
    expect(missResult).toEqual({ errors: [{ message: 'PersistedQueryNotFound' }] });
  });

  it('merges multiple deployed manifests for rolling deployments', async () => {
    const bodyA = 'query A { a }\n';
    const bodyB = 'query B { b }\n';
    const fileA = join(workDir, 'v1.persisted.json');
    const fileB = join(workDir, 'v2.persisted.json');
    await writeFile(fileA, manifestJson([{ name: 'A', type: 'query', body: bodyA }]), 'utf8');
    await writeFile(
      fileB,
      manifestJson([
        { name: 'A', type: 'query', body: bodyA },
        { name: 'B', type: 'query', body: bodyB },
      ]),
      'utf8',
    );

    const merged = loadPersistedManifests([fileA, fileB]);
    expect(merged.size).toBe(2);
    expect(merged.get(hashDocument(bodyA))).toBe(bodyA);
    expect(merged.get(hashDocument(bodyB))).toBe(bodyB);
    expect(loadPersistedManifests([]).size).toBe(0);
  });

  it('rejects tampered hashes, unsupported formats, and malformed files', () => {
    const body = 'query Ping { ping }\n';
    const badHash = manifestJson([{ name: 'Ping', type: 'query', body, id: 'deadbeef' }]);
    expect(() => parsePersistedManifest(badHash)).toThrow(PersistedManifestError);
    expect(parsePersistedManifest(badHash, { verifyHashes: false }).get('deadbeef')).toBe(body);

    expect(() => parsePersistedManifest({ format: 'unknown', version: 1, operations: [] })).toThrow(
      PersistedManifestError,
    );
    expect(() =>
      parsePersistedManifest({ format: PERSISTED_MANIFEST_FORMAT, version: 2, operations: [] }),
    ).toThrow(PersistedManifestError);
    expect(() => parsePersistedManifest('{not-json')).toThrow(PersistedManifestError);
    expect(() => loadPersistedManifest(join(workDir, 'does-not-exist.json'))).toThrow(
      PersistedManifestError,
    );
  });
});
