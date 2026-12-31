import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, describe, expect, it } from 'vitest';

import type { ProjectTypecheckOutput } from '../src/acidcatgen/catalog.js';
import { run } from '../src/index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

interface TempProject {
  readonly root: string;
  write(relPath: string, content: string): Promise<void>;
  remove(relPath: string): Promise<void>;
  dispose(): Promise<void>;
}

const tempProjects: TempProject[] = [];

async function createVueTs7Project(files: Readonly<Record<string, string>>): Promise<TempProject> {
  const tmpBase = join(REPO_ROOT, '.tmp');
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, 'flm-typecheck-'));

  await symlink(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'), 'dir');

  const write = async (relPath: string, content: string): Promise<void> => {
    const abs = join(root, relPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  };

  const remove = async (relPath: string): Promise<void> => {
    await rm(join(root, relPath), { force: true });
  };

  await Promise.all(Object.entries(files).map(([rel, content]) => write(rel, content)));

  const project: TempProject = {
    root,
    write,
    remove,
    dispose: () => rm(root, { recursive: true, force: true }),
  };
  tempProjects.push(project);
  return project;
}

async function runCliRaw(
  cwd: string,
  argv: readonly string[],
): Promise<{ readonly exitCode: number; readonly parsed: unknown }> {
  const stdout: string[] = [];
  const exitCode = await run(argv, {
    cwd,
    stdout: (line) => stdout.push(line),
    stderr: () => {},
  });
  return { exitCode, parsed: JSON.parse(stdout.join('\n')) };
}

function isTypecheckOutput(value: unknown): value is ProjectTypecheckOutput {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    'tsDiagnostics' in value &&
    'diagnostics' in value &&
    'unreadFields' in value
  );
}

async function runTypecheck(
  cwd: string,
  argv: readonly string[],
): Promise<{ readonly exitCode: number; readonly json: ProjectTypecheckOutput }> {
  const { exitCode, parsed } = await runCliRaw(cwd, argv);
  if (!isTypecheckOutput(parsed)) {
    throw new Error(`Expected ProjectTypecheckOutput, received: ${JSON.stringify(parsed)}`);
  }
  return { exitCode, json: parsed };
}

