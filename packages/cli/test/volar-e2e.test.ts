/**
 * End-to-end verification of the Vue 3.5 + TypeScript 5.9 `<fragment lang="graphql">` path:
 * `flamme init` -> `flamme generate` -> `vue-tsc --noEmit` (TS 5.9) -> `vite build`.
 */

import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import vue from '@vitejs/plugin-vue';
import { build as viteBuild } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

import { flamme } from '@flamme-graphql/vite';

import { run } from '../src/index.js';
import { coreIsBuilt, createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLI_BIN = join(REPO_ROOT, 'packages/cli/dist/bin/bin.js');
const VUE_REQUIRE = createRequire(join(REPO_ROOT, 'packages/vue/package.json'));
const VUE_TSC_V3_INDEX = VUE_REQUIRE.resolve('vue-tsc/index.js');
const VUE_TSC_V3_REQUIRE = createRequire(realpathSync(VUE_REQUIRE.resolve('vue-tsc/package.json')));
const TS5_TSC_PATH = VUE_TSC_V3_REQUIRE.resolve('typescript-ts5/lib/tsc');
const TS5_PKG_DIR = dirname(VUE_TSC_V3_REQUIRE.resolve('typescript-ts5/package.json'));
const VUE35_PKG_PATH = realpathSync(VUE_TSC_V3_REQUIRE.resolve('vue-35/package.json'));
const VUE35_PKG_DIR = dirname(VUE35_PKG_PATH);
const VUE35_SCOPED_DIR = join(dirname(VUE35_PKG_DIR), '@vue');

const fixtures: CliFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((project) => project.dispose()));
});

async function runVueTsc(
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
          FLAMME_VUE_TSC_INDEX: VUE_TSC_V3_INDEX,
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

describe.runIf(coreIsBuilt())(
  'Vue 3.5 + TS 5.9 Volar end-to-end (init -> generate -> vue-tsc -> vite build)',
  () => {
    it('initializes, generates, typechecks under vue-tsc (TS 5.9), and builds cleanly under Vite', async () => {
      const project = await createFixture({
        'server/schema.graphql': null,
        'flamme.config.ts': null,
        'src/Info.gql': null,
        'package.json': JSON.stringify(
          {
            name: 'vue35-volar-e2e',
            private: true,
            type: 'module',
            dependencies: {
              '@flamme-graphql/runtime': 'workspace:*',
              '@flamme-graphql/vue': 'workspace:*',
              vue: '^3.5.13',
            },
            devDependencies: {
              typescript: '5.9.3',
              'vue-tsc': '3.4.5',
            },
          },
          null,
          2,
        ),
        'schema.graphql': [
          'type Query {',
          '  item(id: ID!): Item',
          '}',
          '',
          'type Item {',
          '  id: ID!',
          '  name: String!',
          '  secret: String!',
          '}',
          '',
        ].join('\n'),
        'index.html':
          '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>\n',
        'src/Home.gql': [
          'query Home($id: ID!) {',
          '  item(id: $id) {',
          '    id',
          '    ...ItemCard',
          '  }',
          '}',
          '',
        ].join('\n'),
        'src/ItemCard.vue': [
          '<fragment lang="graphql">',
          'fragment ItemCard on Item {',
          '  id',
          '  name',
          '}',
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
        'src/App.vue': [
          '<script setup lang="ts">',
          "import { useQuery } from '@flamme-graphql/vue';",
          "import { Home } from '$flamme';",
          "import ItemCard from './ItemCard.vue';",
          '',
          'const { data } = useQuery(Home, () => ({ id: "1" }));',
          '</script>',
          '',
          '<template>',
          '  <ItemCard v-if="data?.item" :item="data.item" />',
          '</template>',
          '',
        ].join('\n'),
        'src/main.ts': [
          "import { createApp } from 'vue';",
          "import { createFlamme } from '@flamme-graphql/vue';",
          "import { createFetchTransport } from '@flamme-graphql/runtime';",
          "import { cacheKeys, defaultKeys } from '$flamme/runtime';",
          "import App from './App.vue';",
          '',
          'const flamme = createFlamme({',
          '  fetch: createFetchTransport({ url: "/graphql" }),',
          '  keys: cacheKeys,',
          '  defaultKeys,',
          '});',
          'createApp(App).use(flamme.plugin).mount("#app");',
          '',
        ].join('\n'),
      });
      fixtures.push(project);

      await project.linkCore();
      const vueTarget = join(project.root, 'node_modules/@flamme-graphql/vue');
      await mkdir(vueTarget, { recursive: true });
      await cp(join(REPO_ROOT, 'packages/vue/package.json'), join(vueTarget, 'package.json'));
      await cp(join(REPO_ROOT, 'packages/vue/dist'), join(vueTarget, 'dist'), { recursive: true });
      await symlink(
        join(REPO_ROOT, 'packages/runtime'),
        join(project.root, 'node_modules/@flamme-graphql/runtime'),
      );
      await symlink(VUE35_PKG_DIR, join(project.root, 'node_modules/vue'));
      await symlink(VUE35_SCOPED_DIR, join(project.root, 'node_modules/@vue'));
      await symlink(TS5_PKG_DIR, join(project.root, 'node_modules/typescript'));

      const installedVue: unknown = JSON.parse(await project.read('node_modules/vue/package.json'));
      const installedTs: unknown = JSON.parse(
        await project.read('node_modules/typescript/package.json'),
      );
      expect(
        typeof installedVue === 'object' && installedVue !== null
          ? Reflect.get(installedVue, 'version')
          : '',
      ).toMatch(/^3\.5\./u);
      expect(
        typeof installedTs === 'object' && installedTs !== null
          ? Reflect.get(installedTs, 'version')
          : '',
      ).toMatch(/^5\.9\./u);

      expect(await run(['init'], project.io)).toBe(0);
      expect(JSON.parse(await project.read('tsconfig.json'))).toEqual({
        extends: ['./.flamme/tsconfig.json'],
        vueCompilerOptions: {
          plugins: ['@flamme-graphql/vue/volar'],
        },
      });

      const genRes = await execFileAsync(process.execPath, [CLI_BIN, 'generate'], {
        cwd: project.root,
        maxBuffer: 16 * 1024 * 1024,
      });
      expect(genRes.stderr).toBe('');

      const tscResult = await runVueTsc(join(project.root, 'tsconfig.json'));
      expect(tscResult.output).toBe('');
      expect(tscResult.code).toBe(0);

      await viteBuild({
        root: project.root,
        logLevel: 'silent',
        plugins: [flamme({ virtual: false }), vue()],
        build: {
          outDir: 'dist',
          minify: false,
        },
      });

      const assets = await readdir(join(project.root, 'dist/assets'));
      const jsAssets = assets.filter((file) => file.endsWith('.js'));
      expect(jsAssets.length).toBeGreaterThan(0);
      const bundles = await Promise.all(
        jsAssets.map((file) => readFile(join(project.root, 'dist/assets', file), 'utf8')),
      );
      const combined = bundles.join('\n');
      expect(combined).toContain('ItemCard');
      expect(combined).not.toContain('<fragment');
    }, 60_000);
  },
);
