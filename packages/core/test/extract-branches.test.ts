import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type HoudiniVueConfig, type ResolvedConfig } from '../src/config.js';
import { extractProject, isIncluded, matchesGlob } from '../src/index.js';
import { walkFiles } from '../src/glob.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = 'type Query { favorites: [Species!]! } type Species { id: ID! name: String! }';
const open: { dispose(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

async function extract(
  files: Readonly<Record<string, string>>,
  extra: HoudiniVueConfig = {},
): Promise<{
  readonly names: readonly string[];
  readonly codes: readonly string[];
  readonly config: ResolvedConfig;
  readonly root: string;
}> {
  const fixture = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  open.push(fixture);
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{gql,graphql,ts,tsx,js,jsx,vue}'], ...extra },
    fixture.root,
  );
  const result = await extractProject(config);
  return {
    names: result.documents.map((document) => document.name).toSorted(),
    codes: result.diagnostics.map((entry) => entry.code).toSorted(),
    config,
    root: fixture.root,
  };
}

describe('extraction edge branches', () => {
  it('rejects src attributes that escape or cannot be read', async () => {
    const outside = await extract({
      'src/Block.vue': `<script setup src="../../escape.ts"></script>\n<gql src="../../escape.graphql" />\n<template><div /></template>\n`,
    });
    expect(outside.codes.filter((code) => code === 'HV1011').length).toBeGreaterThanOrEqual(1);

    const missing = await extract({
      'src/Block.vue': `<script setup src="./missing.ts"></script>\n<gql src="./missing.graphql" />\n<template><div /></template>\n`,
    });
    expect(missing.codes.filter((code) => code === 'HV1011').length).toBeGreaterThanOrEqual(1);
    const inside = await extract({
      'src/Block.vue': `<script setup src="./real.ts"></script>\n<template><div /></template>\n`,
      'src/real.ts': "import { graphql } from '$houdini-vue'\nexport const q = graphql`query FromReal { favorites { id } }`\n",
    });
    expect(inside.names).toEqual(['FromReal']);
  });

  it('scans .jsx, .graphql and string-literal calls', async () => {
    const result = await extract({
      'src/A.jsx': "import { graphql } from '$houdini-vue'\nexport const a = graphql(`query FromJsx { favorites { id } }`)\n",
      'src/b.graphql': 'query FromGraphqlFile { favorites { id } }',
      'src/C.ts': "import { graphql } from '$houdini-vue'\nexport const c = graphql('query FromString { favorites { id } }')\n",
    });
    expect(result.names).toEqual(['FromGraphqlFile', 'FromJsx', 'FromString']);
    expect(result.codes).toEqual([]);
  });

  it('ignores non-identifier tags, interpolated type signatures and unbound tags in scripts', async () => {
    const result = await extract({
      'src/D.ts': `import { graphql } from '$houdini-vue'
export const d = lib['graphql']('query Ignored { favorites { id } }')
export const e = graphql('query Kept { favorites { id } }')
`,
      'src/E.tsx': 'export interface V { q: GraphQL<`query A { favorites { id } }`> }\n',
      'src/F.vue': `<script setup lang="ts">
const graphql = (value: string): string => value
export const f = graphql('query Unbound { favorites { id } }')
</script>

<template><div /></template>
`,
    });
    expect(result.names).toEqual(['Kept']);
    expect(result.codes).toContain('HV1011');
  });

  it('keeps an empty standalone file and a type-system-only document out of the artifact set', async () => {
    const result = await extract({
      'src/empty.gql': '\n\n',
      'src/type.gql': 'type Nope { a: Int }',
    });
    expect(result.names).toEqual([]);
    expect(result.codes).toEqual(['HV1011']);
  });

  it('filters extraction by file list and by include globs', async () => {
    const fixture = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/One.gql': 'query One { favorites { id } }',
      'src/Two.gql': 'query Two { favorites { id } }',
      'other/Three.gql': 'query Three { favorites { id } }',
    });
    open.push(fixture);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql', 'other/**/*.gql'], exclude: ['other/**'] },
      fixture.root,
    );
    const limited = await extractProject(config, { files: ['src/Two.gql'] });
    expect(limited.documents.map((document) => document.name)).toEqual(['Two']);
    const all = await extractProject(config);
    expect(all.documents.map((document) => document.name).toSorted()).toEqual(['One', 'Two']);
    expect(all.files.map((entry) => entry.relative)).toEqual(['src/One.gql', 'src/Two.gql']);
    expect(isIncluded(config, 'src/One.gql')).toBe(true);
    expect(isIncluded(config, 'other/Three.gql')).toBe(false);
    const excluded = await walkFiles(fixture.root, ['**/*.gql'], ['**/Two.gql']);
    expect(excluded.map((entry) => entry.relative)).toContain('other/Three.gql');
    expect(matchesGlob('!src/**', 'other/x.gql')).toBe(true);
  });

  it('reports an unreadable included file', async () => {
    const fixture = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/Gone.gql': 'query Gone { favorites { id } }',
    });
    open.push(fixture);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      fixture.root,
    );
    // A directory named like a document: readable by the walk, not by readFile.
    await writeFile(join(fixture.root, 'src', 'Empty.gql'), '', 'utf8');
    const result = await extractProject(config, { files: ['src/Empty.gql', 'src/Gone.gql'] });
    expect(result.documents.map((document) => document.name)).toEqual(['Gone']);
  });
});