async function runTypecheckFailure(
  cwd: string,
  argv: readonly string[],
): Promise<{
  readonly exitCode: number;
  readonly json: { readonly _tag: string; readonly code: string };
}> {
  const { exitCode, parsed } = await runCliRaw(cwd, argv);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Expected failure object, received: ${JSON.stringify(parsed)}`);
  }
  const tag: unknown = Reflect.get(parsed, '_tag');
  const code: unknown = Reflect.get(parsed, 'code');
  if (typeof tag !== 'string' || typeof code !== 'string') {
    throw new Error(`Expected failure with _tag and code, received: ${JSON.stringify(parsed)}`);
  }
  return { exitCode, json: { _tag: tag, code } };
}

function fragmentSfc(
  name: string,
  fields: string,
  scriptLines: readonly string[],
  template: string,
  options: { readonly directive?: string; readonly vueImports?: readonly string[] } = {},
): string {
  const directive = options.directive === undefined ? '' : ` ${options.directive}`;
  const vueImports = ['fragmentProp', 'useFragment', ...(options.vueImports ?? [])].join(', ');
  return `<fragment lang="graphql">
fragment ${name} on Species${directive} {
${fields}
}
</fragment>
<script setup lang="ts">
import { ${vueImports} } from '@flamme-graphql/vue';
${scriptLines.join('\n')}
const props = defineProps({ item: fragmentProp(${name}) });
const { data } = useFragment(() => props.item, ${name});
</script>
<template>${template}</template>
`;
}

function fragmentSfcBody(
  name: string,
  fields: string,
  options: {
    readonly directive?: string;
    readonly vueImports?: readonly string[];
    readonly imports?: readonly string[];
    readonly body?: readonly string[];
    readonly template: string;
  },
): string {
  const directive = options.directive === undefined ? '' : ` ${options.directive}`;
  const vueImports = ['fragmentProp', 'useFragment', ...(options.vueImports ?? [])].join(', ');
  return `<fragment lang="graphql">
fragment ${name} on Species${directive} {
${fields}
}
</fragment>
<script setup lang="ts">
import { ${vueImports} } from '@flamme-graphql/vue';
${(options.imports ?? []).join('\n')}
const props = defineProps({ item: fragmentProp(${name}) });
const { data } = useFragment(() => props.item, ${name});
${(options.body ?? []).join('\n')}
</script>
<template>${options.template}</template>
`;
}

function plainTsConfig(include: readonly string[]): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
      },
      include,
    },
    null,
    2,
  );
}

const SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
  title: String!
  flavor: String!
  secretField: String!
  unusedNote: String!
  parentOnlyUnused: String!
  deferredSummary: String!
}
`;

const BASE_TSCONFIG = JSON.stringify(
  {
    extends: join(REPO_ROOT, 'tsconfig.base.json'),
    compilerOptions: {
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      noEmit: true,
      skipLibCheck: true,
      types: [],
      paths: {
        '@flamme-graphql/vue': [join(REPO_ROOT, 'packages/vue/src/index.ts')],
        '@flamme-graphql/runtime': [join(REPO_ROOT, 'packages/runtime/src/index.ts')],
      },
    },
    contentMappers: [
      {
        package: '@vue/content-mapper',
        extensions: ['.vue'],
        options: {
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
    include: ['src/**/*.ts', 'src/**/*.vue', 'src/**/*.gql'],
  },
  null,
  2,
);

const BASE_FLAMME_CONFIG = `export default {
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,gql}'],
};
`;

afterAll(async () => {
  await Promise.all(tempProjects.map((project) => project.dispose()));
});

describe('flamme typecheck', () => {
  it('detects unread fragment fields while isolating every hardened Vue/TS escape pattern', async () => {
    const project = await createVueTs7Project({
      'package.json': '{"type":"module"}\n',
      'schema.graphql': SCHEMA,
      'flamme.config.ts': BASE_FLAMME_CONFIG,
      'tsconfig.json': BASE_TSCONFIG,
      'src/helper.ts': `import type { CrossFileHelper$data } from './CrossFileHelper.vue';
export function formatSpecies(species: CrossFileHelper$data | null): string {
  return species ? species.name + ': ' + species.title : '';
}
export function renderSummary(summary: { readonly title: string } | null): string {
  return summary ? summary.title : '';
}
export function useStats<T>(source: T): T {
  return source;
}
export const store: { selected?: unknown } = {};
`,
      'src/GenericTable.vue': `<script setup lang="ts" generic="T">
defineProps<{ readonly row: T }>();
</script>
<template><div>{{ row }}</div></template>
`,
      'src/ChildCard.vue': fragmentSfc('ChildCard', '  name', [], '<span>{{ data?.name }}</span>'),
      'src/DirectUnread.vue': fragmentSfc(
        'DirectUnread',
        '  id\n  name\n  secretField',
        [],
        '<p>{{ data?.name }}</p>',
      ),
      'src/ProvideEscape.vue': fragmentSfcBody('ProvideEscape', '  name\n  flavor', {
        imports: ["import { provide } from 'vue';"],
        body: ["provide('species-data', data);"],
        template: '<div>ok</div>',
      }),
      'src/DefineExposeEscape.vue': fragmentSfcBody('DefineExposeEscape', '  name\n  flavor', {
        body: ['defineExpose({ data });'],
        template: '<div>ok</div>',
      }),
      'src/RefComposableEscape.vue': fragmentSfcBody('RefComposableEscape', '  name\n  flavor', {
        imports: ["import { useStats } from './helper.js';"],
        body: ['useStats(data);'],
        template: '<div>ok</div>',
      }),
      'src/PiniaAndAssign.vue': fragmentSfcBody('PiniaAndAssign', '  name\n  title', {
        imports: ["import { store } from './helper.js';"],
        body: ['store.selected = data.value;'],
        template: '<div>ok</div>',
      }),
      'src/ExplicitArrowReturn.vue': fragmentSfcBody('ExplicitArrowReturn', '  title\n  flavor', {
        body: [
          'const getSummary = (): { readonly title: string } | null => data.value;',
          'void getSummary;',
        ],
        template: '<div>ok</div>',
      }),
      'src/GenericSink.vue': fragmentSfc(
        'GenericSink',
        '  name\n  flavor',
        ["import GenericTable from './GenericTable.vue';"],
        '<GenericTable :row="data" />',
      ),
      'src/GetterClosure.vue': fragmentSfcBody('GetterClosure', '  name\n  flavor', {
        imports: ["import { useStats } from './helper.js';"],
        body: ['useStats(() => data.value);'],
        template: '<div>ok</div>',
      }),
      'src/CrossFileHelper.vue': fragmentSfcBody(
        'CrossFileHelper',
        '  name\n  title\n  unusedNote',
        {
          imports: ["import { formatSpecies } from './helper.js';"],
          body: ['const label = formatSpecies(data.value);'],
          template: '<p>{{ label }}</p>',
        },
      ),
      'src/DirectiveEscape.vue': fragmentSfcBody('DirectiveEscape', '  name\n  flavor', {
        body: [
          'const vHighlight = { mounted: (_el: HTMLElement, _binding: { readonly value: unknown }) => {} };',
        ],
        template: '<div v-highlight="data">ok</div>',
      }),
      'src/ScopedSlotEscape.vue': fragmentSfc(
        'ScopedSlotEscape',
        '  name\n  flavor',
        [],
        '<slot :item="data" />',
      ),
      'src/SpreadEscape.vue': fragmentSfcBody('SpreadEscape', '  name\n  title', {
        body: ['const copy = data.value ? { ...data.value } : {};', 'void copy;'],
        template: '<div>ok</div>',
      }),
      'src/VBindEscape.vue': fragmentSfc(
        'VBindEscape',
        '  name\n  title',
        [],
        '<div v-bind="data ?? {}" />',
      ),
      'src/PartialForwarding.vue': fragmentSfcBody('PartialForwarding', '  title\n  flavor', {
        imports: ["import { renderSummary } from './helper.js';"],
        body: ['const text = renderSummary(data.value);'],
        template: '<p>{{ text }}</p>',
      }),
      'src/MaskedKeyForwarding.vue': fragmentSfc(
        'MaskedKeyForwarding',
        '  parentOnlyUnused\n  ...ChildCard',
        ["import ChildCard from './ChildCard.vue';"],
        '<ChildCard v-if="data" :item="data" />',
      ),
      'src/DeferLoading.vue': fragmentSfcBody('DeferLoading', '  name\n  deferredSummary', {
        directive: '@loading',
        vueImports: ['isPending'],
        body: ['const loading = isPending(data.value);'],
        template: '<p v-if="!loading && data">{{ data.name }}</p>',
      }),
      'src/Suppressed.vue': fragmentSfc(
        'Suppressed',
        '  # flamme-ignore-next-line FLM1079 -- unused suppression on read field\n  name\n  # flamme-ignore-next-line FLM1079 -- intentional dynamic consumer\n  flavor',
        [],
        '<p>{{ data?.name }}</p>',
      ),
      'src/Root.gql': `query Root {
  species(id: 1) {
    ...DirectUnread
    ...ProvideEscape
    ...DefineExposeEscape
    ...RefComposableEscape
    ...PiniaAndAssign
    ...ExplicitArrowReturn
    ...GenericSink
    ...GetterClosure
    ...CrossFileHelper
    ...DirectiveEscape
    ...ScopedSlotEscape
    ...SpreadEscape
    ...VBindEscape
    ...PartialForwarding
    ...MaskedKeyForwarding
    ...DeferLoading
    ...Suppressed
  }
}
`,
    });

    const defaultRun = await runTypecheck(project.root, ['typecheck']);
    expect(defaultRun.json.tsDiagnostics).toEqual([]);
    expect(defaultRun.exitCode).toBe(0);
    expect(defaultRun.json.ok).toBe(true);
    expect(defaultRun.json.unreadFields.skipped).toBe(false);
    expect(defaultRun.json.unreadFields.fragmentsSkipped).toBe(0);
    expect(defaultRun.json.unreadFields.fragmentsAnalyzed).toBe(18);
    expect(defaultRun.json.unreadFields.suppressed).toBe(1);

    const reportedSummary = defaultRun.json.diagnostics.map((d) => ({
      code: d.code,
      severity: d.severity,
      file: d.file,
      message: d.message,
    }));
    expect(reportedSummary).toEqual([
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/CrossFileHelper.vue',
        message: expect.stringContaining('"unusedNote"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/DeferLoading.vue',
        message: expect.stringContaining('"deferredSummary"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/DirectUnread.vue',
        message: expect.stringContaining('"secretField"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/ExplicitArrowReturn.vue',
        message: expect.stringContaining('"flavor"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/MaskedKeyForwarding.vue',
        message: expect.stringContaining('"parentOnlyUnused"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/PartialForwarding.vue',
        message: expect.stringContaining('"flavor"'),
      }),
      expect.objectContaining({
        code: 'FLM1081',
        severity: 'warning',
        file: 'src/Suppressed.vue',
        message: expect.stringContaining('FLM1079'),
      }),
    ]);

    const strictRun = await runTypecheck(project.root, ['typecheck', '--fail-on', 'warning']);
    expect(strictRun.exitCode).toBe(1);
    expect(strictRun.json.ok).toBe(false);

    const includeKeysRun = await runTypecheck(project.root, ['typecheck', '--include-keys']);
    expect(includeKeysRun.exitCode).toBe(0);
    expect(includeKeysRun.json.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'FLM1080',
        severity: 'info',
        file: 'src/DirectUnread.vue',
        message: expect.stringContaining('"id"'),
      }),
    );

    const noUnreadRun = await runTypecheck(project.root, ['typecheck', '--no-unread-fields']);
    expect(noUnreadRun.exitCode).toBe(0);
    expect(noUnreadRun.json.diagnostics).toEqual([]);
    expect(noUnreadRun.json.unreadFields.skipped).toBe(true);

    const unreadOnlyRun = await runTypecheck(project.root, ['typecheck', '--unread-fields-only']);
    expect(unreadOnlyRun.exitCode).toBe(0);
    expect(unreadOnlyRun.json.tsDiagnostics).toEqual([]);
    expect(unreadOnlyRun.json.diagnostics).toHaveLength(7);

    await project.write('src/broken.ts', 'export const brokenCount: number = "not-a-number";\n');
    try {
      const tscBin = join(REPO_ROOT, 'node_modules/.bin/tsc');
      let nativeStdout = '';
      try {
        await execFileAsync(tscBin, ['--runExternalCode', '--noEmit', '--pretty', 'false'], {
          cwd: project.root,
        });
      } catch (error) {
        const rawOut: unknown =
          typeof error === 'object' && error !== null ? Reflect.get(error, 'stdout') : undefined;
        nativeStdout = typeof rawOut === 'string' ? rawOut : '';
      }
      expect(nativeStdout).toContain('src/broken.ts(1,14): error TS2322:');

      const parityRun = await runTypecheck(project.root, ['typecheck', '--no-unread-fields']);
      expect(parityRun.exitCode).toBe(1);
      expect(parityRun.json.ok).toBe(false);
      expect(parityRun.json.tsDiagnostics).toEqual([
        expect.objectContaining({
          file: 'src/broken.ts',
          line: 1,
          column: 14,
          code: 2322,
          category: 'error',
          source: 'TS',
        }),
      ]);
    } finally {
      await project.remove('src/broken.ts');
    }
  }, 60_000);

  it('expands solution-style references, supports repeatable -p and parent --config, preserves skip reasons, and reports missing mappers/plugins', async () => {
    const project = await createVueTs7Project({
      'package.json': '{"type":"module"}\n',
      'schema.graphql': SCHEMA,
      'flamme.config.ts': `export default {
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,gql}'],
  fragmentOwnership: 'off',
};
`,
      'tsconfig.json': JSON.stringify(
        {
          files: [],
          references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }],
        },
        null,
        2,
      ),
      'tsconfig.app.json': plainTsConfig(['src/**/*.ts']),
      'tsconfig.node.json': plainTsConfig(['scripts/**/*.ts']),
      'tsconfig.shared.json': plainTsConfig(['scripts/**/*.ts']),
      'src/app.ts': 'export const ok = 1;\n',
      'scripts/build.ts': 'export const bad: number = "oops";\n',
      'nested/schema.graphql': SCHEMA,
      'nested/flamme.config.ts': BASE_FLAMME_CONFIG,
      'nested/tsconfig.json': BASE_TSCONFIG,
      'nested/tsconfig.nomapper.json': plainTsConfig(['src/**/*.ts']),
      'nested/tsconfig.noplugin.json': JSON.stringify(
        {
          extends: join(REPO_ROOT, 'tsconfig.base.json'),
          compilerOptions: {
            lib: ['ES2023', 'DOM', 'DOM.Iterable'],
            noEmit: true,
            skipLibCheck: true,
            types: [],
          },
          contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }],
          include: ['src/**/*.vue'],
        },
        null,
        2,
      ),
      'nested/src/Card.vue': fragmentSfc(
        'Card',
        '  name\n  secretField',
        [],
        '<p>{{ data?.name }}</p>',
      ),
      'nested/src/Root.gql': 'query NestedRoot { species(id: 1) { ...Card } }\n',
    });

    const expanded = await runTypecheck(project.root, ['typecheck']);
    expect(expanded.exitCode).toBe(1);
    expect(expanded.json.projects).toEqual(['tsconfig.app.json', 'tsconfig.node.json']);
    expect(expanded.json.unreadFields.skipped).toBe(true);
    expect(expanded.json.unreadFields.skipReason).toContain('fragmentOwnership');
    expect(expanded.json.tsDiagnostics).toContainEqual(
      expect.objectContaining({
        file: 'scripts/build.ts',
        code: 2322,
        category: 'error',
        project: 'tsconfig.node.json',
      }),
    );

    const ownershipOffOnly = await runTypecheck(project.root, [
      'typecheck',
      '--unread-fields-only',
    ]);
    expect(ownershipOffOnly.exitCode).toBe(0);
    expect(ownershipOffOnly.json.unreadFields.skipped).toBe(true);
    expect(ownershipOffOnly.json.unreadFields.skipReason).toContain('fragmentOwnership');

    const repeatedProjects = await runTypecheck(project.root, [
      'typecheck',
      '-p',
      'tsconfig.node.json',
      '-p',
      'tsconfig.shared.json',
    ]);
    expect(repeatedProjects.exitCode).toBe(1);
    expect(repeatedProjects.json.projects).toEqual(['tsconfig.node.json', 'tsconfig.shared.json']);
    expect(repeatedProjects.json.tsDiagnostics).toEqual([
      expect.objectContaining({
        file: 'scripts/build.ts',
        code: 2322,
        project: 'tsconfig.node.json',
      }),
      expect.objectContaining({
        file: 'scripts/build.ts',
        code: 2322,
        project: 'tsconfig.shared.json',
      }),
    ]);

    const scoped = await runTypecheck(project.root, ['typecheck', '-p', 'tsconfig.app.json']);
    expect(scoped.exitCode).toBe(0);
    expect(scoped.json.projects).toEqual(['tsconfig.app.json']);
    expect(scoped.json.tsDiagnostics).toEqual([]);

    const parentConfig = await runTypecheck(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.json',
    ]);
    expect(parentConfig.exitCode).toBe(0);
    expect(parentConfig.json.unreadFields.fragmentsAnalyzed).toBe(1);
    expect(parentConfig.json.diagnostics).toEqual([
      expect.objectContaining({
        code: 'FLM1079',
        file: 'nested/src/Card.vue',
        message: expect.stringContaining('"secretField"'),
      }),
    ]);

    const noMapperOnly = await runTypecheckFailure(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.nomapper.json',
      '--unread-fields-only',
    ]);
    expect(noMapperOnly.exitCode).toBe(1);
    expect(noMapperOnly.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const noPlugin = await runTypecheck(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.noplugin.json',
      '--unread-fields-only',
    ]);
    expect(noPlugin.exitCode).toBe(0);
    expect(noPlugin.json.unreadFields.fragmentsAnalyzed).toBe(0);
    expect(noPlugin.json.unreadFields.fragmentsSkipped).toBe(1);
    expect(noPlugin.json.unreadFields.skippedFragments).toEqual([
      expect.objectContaining({
        fragment: 'Card',
        reason: expect.stringContaining('Card$data'),
      }),
    ]);

    const conflict = await runTypecheckFailure(project.root, [
      'typecheck',
      '--no-unread-fields',
      '--unread-fields-only',
    ]);
    expect(conflict.exitCode).toBe(1);
    expect(conflict.json).toEqual({ _tag: 'ConfigError', code: 'FLM2001' });

    const missingConfig = await runTypecheckFailure(project.root, [
      'typecheck',
      '-p',
      'tsconfig.missing.json',
    ]);
    expect(missingConfig.exitCode).toBe(1);
    expect(missingConfig.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });
  }, 60_000);

  it('forces noEmit for allowJs projects, isolates workspace TypeScript resolution, and fails with FLM2016 on Vue projects without @vue/content-mapper', async () => {
    const allowJsProject = await createVueTs7Project({
      'package.json': '{"type":"module"}\n',
      'tsconfig.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowJs: true,
            strict: true,
            skipLibCheck: true,
            types: [],
          },
          include: ['src/**/*.js', 'src/**/*.ts'],
        },
        null,
        2,
      ),
      'tsconfig.lib.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            composite: true,
            declaration: true,
            allowJs: true,
            skipLibCheck: true,
            types: [],
          },
          include: ['src/util.js'],
        },
        null,
        2,
      ),
      'tsconfig.app.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowJs: true,
            strict: true,
            skipLibCheck: true,
            types: [],
          },
          include: ['src/ok.ts'],
          references: [{ path: './tsconfig.lib.json' }],
        },
        null,
        2,
      ),
      'tsconfig.base-true.json': JSON.stringify({ compilerOptions: { noEmit: true } }, null, 2),
      'tsconfig.base-false.json': JSON.stringify({ compilerOptions: { noEmit: false } }, null, 2),
      'tsconfig.multi-extends.json': JSON.stringify(
        {
          extends: ['./tsconfig.base-true.json', './tsconfig.base-false.json'],
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowJs: true,
            strict: true,
            skipLibCheck: true,
            types: [],
          },
          include: ['src/**/*.js', 'src/**/*.ts', 'src/**/*.vue'],
        },
        null,
        2,
      ),
      'examples/Ignored.vue': '<template><div>outside include</div></template>\n',
      'src/util.js': 'export const count = 1;\n',
      'src/ok.ts':
        '// import App from "./App.vue"\nimport { count } from "./util.js";\nexport const total: number = count + 1;\n',
    });

    const allowJsRun = await runTypecheck(allowJsProject.root, ['typecheck', '--no-unread-fields']);
    expect(allowJsRun.exitCode).toBe(0);
    expect(allowJsRun.json.ok).toBe(true);
    expect(allowJsRun.json.tsDiagnostics).toEqual([]);

    const multiExtendsRun = await runTypecheck(allowJsProject.root, [
      'typecheck',
      '-p',
      'tsconfig.multi-extends.json',
      '--no-unread-fields',
    ]);
    expect(multiExtendsRun.exitCode).toBe(0);
    expect(multiExtendsRun.json.ok).toBe(true);
    expect(multiExtendsRun.json.tsDiagnostics).toEqual([]);

    const referencedRun = await runTypecheck(allowJsProject.root, [
      'typecheck',
      '-p',
      'tsconfig.lib.json',
      '-p',
      'tsconfig.app.json',
      '--no-unread-fields',
    ]);
    expect(referencedRun.exitCode).toBe(0);
    expect(referencedRun.json.ok).toBe(true);
    expect(referencedRun.json.tsDiagnostics).toEqual([]);

    const vueNoMapperProject = await createVueTs7Project({
      'package.json': '{"type":"module"}\n',
      'tsconfig.json': JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            types: [],
          },
          include: ['src/**/*.ts', 'src/**/*.vue'],
        },
        null,
        2,
      ),
      'tsconfig.ts-only-include.json': plainTsConfig(['src/**/*.ts']),
      'tsconfig.broad-include.json': plainTsConfig(['unimported']),
      'tsconfig.parent-shared.json': plainTsConfig(['shared/**/*.vue', 'child/ok.ts']),
      'child/tsconfig.exclude-shared.json': JSON.stringify(
        {
          extends: '../tsconfig.parent-shared.json',
          exclude: ['../shared'],
        },
        null,
        2,
      ),
      'shared/Only.vue': '<template><div>excluded</div></template>\n',
      'child/ok.ts': 'export const ok = 1;\n',
      'unimported/Orphan.vue': '<template><div>unimported</div></template>\n',
      'src/App.vue':
        '<script setup lang="ts">\nconst n: number = 1;\n</script>\n<template>{{ n }}</template>\n',
      'src/main.ts': 'import App from "./App.vue";\nexport const root = App;\n',
    });

    const vueNoMapperDefault = await runTypecheckFailure(vueNoMapperProject.root, ['typecheck']);
    expect(vueNoMapperDefault.exitCode).toBe(1);
    expect(vueNoMapperDefault.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const vueNoMapperImport = await runTypecheckFailure(vueNoMapperProject.root, [
      'typecheck',
      '-p',
      'tsconfig.ts-only-include.json',
      '--no-unread-fields',
    ]);
    expect(vueNoMapperImport.exitCode).toBe(1);
    expect(vueNoMapperImport.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const vueNoMapperBroad = await runTypecheckFailure(vueNoMapperProject.root, [
      'typecheck',
      '-p',
      'tsconfig.broad-include.json',
      '--no-unread-fields',
    ]);
    expect(vueNoMapperBroad.exitCode).toBe(1);
    expect(vueNoMapperBroad.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const excludedVueRun = await runTypecheck(vueNoMapperProject.root, [
      'typecheck',
      '-p',
      'child/tsconfig.exclude-shared.json',
      '--no-unread-fields',
    ]);
    expect(excludedVueRun.exitCode).toBe(0);
    expect(excludedVueRun.json.tsDiagnostics).toEqual([]);

    const tmpBase = join(REPO_ROOT, '.tmp');
    const createIsolatedWorkspace = async (
      files: Readonly<Record<string, string>>,
    ): Promise<TempProject> => {
      await mkdir(tmpBase, { recursive: true });
      const root = await mkdtemp(join(tmpBase, 'flm-typecheck-isolated-'));
      const write = async (relPath: string, content: string): Promise<void> => {
        const abs = join(root, relPath);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, content, 'utf8');
      };
      await Promise.all(Object.entries(files).map(([rel, content]) => write(rel, content)));
      const proj: TempProject = {
        root,
        write,
        remove: (relPath) => rm(join(root, relPath), { force: true }),
        dispose: () => rm(root, { recursive: true, force: true }),
      };
      tempProjects.push(proj);
      return proj;
    };

    const ts5Workspace = await createIsolatedWorkspace({
      'package.json': '{"type":"module","devDependencies":{"typescript":"5.8.3"}}\n',
      'pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'node_modules/typescript/package.json': '{"name":"typescript","version":"5.8.3"}\n',
      'tsconfig.json': plainTsConfig(['src/**/*.ts']),
      'src/index.ts': 'export const ok = 1;\n',
    });
    const ts5Result = await runTypecheckFailure(ts5Workspace.root, ['typecheck']);
    expect(ts5Result.exitCode).toBe(1);
    expect(ts5Result.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const ts6Workspace = await createIsolatedWorkspace({
      'package.json': '{"type":"module","devDependencies":{"typescript":"6.0.3"}}\n',
      'pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'node_modules/typescript/package.json': '{"name":"typescript","version":"6.0.3"}\n',
      'tsconfig.json': plainTsConfig(['src/**/*.ts']),
      'src/index.ts': 'export const ok = 1;\n',
    });
    const ts6Result = await runTypecheckFailure(ts6Workspace.root, ['typecheck']);
    expect(ts6Result.exitCode).toBe(1);
    expect(ts6Result.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const noTsWorkspace = await createIsolatedWorkspace({
      'package.json': '{"type":"module"}\n',
      'tsconfig.json': plainTsConfig(['src/**/*.ts']),
      'src/index.ts': 'export const ok = 1;\n',
    });
    const noTsResult = await runTypecheckFailure(noTsWorkspace.root, ['typecheck']);
    expect(noTsResult.exitCode).toBe(1);
    expect(noTsResult.json).toEqual({ _tag: 'TypeScriptUnavailable', code: 'FLM2016' });

    const nestedStandaloneRoot = await createVueTs7Project({
      'package.json': '{"private":true}\n',
      'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
      'packages/app/package.json': '{"name":"app"}\n',
      'packages/app/examples/standalone/package.json': '{"name":"standalone","type":"module"}\n',
      'packages/app/examples/standalone/tsconfig.json': plainTsConfig(['src/**/*.ts']),
      'packages/app/examples/standalone/src/index.ts': 'export const ok = 1;\n',
    });
    const nestedStandaloneResult = await runTypecheckFailure(
      join(nestedStandaloneRoot.root, 'packages/app/examples/standalone'),
      ['typecheck'],
    );
    expect(nestedStandaloneResult.exitCode).toBe(1);
    expect(nestedStandaloneResult.json).toEqual({
      _tag: 'TypeScriptUnavailable',
      code: 'FLM2016',
    });
  }, 60_000);

  it('recognizes $flamme-imported .flamme/artifacts $data prop reads in SFCs and helpers without false-positive FLM1079 warnings', async () => {
    const project = await createVueTs7Project({
      'package.json': '{"type":"module"}\n',
      'schema.graphql': SCHEMA,
      'flamme.config.ts': BASE_FLAMME_CONFIG,
      'tsconfig.json': JSON.stringify(
        {
          extends: join(REPO_ROOT, 'tsconfig.base.json'),
          compilerOptions: {
            lib: ['ES2023', 'DOM', 'DOM.Iterable'],
            noEmit: true,
            skipLibCheck: true,
            types: [],
            paths: {
              $flamme: ['./.flamme/index.d.ts'],
              '@flamme-graphql/vue': [join(REPO_ROOT, 'packages/vue/src/index.ts')],
              '@flamme-graphql/runtime': [join(REPO_ROOT, 'packages/runtime/src/index.ts')],
            },
          },
          contentMappers: [
            {
              package: '@vue/content-mapper',
              extensions: ['.vue'],
              options: {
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
          include: ['src/**/*.ts', 'src/**/*.vue', 'src/**/*.gql', '.flamme/**/*.d.ts'],
        },
        null,
        2,
      ),
      '.flamme/artifacts/FlammePropCard.d.ts': `export type FlammePropCard$data = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly secretField: string;
};
`,
      '.flamme/artifacts/FlammeHelperCard.d.ts': `export type FlammeHelperCard$data = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly unusedNote: string;
};
`,
      '.flamme/artifacts/KeyOnlyCard.d.ts': `export type KeyOnlyCard$data = {
  readonly id: string;
};
`,
      '.flamme/index.d.ts': `export type { FlammePropCard$data } from './artifacts/FlammePropCard.js';
export type { FlammeHelperCard$data } from './artifacts/FlammeHelperCard.js';
export type { KeyOnlyCard$data } from './artifacts/KeyOnlyCard.js';
`,
      'src/flamme-helper.ts': `import type { FlammeHelperCard$data } from '$flamme';
export function formatCard(card: FlammeHelperCard$data): string {
  return card.name + ': ' + card.title;
}
`,
      'src/FlammePropCard.vue': `<fragment lang="graphql">
fragment FlammePropCard on Species {
  id
  name
  title
  secretField
}
</fragment>
<script setup lang="ts">
import type { FlammePropCard$data } from '$flamme';
const props = defineProps<{ readonly item: FlammePropCard$data }>();
const { title } = props.item;
</script>
<template><p>{{ props.item.name }} - {{ title }}</p></template>
`,
      'src/FlammeHelperCard.vue': `<fragment lang="graphql">
fragment FlammeHelperCard on Species {
  id
  name
  title
  unusedNote
}
</fragment>
<script setup lang="ts">
import type { FlammeHelperCard$data } from '$flamme';
import { formatCard } from './flamme-helper.js';
const props = defineProps<{ readonly item: FlammeHelperCard$data }>();
const label = formatCard(props.item);
</script>
<template><p>{{ label }}</p></template>
`,
      'src/KeyOnlyCard.vue': `<fragment lang="graphql">
fragment KeyOnlyCard on Species {
  id
}
</fragment>
<script setup lang="ts">
import type { KeyOnlyCard$data } from '$flamme';
defineProps<{ readonly item: KeyOnlyCard$data }>();
</script>
<template><span /></template>
`,
      'src/Root.gql': `query FlammeRoot {
  species(id: 1) {
    ...FlammePropCard
    ...FlammeHelperCard
    ...KeyOnlyCard
  }
}
`,
    });

    const unreadOnly = await runTypecheck(project.root, ['typecheck', '--unread-fields-only']);
    expect(unreadOnly.exitCode).toBe(0);
    expect(unreadOnly.json.unreadFields.fragmentsAnalyzed).toBe(3);
    expect(unreadOnly.json.unreadFields.fragmentsSkipped).toBe(0);
    expect(
      unreadOnly.json.diagnostics.map((d) => ({
        code: d.code,
        severity: d.severity,
        file: d.file,
        message: d.message,
      })),
    ).toEqual([
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/FlammeHelperCard.vue',
        message: expect.stringContaining('"unusedNote"'),
      }),
      expect.objectContaining({
        code: 'FLM1079',
        severity: 'warning',
        file: 'src/FlammePropCard.vue',
        message: expect.stringContaining('"secretField"'),
      }),
    ]);

    const includeKeys = await runTypecheck(project.root, [
      'typecheck',
      '--unread-fields-only',
      '--include-keys',
    ]);
    expect(includeKeys.exitCode).toBe(0);
    expect(includeKeys.json.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'FLM1080',
        severity: 'info',
        file: 'src/FlammePropCard.vue',
        message: expect.stringContaining('"id"'),
      }),
    );
    expect(includeKeys.json.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'FLM1080',
        severity: 'info',
        file: 'src/KeyOnlyCard.vue',
        message: expect.stringContaining('"id"'),
      }),
    );
  }, 60_000);
});
