import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { codegen, type VueCodegenFileLike, type VueDeclarationPiece } from '../src/vue-plugin.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/.bin/tsc');

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function flattenPieces(pieces: readonly (readonly VueDeclarationPiece[])[]): string {
  let out = '';
  for (const decl of pieces) {
    for (const piece of decl) {
      if (typeof piece === 'string') {
        out += piece;
      } else {
        out += piece.text ?? piece.source.content.slice(piece.start, piece.end);
      }
    }
  }
  return out;
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([rel, text]) => {
      const target = join(root, rel);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, 'utf8');
    }),
  );
}

async function linkWorkspaceDeps(root: string): Promise<void> {
  await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages/content-mapper'),
    join(root, 'node_modules/@flamme-graphql/content-mapper'),
  );
  await symlink(
    join(REPO_ROOT, 'packages/runtime'),
    join(root, 'node_modules/@flamme-graphql/runtime'),
  );
  await symlink(join(REPO_ROOT, 'packages/vue'), join(root, 'node_modules/@flamme-graphql/vue'));
  await symlink(join(REPO_ROOT, 'packages/core'), join(root, 'node_modules/@flamme-graphql/core'));
  await symlink(join(REPO_ROOT, 'node_modules/vue'), join(root, 'node_modules/vue'));
  await symlink(join(REPO_ROOT, 'node_modules/@vue'), join(root, 'node_modules/@vue'));
  await symlink(join(REPO_ROOT, 'node_modules/typescript'), join(root, 'node_modules/typescript'));
}

