/**
 * Compiler-to-runtime snapshot scope proof (FLM-13): `.flamme/runtime/index.ts` emits `schemaHash`
 * and `snapshotScope` matching `computeSnapshotScope`, and changing the schema while keeping keys
 * identical changes the derived scope and rejects old snapshots with FLM4022.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  SnapshotScopeMismatchError,
  computeSnapshotScope,
  createClient,
} from '@flamme/runtime';
import { compileFixture } from './harness.js';

const open: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

const SCHEMA_V1 = `type Query { species(id: ID!): Species }
type Species { id: ID! name: String! }
`;

const SCHEMA_V2 = `type Query { species(id: ID!): Species }
type Species { id: ID! name: String! weight: Int! }
`;

const QUERY = `query Info($id: ID!) { species(id: $id) { id name } }`;

function extractConst(source: string, name: string): string {
  const match = new RegExp(`export const ${name} = "([^"]+)"`, 'u').exec(source);
  if (match?.[1] === undefined) {
    throw new Error(`expected export const ${name} in runtime/index.ts:\n${source}`);
  }
  return match[1];
}

describe('compiler-emitted schemaHash and snapshotScope (FLM-13)', () => {
  it('changes scope when schema changes with identical keys and rejects old snapshots with FLM4022', async () => {
    const first = await compileFixture(
      { 'schema.graphql': SCHEMA_V1, 'src/Info.gql': QUERY },
      { include: ['src/**/*.gql'] },
    );
    open.push(first);

    const second = await compileFixture(
      { 'schema.graphql': SCHEMA_V2, 'src/Info.gql': QUERY },
      { include: ['src/**/*.gql'] },
    );
    open.push(second);

    const runtimeV1 = first.file('runtime/index.ts');
    const runtimeV2 = second.file('runtime/index.ts');

    const schemaHashV1 = extractConst(runtimeV1, 'schemaHash');
    const schemaHashV2 = extractConst(runtimeV2, 'schemaHash');
    const scopeV1 = extractConst(runtimeV1, 'snapshotScope');
    const scopeV2 = extractConst(runtimeV2, 'snapshotScope');

    expect(schemaHashV1).not.toBe(schemaHashV2);
    expect(scopeV1).not.toBe(scopeV2);
    expect(scopeV1).toBe(
      computeSnapshotScope({
        schemaHash: schemaHashV1,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
      }),
    );
    expect(scopeV2).toBe(
      computeSnapshotScope({
        schemaHash: schemaHashV2,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
      }),
    );

    const clientV1 = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: schemaHashV1,
    });
    const clientV2 = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: schemaHashV2,
    });
    expect(clientV1.cache.scope).toBe(scopeV1);
    expect(clientV2.cache.scope).toBe(scopeV2);

    const snapshot = clientV1.serialize();
    expect(() => clientV2.hydrate(snapshot)).toThrow(SnapshotScopeMismatchError);
  });
});
