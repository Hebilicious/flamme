// @vitest-environment node
/**
 * Contract and real `vue-tsc` (v2 & v3 on Vue 3.5.49 + TypeScript 5.9.3) verification for
 * `@flamme-graphql/vue/volar`.
 */

import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  flammeVolarPlugin,
  type VolarCodeSegment,
  type VolarEmbeddedFileLike,
  type VolarSfcLike,
} from '../src/volar.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const VUE_PKG_DIR = join(REPO_ROOT, 'packages/vue');
const VUE_REQUIRE = createRequire(join(VUE_PKG_DIR, 'package.json'));

const VUE_TSC_V3_INDEX = VUE_REQUIRE.resolve('vue-tsc/index.js');
const VUE_TSC_V2_INDEX = VUE_REQUIRE.resolve('vue-tsc-v2/index.js');
const VUE_TSC_V3_REQUIRE = createRequire(realpathSync(VUE_REQUIRE.resolve('vue-tsc/package.json')));
const TS5_TSC_PATH = VUE_TSC_V3_REQUIRE.resolve('typescript-ts5/lib/tsc');
const TS5_PKG_DIR = dirname(VUE_TSC_V3_REQUIRE.resolve('typescript-ts5/package.json'));
const VUE35_PKG_PATH = realpathSync(VUE_TSC_V3_REQUIRE.resolve('vue-35/package.json'));
const VUE35_PKG_DIR = dirname(VUE35_PKG_PATH);
const VUE35_SCOPED_DIR = join(dirname(VUE35_PKG_DIR), '@vue');