async function runTsc(
  tsconfigPath: string,
): Promise<{ readonly code: number; readonly output: string }> {
  try {
    const res = await execFileAsync(TSC, ['--runExternalCode', '--noEmit', '-p', tsconfigPath], {
      cwd: dirname(tsconfigPath),
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, output: `${res.stdout}${res.stderr}` };
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : 1;
    const stdout = typeof error === 'object' && error !== null ? Reflect.get(error, 'stdout') : '';
    const stderr = typeof error === 'object' && error !== null ? Reflect.get(error, 'stderr') : '';
    return {
      code: typeof code === 'number' ? code : 1,
      output: `${typeof stdout === 'string' ? stdout : ''}${typeof stderr === 'string' ? stderr : ''}`,
    };
  }
}

describe('@flamme-graphql/content-mapper/vue-plugin unit behavior', () => {
  it('emits typed declarations and global registry entries for <fragment lang="graphql"> and lang="gql"', () => {
    const file: VueCodegenFileLike = {
      fileName: '/proj/src/components/Sprite.vue',
      ir: {
        customBlocks: [
          {
            type: 'fragment',
            lang: 'graphql',
            offset: 28,
            content:
              '\nfragment SpriteInfo on Species @loading {\n  id\n  label: name @include(if: $show)\n  sprites {\n    front\n  }\n  ...ChildInfo\n}\n',
          },
          {
            type: 'fragment',
            lang: 'json',
            offset: 200,
            content: '{"ignored": true}',
          },
        ],
      },
    };
    const res = codegen(file, {
      projectDirectory: '/proj',
      config: { schema: './schema.graphql' },
    });
    expect(res.declarations).toBeDefined();
    const text = flattenPieces(res.declarations?.() ?? []);
    expect(text).toContain('import type { __FlammeSchema } from "../../schema.graphql";');
    expect(text).toContain('export type SpriteInfo$key =');
    expect(text).toContain('readonly SpriteInfo: __FlammeFragmentRef | undefined;');
    expect(text).toContain('readonly ChildInfo: __FlammeFragmentRef | undefined;');
    expect(text).toContain('export type SpriteInfo$data =');
    expect(text).toContain(
      'readonly label?: (__FlammeSchema["Species"])["name"] | __FlammeLoadingType | undefined;',
    );
    expect(text).toContain('declare const SpriteInfo: SpriteInfo$artifact;');
    expect(text).toContain('interface FlammeFragmentRegistry');
    expect(text).toContain('"default:SpriteInfo"');
  });

  it('supports inline fragments, unmasked spreads, and multi-client prefix matching', () => {
    const file: VueCodegenFileLike = {
      fileName: '/proj/src/shop/ItemCard.vue',
      ir: {
        customBlocks: [
          {
            type: 'fragment',
            lang: 'gql',
            offset: 20,
            content:
              'fragment ItemCard on SearchResult {\n  __typename\n  ... on Species {\n    name\n  }\n  ...SharedMeta @mask_disable\n}\n',
          },
        ],
      },
    };
    const res = codegen(file, {
      projectDirectory: '/proj',
      config: {
        clients: {
          shop: { prefix: 'src/shop', schema: './shop.graphql' },
        },
      },
    });
    const text = flattenPieces(res.declarations?.() ?? []);
    expect(text).toContain('import type { __FlammeSchema } from "../../shop.graphql";');
    expect(text).toContain('"shop:ItemCard"');
    expect(text).toContain('__FlammeFragmentUnmasked<"shop", "SharedMeta">');
    expect(text).toContain('Partial<{ readonly name: (__FlammeSchema["Species"])["name"]; }>');
  });

  it('returns an empty plugin result when no valid GraphQL <fragment> block is present', () => {
    const malformed = [
      'not valid graphql',
      'fragment on Species { id }',
      'fragment A Species { id }',
      'fragment A on',
      'fragment A on Species',
      'fragment A on Species { id',
      'fragment A on Species { a: }',
      'fragment A on Species { ... }',
      'fragment A on Species { ... on }',
      'fragment A on Species { ... on Species }',
      'fragment A on Species { ... @include(if: $x) }',
      'fragment A on Species { nested { }',
      'fragment A on Species { id }\nfragment B on Species { name }',
    ];
    for (const content of malformed) {
      const file: VueCodegenFileLike = {
        fileName: '/proj/src/Plain.vue',
        ir: {
          customBlocks: [
            { type: 'docs', lang: 'md', offset: 0, content: '# Hi' },
            { type: 'fragment', lang: 'graphql', offset: 10, content },
          ],
        },
      };
      expect(codegen(file, { projectDirectory: '/proj', config: {} })).toEqual({});
    }
  });

  it('handles comments, block/escaped strings, directives, inline conditionals, and list actions', () => {
    const file: VueCodegenFileLike = {
      fileName: '/proj/src/Complex.vue',
      ir: {
        customBlocks: [
          {
            type: 'fragment',
            lang: '',
            offset: 10,
            content: `# leading comment
fragment Complex($fmt: NameFormat = Display) on Species {
  # field comment
  id(tag: "a\\"b", note: """block \\""" text""")
  ... @include(if: $ok) {
    name
  }
  ...ConditionalFrag @skip(if: $hide)
  ...UnmaskedConditional @mask_disable @include(if: $show)
  ...ExplicitlyMasked @mask_enable
  ...Favorites_insert
  nested {
    ...DeepFrag
  }
}
`,
          },
        ],
      },
    };
    const res = codegen(file, {
      projectDirectory: '/proj',
      config: {
        client: 'main',
        clients: {
          other: { prefix: 'src/other', schema: './other.graphql' },
          invalid: null,
        },
      },
    });
    const text = flattenPieces(res.declarations?.() ?? []);
    expect(text).toContain('"main:Complex"');
    expect(text).toContain('Partial<{ readonly name:');
    expect(text).toContain('Partial<{ readonly ConditionalFrag: __FlammeFragmentRef | undefined }');
    expect(text).toContain('Partial<__FlammeFragmentUnmasked<"main", "UnmaskedConditional">>');
    expect(text).toContain('readonly DeepFrag: __FlammeFragmentRef | undefined;');
    expect(text).not.toContain('Favorites_insert');
  });
});

describe('TypeScript 7.1 + @vue/content-mapper <fragment> SFC integration', () => {
  it('typechecks <fragment lang="graphql">, lang="gql", cross-file spreads, masking, and standalone .gql together', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flamme-sfc-frag-e2e-'));
    tempDirs.push(dir);
    await linkWorkspaceDeps(dir);

    const schema = `
type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name(format: String): String!
  weight: Int!
  sprites: Sprites
}

type Sprites {
  front: String
}
`;

    await writeFiles(dir, {
      'schema.graphql': schema,
      'flamme.config.json': JSON.stringify({
        schemaPath: './schema.graphql',
        include: ['src/**/*.{gql,graphql,vue}'],
      }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          target: 'ES2023',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          skipLibCheck: true,
          noEmit: true,
        },
        contentMappers: [
          {
            package: '@vue/content-mapper',
            extensions: ['.vue'],
            options: {
              target: 3.6,
              plugins: [
                {
                  name: '@flamme-graphql/content-mapper/vue-plugin',
                  schema: './schema.graphql',
                },
              ],
            },
          },
          {
            package: '@flamme-graphql/content-mapper',
            extensions: ['.gql', '.graphql'],
          },
        ],
        include: ['src/**/*', 'schema.graphql'],
      }),
      'src/components/Sprite.vue': `<fragment lang="graphql">
fragment SpriteInfo on Species {
  id
  sprites {
    front
  }
}
</fragment>

<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';

const props = defineProps<{ species: SpriteInfo$key }>();
const { data } = useFragment(() => props.species, SpriteInfo);
const frontUrl: string | null | undefined = data.value?.sprites?.front;
void frontUrl;
</script>

<template>
  <img v-if="data?.sprites?.front" :src="data.sprites.front" :alt="data.id" />
</template>
`,
      'src/components/Badge.vue': `<fragment lang="gql">
fragment BadgeInfo($format: String = "display") on Species {
  name(format: $format)
}
</fragment>

<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({ species: fragmentProp(BadgeInfo) });
const { data } = useFragment(() => props.species, BadgeInfo);
const label: string | undefined = data.value?.name;
void label;
</script>

<template>
  <span>{{ data?.name }}</span>
</template>
`,
      'src/components/Card.vue': `<fragment lang="graphql">
fragment CardInfo on Species {
  id
  ...SpriteInfo
  ...BadgeInfo @as(name: "display")
  ...BadgeInfo(format: "slug") @as(name: "slug")
}
</fragment>

<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import Badge from './Badge.vue';
import Sprite from './Sprite.vue';

const props = defineProps<{ species: CardInfo$key }>();
const { data } = useFragment(() => props.species, CardInfo);
</script>

<template>
  <div v-if="data">
    <Sprite :species="data" />
    <Badge :species="data.display" />
    <Badge :species="data.slug" />
  </div>
</template>
`,
      'src/components/Standalone/StandaloneInfo.gql': `fragment StandaloneInfo on Species {
  weight
}
`,
      'src/components/Standalone/Standalone.vue': `<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import StandaloneInfo, { type StandaloneInfo$key } from './StandaloneInfo.gql';

const props = defineProps<{ species: StandaloneInfo$key }>();
const { data } = useFragment(() => props.species, StandaloneInfo);
const weight: number | undefined = data.value?.weight;
void weight;
</script>

<template>
  <span>{{ data?.weight }}</span>
</template>
`,
      'src/pages/Detail.gql': `query Detail($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
    ...BadgeInfo
    ...CardInfo
    ...StandaloneInfo
  }
}
`,
      'src/pages/Detail.vue': `<script setup lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Detail from './Detail.gql';
import Sprite from '../components/Sprite.vue';
import Badge from '../components/Badge.vue';
import Card from '../components/Card.vue';
import Standalone from '../components/Standalone/Standalone.vue';

const { data } = useQuery(Detail, { id: 25 });
</script>

<template>
  <div v-if="data?.species">
    <Sprite :species="data.species" />
    <Badge :species="data.species" />
    <Card :species="data.species" />
    <Standalone :species="data.species" />
  </div>
</template>
`,
    });

    const ok = await runTsc(join(dir, 'tsconfig.json'));
    expect(ok.output).toBe('');
    expect(ok.code).toBe(0);

    await writeFiles(dir, {
      'src/components/Sprite.vue': `<fragment lang="graphql">
fragment SpriteInfo on Species {
  id
  sprites {
    front
  }
}
</fragment>

<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';

const props = defineProps<{ species: SpriteInfo$key }>();
const { data } = useFragment(() => props.species, SpriteInfo);
const leaked = data.value?.weight;
void leaked;
</script>

<template>
  <div />
</template>
`,
    });
    const masked = await runTsc(join(dir, 'tsconfig.json'));
    expect(masked.code).not.toBe(0);
    expect(masked.output).toContain("Property 'weight' does not exist");

    await writeFiles(dir, {
      'src/components/Sprite.vue': `<fragment lang="graphql">
fragment SpriteInfo on Species {
  id
  doesNotExistOnSchema
}
</fragment>

<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';

const props = defineProps<{ species: SpriteInfo$key }>();
const { data } = useFragment(() => props.species, SpriteInfo);
void data;
</script>

<template>
  <div />
</template>
`,
    });
    const badField = await runTsc(join(dir, 'tsconfig.json'));
    expect(badField.code).not.toBe(0);
    expect(badField.output).toContain("Property 'doesNotExistOnSchema' does not exist");
  }, 30_000);
});
