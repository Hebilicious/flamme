import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  fragmentImportViolation,
  generate,
  resolveConfig,
  resolveFragmentOwner,
  resolveFragmentOwnerFromDisk,
} from '../src/index.js';

const SCHEMA = `type Query {
  species(id: Int!): Species
}
type Species {
  id: Int!
  name: String!
}
`;

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-ownership-'));
  dirs.push(dir);
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const abs = join(dir, rel);
      await mkdir(join(abs, '..'), { recursive: true });
      await writeFile(abs, content, 'utf8');
    }),
  );
  return dir;
}

describe('fragment ownership (FLM1075 / FLM1076)', () => {
  it('resolves subfolder ownership and flat sibling ownership', () => {
    expect(
      resolveFragmentOwner('/app/src/components/Sprite/SpriteInfo.gql', [
        '/app/src/components/Sprite/Sprite.vue',
      ]),
    ).toBe('/app/src/components/Sprite/Sprite.vue');

    expect(
      resolveFragmentOwner('/app/src/components/DexRow.gql', [
        '/app/src/components/DexRow.vue',
        '/app/src/components/Sprite.vue',
      ]),
    ).toBe('/app/src/components/DexRow.vue');

    expect(
      resolveFragmentOwner('/app/src/components/SpriteInfo.gql', [
        '/app/src/components/DexRow.vue',
        '/app/src/components/Sprite.vue',
      ]),
    ).toBeUndefined();

    expect(resolveFragmentOwner('/app/src/fragments/Shared.gql', [])).toBeUndefined();
  });

  it('rejects orphan fragment .gql files in Vue projects with FLM1075', async () => {
    const dir = await makeTempProject({
      'schema.graphql': SCHEMA,
      'src/App.vue': '<template><div /></template>\n',
      'src/pages/+page.gql': 'query Info($id: Int!) { species(id: $id) { id ...Orphan } }\n',
      'src/fragments/Orphan.gql': 'fragment Orphan on Species { name }\n',
    });
    const config = resolveConfig({ schemaPath: './schema.graphql' }, dir);
    const result = await generate(config, { memory: true });
    expect(result.diagnostics.some((entry) => entry.code === 'FLM1075')).toBe(true);
  });

  it('accepts single-component subfolders and matching flat siblings', async () => {
    const dir = await makeTempProject({
      'schema.graphql': SCHEMA,
      'src/pages/+page.gql':
        'query Info($id: Int!) { species(id: $id) { id ...SpriteInfo ...DexRow } }\n',
      'src/components/Sprite/Sprite.vue': '<template><div /></template>\n',
      'src/components/Sprite/SpriteInfo.gql': 'fragment SpriteInfo on Species { name }\n',
      'src/components/DexRow.vue': '<template><div /></template>\n',
      'src/components/DexRow.gql': 'fragment DexRow on Species { name }\n',
      'src/components/Other.vue': '<template><div /></template>\n',
    });
    const config = resolveConfig({ schemaPath: './schema.graphql' }, dir);
    const result = await generate(config, { memory: true });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
  });

  it('allows opting out via fragmentOwnership: "off"', async () => {
    const dir = await makeTempProject({
      'schema.graphql': SCHEMA,
      'src/App.vue': '<template><div /></template>\n',
      'src/pages/+page.gql': 'query Info($id: Int!) { species(id: $id) { id ...Orphan } }\n',
      'src/fragments/Orphan.gql': 'fragment Orphan on Species { name }\n',
    });
    const config = resolveConfig({ schemaPath: './schema.graphql', fragmentOwnership: 'off' }, dir);
    const result = await generate(config, { memory: true });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
  });

  it('blocks cross-component fragment imports with FLM1076 while allowing owner, subfolder helpers, and tests', async () => {
    const dir = await makeTempProject({
      'src/components/Sprite/Sprite.vue': '<template><div /></template>\n',
      'src/components/Sprite/SpriteInfo.gql': 'fragment SpriteInfo on Species { name }\n',
      'src/components/Sprite/sprite-url.ts': 'export const ok = true;\n',
      'src/components/Other.vue': '<template><div /></template>\n',
      'test/sprite.test.ts': 'export const ok = true;\n',
    });
    const frag = join(dir, 'src/components/Sprite/SpriteInfo.gql');
    expect(resolveFragmentOwnerFromDisk(frag)).toBe(join(dir, 'src/components/Sprite/Sprite.vue'));
    expect(resolveFragmentOwnerFromDisk(join(dir, 'nonexistent/Missing.gql'))).toBeUndefined();

    expect(
      fragmentImportViolation({
        projectDir: dir,
        fragmentName: 'SpriteInfo',
        fragmentFile: frag,
        importer: join(dir, 'src/components/Sprite/Sprite.vue'),
        mode: 'auto',
      }),
    ).toBeUndefined();

    expect(
      fragmentImportViolation({
        projectDir: dir,
        fragmentName: 'SpriteInfo',
        fragmentFile: frag,
        importer: join(dir, 'src/components/Sprite/sprite-url.ts'),
        mode: 'auto',
      }),
    ).toBeUndefined();

    expect(
      fragmentImportViolation({
        projectDir: dir,
        fragmentName: 'SpriteInfo',
        fragmentFile: frag,
        importer: join(dir, 'test/sprite.test.ts'),
        mode: 'auto',
      }),
    ).toBeUndefined();

    const violation = fragmentImportViolation({
      projectDir: dir,
      fragmentName: 'SpriteInfo',
      fragmentFile: frag,
      importer: join(dir, 'src/components/Other.vue'),
      mode: 'auto',
    });
    expect(violation).toContain('FLM1076');
    expect(violation).toContain('src/components/Sprite/Sprite.vue');
    expect(violation).toContain('src/components/Other.vue');

    expect(
      fragmentImportViolation({
        projectDir: dir,
        fragmentName: 'SpriteInfo',
        fragmentFile: frag,
        importer: join(dir, 'src/components/Other.vue'),
        mode: 'off',
      }),
    ).toBeUndefined();
  });

  it('accepts <Component>_*.gql prefixes, .ts composable owners, and op-colocated helper fragments', async () => {
    expect(
      resolveFragmentOwner('/app/src/components/GlobalProjectCard_Details.gql', [
        '/app/src/components/GlobalProjectCard.vue',
        '/app/src/components/Other.vue',
      ]),
    ).toBe('/app/src/components/GlobalProjectCard.vue');

    expect(
      resolveFragmentOwner('/app/src/composables/useRelevantRun.gql', [
        '/app/src/composables/useRelevantRun.ts',
        '/app/src/composables/other.ts',
      ]),
    ).toBe('/app/src/composables/useRelevantRun.ts');

    expect(
      resolveFragmentOwner('/app/src/composables/useRelevantRun_Summary.gql', [
        '/app/src/composables/useRelevantRun.ts',
      ]),
    ).toBe('/app/src/composables/useRelevantRun.ts');

    expect(
      resolveFragmentOwner('/app/src/fragments/Orphan.gql', [
        '/app/src/fragments/index.ts',
        '/app/src/fragments/Orphan.d.gql.ts',
        '/app/src/fragments/Orphan.test.ts',
      ]),
    ).toBeUndefined();

    const dir = await makeTempProject({
      'schema.graphql': SCHEMA,
      'src/components/GlobalProjectCard.vue': '<template><div /></template>\n',
      'src/components/OtherCard.vue': '<template><div /></template>\n',
      'src/components/GlobalProjectCard_Details.gql':
        'fragment GlobalProjectCard_Details on Species { name }\n',
      'src/composables/useRelevantRun.ts': 'export function useRelevantRun() { return null; }\n',
      'src/composables/useRelevantRun.gql': 'fragment UseRelevantRun on Species { id }\n',
      'src/composables/useRelevantRun_Summary.gql':
        'fragment UseRelevantRunSummary on Species { name }\n',
      'src/pages/+page.gql':
        'query Info($id: Int!) { species(id: $id) { id ...GlobalProjectCard_Details ...UseRelevantRun ...UseRelevantRunSummary ...PageHelper } }\n' +
        'fragment PageHelper on Species { name }\n',
    });

    const config = resolveConfig({ schemaPath: './schema.graphql' }, dir);
    const result = await generate(config, { memory: true });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);

    const composableFrag = join(dir, 'src/composables/useRelevantRun_Summary.gql');
    expect(resolveFragmentOwnerFromDisk(composableFrag)).toBe(
      join(dir, 'src/composables/useRelevantRun.ts'),
    );
    expect(
      fragmentImportViolation({
        projectDir: dir,
        fragmentName: 'UseRelevantRunSummary',
        fragmentFile: composableFrag,
        importer: join(dir, 'src/composables/useRelevantRun.ts'),
        mode: 'auto',
      }),
    ).toBeUndefined();
    const crossComposableViolation = fragmentImportViolation({
      projectDir: dir,
      fragmentName: 'UseRelevantRunSummary',
      fragmentFile: composableFrag,
      importer: join(dir, 'src/components/OtherCard.vue'),
      mode: 'auto',
    });
    expect(crossComposableViolation).toContain('FLM1076');
    expect(crossComposableViolation).toContain('src/composables/useRelevantRun.ts');

    const opWithHelperDir = await makeTempProject({
      'src/composables/useFeed.ts': 'export function useFeed() { return null; }\n',
      'src/composables/useFeed.gql':
        'fragment FeedHelper($limit: Int = 1) on Species { name }\n' +
        'query UseFeed($id: Int!) { species(id: $id) { ...FeedHelper(limit: 1) } }\n',
      'src/composables/useOnlyFrag.ts': 'export function useOnlyFrag() { return null; }\n',
      'src/composables/useOnlyFrag.gql':
        '# query comment must not exempt a standalone fragment\n' +
        'fragment OnlyFrag($query: String = "query { a }") on Species @dir(arg: { query: 1 }) { query }\n',
      'src/components/OtherCard.vue': '<template><div /></template>\n',
    });
    expect(
      fragmentImportViolation({
        projectDir: opWithHelperDir,
        fragmentName: 'FeedHelper',
        fragmentFile: join(opWithHelperDir, 'src/composables/useFeed.gql'),
        importer: join(opWithHelperDir, 'src/components/OtherCard.vue'),
        mode: 'auto',
      }),
    ).toBeUndefined();
    expect(
      fragmentImportViolation({
        projectDir: opWithHelperDir,
        fragmentName: 'OnlyFrag',
        fragmentFile: join(opWithHelperDir, 'src/composables/useOnlyFrag.gql'),
        importer: join(opWithHelperDir, 'src/components/OtherCard.vue'),
        mode: 'auto',
      }),
    ).toContain('FLM1076');
  });

  it('matches PascalCase fragment stems against camelCase composable owners case-insensitively', async () => {
    expect(
      resolveFragmentOwner('/app/src/composables/UseRelevantRun.gql', [
        '/app/src/composables/useRelevantRun.ts',
        '/app/src/composables/other.ts',
      ]),
    ).toBe('/app/src/composables/useRelevantRun.ts');

    expect(
      resolveFragmentOwner('/app/src/composables/UseRelevantRun_Foo.gql', [
        '/app/src/composables/useRelevantRun.ts',
      ]),
    ).toBe('/app/src/composables/useRelevantRun.ts');

    expect(
      resolveFragmentOwner('/app/src/mixed/useRelevantRun.gql', [
        '/app/src/mixed/UseRelevantRun.vue',
        '/app/src/mixed/Other.vue',
        '/app/src/mixed/useRelevantRun.ts',
      ]),
    ).toBe('/app/src/mixed/useRelevantRun.ts');

    const dir = await makeTempProject({
      'schema.graphql': SCHEMA,
      'src/components/App.vue': '<template><div /></template>\n',
      'src/composables/useRelevantRun.ts': 'export function useRelevantRun() { return null; }\n',
      'src/composables/UseRelevantRun.gql': 'fragment UseRelevantRun on Species { id }\n',
      'src/composables/UseRelevantRun_Foo.gql': 'fragment UseRelevantRun_Foo on Species { name }\n',
      'src/pages/+page.gql':
        'query Info($id: Int!) { species(id: $id) { id ...UseRelevantRun ...UseRelevantRun_Foo } }\n',
    });

    const config = resolveConfig({ schemaPath: './schema.graphql' }, dir);
    const result = await generate(config, { memory: true });
    expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(resolveFragmentOwnerFromDisk(join(dir, 'src/composables/UseRelevantRun.gql'))).toBe(
      join(dir, 'src/composables/useRelevantRun.ts'),
    );
    expect(resolveFragmentOwnerFromDisk(join(dir, 'src/composables/UseRelevantRun_Foo.gql'))).toBe(
      join(dir, 'src/composables/useRelevantRun.ts'),
    );
  });
});