interface LanguageCoreV3Like {
  createVueLanguagePlugin: (
    ts: unknown,
    compilerOptions: Record<string, unknown>,
    vueCompilerOptions: Record<string, unknown>,
    asFileName?: (id: string) => string,
  ) => {
    createVirtualCode: (
      fileName: string,
      languageId: string,
      snapshot: {
        getText: (start: number, end: number) => string;
        getLength: () => number;
        getChangeRange: () => undefined;
      },
    ) => unknown;
    typescript: {
      getServiceScript: (root: unknown) =>
        | {
            readonly code: {
              readonly id: string;
              readonly mappings: readonly {
                readonly sourceOffsets: readonly number[];
                readonly generatedOffsets: readonly number[];
                readonly lengths: readonly number[];
                readonly data: Record<string, unknown>;
              }[];
            };
          }
        | undefined;
    };
  };
  getDefaultCompilerOptions: () => Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isLanguageCoreV3(value: unknown): value is LanguageCoreV3Like {
  return (
    isRecord(value) &&
    typeof value['createVueLanguagePlugin'] === 'function' &&
    typeof value['getDefaultCompilerOptions'] === 'function'
  );
}

function loadLanguageCoreV3(): LanguageCoreV3Like {
  const mod: unknown = VUE_TSC_V3_REQUIRE('@vue/language-core');
  if (!isLanguageCoreV3(mod)) {
    throw new Error('Unexpected @vue/language-core v3 export shape');
  }
  return mod;
}

const VUE_LANG_CORE_V3 = loadLanguageCoreV3();
const TS5_MODULE: unknown = VUE_TSC_V3_REQUIRE('typescript-ts5');

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function flattenSegments(segments: readonly VolarCodeSegment[]): string {
  return segments.map((seg) => (typeof seg === 'string' ? seg : seg[0])).join('');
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

async function createVolarFixture(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-volar-'));
  tempDirs.push(root);
  await writeFiles(root, files);
  const vueTarget = join(root, 'node_modules/@flamme-graphql/vue');
  await mkdir(vueTarget, { recursive: true });
  await cp(join(REPO_ROOT, 'packages/vue/package.json'), join(vueTarget, 'package.json'));
  await cp(join(REPO_ROOT, 'packages/vue/dist'), join(vueTarget, 'dist'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages/runtime'),
    join(root, 'node_modules/@flamme-graphql/runtime'),
  );
  await symlink(VUE35_PKG_DIR, join(root, 'node_modules/vue'));
  await symlink(VUE35_SCOPED_DIR, join(root, 'node_modules/@vue'));
  await symlink(TS5_PKG_DIR, join(root, 'node_modules/typescript'));
  return root;
}

async function runVueTsc(
  vueTscIndex: string,
  tsconfigPath: string,
): Promise<{ readonly code: number; readonly output: string }> {
  const runner = `require(process.env.FLAMME_VUE_TSC_INDEX).run(process.env.FLAMME_TS5_TSC);`;
  try {
    const res = await execFileAsync(
      process.execPath,
      ['-e', runner, 'vue-tsc', '--noEmit', '-p', tsconfigPath],
      {
        cwd: dirname(tsconfigPath),
        env: {
          ...process.env,
          FLAMME_VUE_TSC_INDEX: vueTscIndex,
          FLAMME_TS5_TSC: TS5_TSC_PATH,
        },
        maxBuffer: 16 * 1024 * 1024,
      },
    );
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

function makeFragmentArtifact(name: string, fields: string): string {
  return [
    "import type { Artifact, FragmentRef } from '@flamme-graphql/runtime';",
    '',
    `export type ${name}$key = {`,
    '  readonly " $fragments": {',
    `    readonly ${name}: FragmentRef;`,
    '  };',
    '};',
    '',
    `export type ${name}$data = {`,
    fields,
    '};',
    '',
    `declare const artifact: Artifact<'fragment', ${name}$data, never, ${name}$key>;`,
    'export default artifact;',
    '',
  ].join('\n');
}

function baseFixtureFiles(
  extraFiles: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    'tsconfig.json': JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          lib: ['ES2023', 'DOM'],
          module: 'ESNext',
          moduleResolution: 'bundler',
          strict: true,
          noUnusedLocals: true,
          verbatimModuleSyntax: true,
          noEmit: true,
          skipLibCheck: true,
          paths: {
            '$flamme/*': ['./.flamme/*'],
          },
        },
        vueCompilerOptions: {
          plugins: ['@flamme-graphql/vue/volar'],
        },
        include: ['src/**/*.ts', 'src/**/*.vue', '.flamme/**/*.ts'],
      },
      null,
      2,
    ),
    '.flamme/artifacts/ItemCard.ts': makeFragmentArtifact(
      'ItemCard',
      '  readonly id: string;\n  readonly name: string;',
    ),
    '.flamme/artifacts/HeaderFrag.ts': makeFragmentArtifact(
      'HeaderFrag',
      '  readonly title: string;',
    ),
    '.flamme/artifacts/BadgeFrag.ts': makeFragmentArtifact(
      'BadgeFrag',
      '  readonly label: string;',
    ),
    '.flamme/artifacts/FooterFrag.ts': makeFragmentArtifact(
      'FooterFrag',
      '  readonly copyright: string;',
    ),
    'src/ItemCard.vue': [
      '<fragment lang="graphql">',
      'fragment ItemCard on Item {',
      '  id',
      '  name',
      '}',
      '</fragment>',
      '',
      '<fragment lang="json">',
      '{"ignored": true}',
      '</fragment>',
      '',
      '<script setup lang="ts">',
      "import { useFragment } from '@flamme-graphql/vue';",
      '',
      'const props = defineProps<{ item: ItemCard$key }>();',
      'const { data } = useFragment(() => props.item, ItemCard);',
      '</script>',
      '',
      '<template>',
      '  <article>{{ data?.name }}</article>',
      '</template>',
      '',
    ].join('\n'),
    'src/MultiFragment.vue': [
      '<fragment>',
      '# ignored comment: fragment CommentedOut on Item { id }',
      'fragment HeaderFrag($size: Int = 12) on Item @loading {',
      '  title',
      '  note(text: "fragment InsideString on Item { id }")',
      '  doc(body: """fragment InsideBlockString on Item { id }""")',
      '}',
      '',
      'fragment BadgeFrag on Item {',
      '  label',
      '}',
      '</fragment>',
      '',
      '<fragment lang="gql">',
      'fragment FooterFrag on Item {',
      '  copyright',
      '}',
      '</fragment>',
      '',
      '<script setup lang="ts">',
      "import { useFragment } from '@flamme-graphql/vue';",
      '',
      'const props = defineProps<{',
      '  header: HeaderFrag$key;',
      '  badge: BadgeFrag$key;',
      '  footer: FooterFrag$key;',
      '}>();',
      'const headerRes = useFragment(() => props.header, HeaderFrag);',
      'const badgeRes = useFragment(() => props.badge, BadgeFrag);',
      'const footerRes = useFragment(() => props.footer, FooterFrag);',
      'const typedFooter: FooterFrag$data | null = footerRes.data.value;',
      'void typedFooter;',
      '</script>',
      '',
      '<template>',
      '  <section>',
      '    <h1>{{ headerRes.data.value?.title }}</h1>',
      '    <span>{{ badgeRes.data.value?.label }}</span>',
      '    <footer>{{ footerRes.data.value?.copyright }}</footer>',
      '  </section>',
      '</template>',
      '',
    ].join('\n'),
    'src/KeyOnly.vue': [
      '<fragment lang="graphql">',
      'fragment ItemCard on Item {',
      '  id',
      '  name',
      '}',
      '</fragment>',
      '',
      '<script setup lang="ts">',
      'const props = defineProps<{ item: ItemCard$key }>();',
      'void props;',
      '</script>',
      '',
      '<template><div /></template>',
      '',
    ].join('\n'),
    'src/Parent.vue': [
      '<script setup lang="ts">',
      "import type { FragmentRef } from '@flamme-graphql/runtime';",
      "import ItemCard from './ItemCard.vue';",
      "import MultiFragment from './MultiFragment.vue';",
      '',
      'declare const ref: FragmentRef;',
      'const item = { " $fragments": { ItemCard: ref } };',
      'const header = { " $fragments": { HeaderFrag: ref } };',
      'const badge = { " $fragments": { BadgeFrag: ref } };',
      'const footer = { " $fragments": { FooterFrag: ref } };',
      '</script>',
      '',
      '<template>',
      '  <ItemCard :item="item" />',
      '  <MultiFragment :header="header" :badge="badge" :footer="footer" />',
      '</template>',
      '',
    ].join('\n'),
    ...extraFiles,
  };
}

describe('@flamme-graphql/vue/volar unit behavior', () => {
  it('filters custom blocks by type/lang, deduplicates fragments, and survives malformed blocks', () => {
    const instance = flammeVolarPlugin();
    const cases: readonly {
      readonly type: string;
      readonly lang: string;
      readonly attrs: Record<string, string | true>;
      readonly content: string;
      readonly expected: readonly string[];
    }[] = [
      {
        type: 'fragment',
        lang: 'txt',
        attrs: {},
        content: 'fragment OmittedLang on Item { id }',
        expected: ['OmittedLang'],
      },
      {
        type: 'fragment',
        lang: 'graphql',
        attrs: { lang: 'graphql' },
        content: 'fragment Dup on Item { id }\nfragment Dup on Item { name }',
        expected: ['Dup'],
      },
      {
        type: 'fragment',
        lang: 'gql',
        attrs: { lang: 'GQL' },
        content: 'fragment UpperGql on Item { id }',
        expected: ['UpperGql'],
      },
      {
        type: 'fragment',
        lang: 'json',
        attrs: { lang: 'json' },
        content: 'fragment IgnoredJson on Item { id }',
        expected: [],
      },
      {
        type: 'fragment',
        lang: 'txt',
        attrs: { lang: 'txt' },
        content: 'fragment IgnoredTxt on Item { id }',
        expected: [],
      },
      {
        type: 'i18n',
        lang: 'graphql',
        attrs: { lang: 'graphql' },
        content: 'fragment IgnoredTag on Item { id }',
        expected: [],
      },
      {
        type: 'fragment',
        lang: 'graphql',
        attrs: { lang: 'graphql' },
        content: 'not valid graphql',
        expected: [],
      },
    ];

    for (const entry of cases) {
      const file: VolarEmbeddedFileLike = { id: 'script_ts', content: ['export default {};\n'] };
      instance.resolveEmbeddedCode(
        '/app/src/Test.vue',
        {
          customBlocks: [
            {
              name: 'custom_block_0',
              type: entry.type,
              lang: entry.lang,
              attrs: entry.attrs,
              content: entry.content,
            },
          ],
        },
        file,
      );
      const emitted = flattenSegments(file.content);
      const declared = [...emitted.matchAll(/declare const (\w+):/gu)].map((match) => match[1]);
      expect(declared).toEqual(entry.expected);
    }
  });

  it('preserves leading triple-slash directives on script_ts and leaves script_js untouched', () => {
    const instance = flammeVolarPlugin();
    expect(instance.version).toBe(2.1);

    const sfc: VolarSfcLike = {
      customBlocks: [
        {
          name: 'custom_block_0',
          type: 'fragment',
          lang: 'graphql',
          content: '\nfragment ItemCard on Item { id }\n',
          attrs: { lang: 'graphql' },
        },
      ],
    };
    const tsFile: VolarEmbeddedFileLike = {
      id: 'script_ts',
      content: ['/// <reference types="./vue.d.ts" />\n', 'export default {};\n'],
    };
    instance.resolveEmbeddedCode('/app/src/ItemCard.vue', sfc, tsFile);

    const emitted = flattenSegments(tsFile.content);
    expect(emitted.startsWith('/// <reference types="./vue.d.ts" />\n')).toBe(true);
    expect(emitted).toContain('ItemCard$key');

    const jsFile: VolarEmbeddedFileLike = {
      id: 'script_js',
      content: ['export default {};\n'],
    };
    instance.resolveEmbeddedCode('/app/src/ItemCard.vue', sfc, jsFile);
    expect(jsFile.content).toEqual(['export default {};\n']);
  });

  it('exports a directly callable CJS plugin with zero runtime dependencies or typescript peer requirements', async () => {
    const rawPkg: unknown = JSON.parse(await readFile(join(VUE_PKG_DIR, 'package.json'), 'utf8'));
    if (!isRecord(rawPkg)) {
      throw new Error('packages/vue/package.json must be an object');
    }
    const pkgExports = isRecord(rawPkg['exports']) ? rawPkg['exports'] : {};
    const pkgDeps = isRecord(rawPkg['dependencies']) ? rawPkg['dependencies'] : {};
    const pkgPeers = isRecord(rawPkg['peerDependencies']) ? rawPkg['peerDependencies'] : {};

    expect(pkgExports['./volar']).toEqual({
      types: './dist/volar.d.ts',
      import: './dist/volar.js',
      require: './dist/volar.cjs',
    });
    expect(Object.keys(pkgDeps)).toEqual(['@flamme-graphql/runtime']);
    expect(pkgPeers['typescript']).toBeUndefined();

    const cjsLoaded: unknown = VUE_REQUIRE('./dist/volar.cjs');
    expect(typeof cjsLoaded).toBe('function');
    const pluginInstance: unknown = typeof cjsLoaded === 'function' ? cjsLoaded() : undefined;
    expect(pluginInstance).toMatchObject({
      version: 2.1,
      name: '@flamme-graphql/vue/volar',
    });
  });

  it('produces source mappings pointing to the fragment name inside <fragment> under @vue/language-core', () => {
    const source = [
      '<fragment lang="graphql">',
      'fragment ItemCard on Item {',
      '  id',
      '  name',
      '}',
      '</fragment>',
      '',
      '<script setup lang="ts">',
      'const props = defineProps<{ item: ItemCard$key }>();',
      'void props;',
      '</script>',
      '',
    ].join('\n');
    const defaults = VUE_LANG_CORE_V3.getDefaultCompilerOptions();
    const vuePlugin = VUE_LANG_CORE_V3.createVueLanguagePlugin(
      TS5_MODULE,
      {},
      { ...defaults, plugins: [flammeVolarPlugin] },
      (id: string) => id,
    );
    const virtualCode = vuePlugin.createVirtualCode('/proj/src/ItemCard.vue', 'vue', {
      getText: (start, end) => source.slice(start, end),
      getLength: () => source.length,
      getChangeRange: () => undefined,
    });
    const scriptCode = vuePlugin.typescript.getServiceScript(virtualCode)?.code;
    expect(scriptCode).toBeDefined();

    const expectedOffset = source.indexOf('ItemCard');
    const matchingMappings = (scriptCode?.mappings ?? []).filter(
      (mapping) =>
        mapping.sourceOffsets.includes(expectedOffset) &&
        mapping.lengths.includes('ItemCard'.length),
    );
    expect(matchingMappings.length).toBeGreaterThanOrEqual(1);
    expect(
      matchingMappings.some((m) => m.data['semantic'] === true && Boolean(m.data['navigation'])),
    ).toBe(true);
  });
});

describe('@flamme-graphql/vue/volar real vue-tsc (Vue 3.5 + TS 5.9) verification', () => {
  it.each([
    ['vue-tsc v3 (3.4.5)', VUE_TSC_V3_INDEX],
    ['vue-tsc v2 (2.2.12)', VUE_TSC_V2_INDEX],
  ])(
    'typechecks single-fragment, multi-fragment, negative @ts-expect-error masking, and missing artifacts under %s',
    async (_label, vueTscIndex) => {
      const root = await createVolarFixture(
        baseFixtureFiles({
          'src/NegativeChecks.vue': [
            '<fragment lang="graphql">',
            'fragment ItemCard on Item {',
            '  id',
            '  name',
            '}',
            '</fragment>',
            '',
            '<script setup lang="ts">',
            "import type { FragmentRef } from '@flamme-graphql/runtime';",
            "import { useFragment } from '@flamme-graphql/vue';",
            "import ItemCardComponent from './ItemCard.vue';",
            '',
            'const props = defineProps<{ item: ItemCard$key }>();',
            'const { data } = useFragment(() => props.item, ItemCard);',
            '',
            '// @ts-expect-error unmasked field not selected by ItemCard must fail vue-tsc',
            'const secret: string | undefined = data.value?.secret;',
            'void secret;',
            '',
            'const rawObject = { id: "1", name: "Widget" };',
            '// @ts-expect-error raw non-fragment object is not assignable to ItemCard$key',
            'const badProp: ItemCard$key = rawObject;',
            'void badProp;',
            '',
            'declare const ref: FragmentRef;',
            'const wrongFragmentKey = { " $fragments": { BadgeFrag: ref } };',
            '// @ts-expect-error another fragment key is not assignable to ItemCard$key',
            'const mismatchedProp: ItemCard$key = wrongFragmentKey;',
            'void mismatchedProp;',
            '</script>',
            '',
            '<template>',
            '  <div>{{ data?.name }}</div>',
            '  <!-- @vue-expect-error raw object cannot be bound to fragment-typed component prop -->',
            '  <ItemCardComponent :item="rawObject" />',
            '</template>',
            '',
          ].join('\n'),
        }),
      );

      const vuePkg: unknown = JSON.parse(
        await readFile(join(root, 'node_modules/vue/package.json'), 'utf8'),
      );
      const tsPkg: unknown = JSON.parse(
        await readFile(join(root, 'node_modules/typescript/package.json'), 'utf8'),
      );
      expect(isRecord(vuePkg) ? vuePkg['version'] : '').toMatch(/^3\.5\./u);
      expect(isRecord(tsPkg) ? tsPkg['version'] : '').toMatch(/^5\.9\./u);

      const passResult = await runVueTsc(vueTscIndex, join(root, 'tsconfig.json'));
      expect(passResult.output).toBe('');
      expect(passResult.code).toBe(0);

      await writeFile(
        join(root, 'src/MissingArtifact.vue'),
        [
          '<fragment lang="graphql">',
          'fragment MissingCard on Item {',
          '  id',
          '}',
          '</fragment>',
          '',
          '<script setup lang="ts">',
          'const props = defineProps<{ item: MissingCard$key }>();',
          'void props;',
          '</script>',
          '',
          '<template><div /></template>',
          '',
        ].join('\n'),
        'utf8',
      );

      const missingResult = await runVueTsc(vueTscIndex, join(root, 'tsconfig.json'));
      expect(missingResult.code).not.toBe(0);
      expect(missingResult.output).toContain('TS2307');
      expect(missingResult.output).toContain('$flamme/artifacts/MissingCard');
    },
    60_000,
  );
});
