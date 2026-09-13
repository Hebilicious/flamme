/**
 * The `<gql>` SFC custom block is not a document surface (`spec/spec.md` §4.3).
 *
 * This file is the removal's own regression test: the block is ignored entirely,
 * so a component that declares one produces no document and no diagnostic, and a
 * page whose only "document" is a block has no loader. Before the removal the
 * same fixture produced an artifact and a page loader, which is the RED this
 * test was written against.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { extractProject } from '../src/extract.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = 'type Query { post(id: ID!): Post } type Post { id: ID! }';

const openProjects: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(openProjects.splice(0).map((entry) => entry.dispose()));
});

/** Writes one small project and returns its extraction. */
async function extract(
  files: Readonly<Record<string, string>>,
): Promise<Awaited<ReturnType<typeof extractProject>>> {
  const project = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  openProjects.push(project);
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{vue,ts,tsx,graphql,gql}'] },
    project.root,
  );
  return extractProject(config);
}

describe('a <gql> block is not a surface any more', () => {
  it('is ignored, produces no document and no diagnostic', async () => {
    const result = await extract({
      'src/components/Panel.vue': `<script setup lang="ts">
const nothing = 1
</script>

<gql>
query Panel { post(id: "1") { id } }
</gql>
`,
    });
    expect(result.documents).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it('leaves a page with only a block and no document without a loader document', async () => {
    const result = await extract({
      'src/pages/index.vue': `<template><p /></template>

<gql>
query Home { post(id: "1") { id } }
</gql>
`,
    });
    expect(result.documents).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });
});
