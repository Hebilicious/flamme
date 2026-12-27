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

async function runCliJson(
  cwd: string,
  argv: readonly string[],
): Promise<{ readonly exitCode: number; readonly json: unknown; readonly stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const exitCode = await run(argv, {
    cwd,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  const parsed: unknown = JSON.parse(stdout.join('\n'));
  return {
    exitCode,
    json: parsed,
    stderr: stderr.join('\n'),
  };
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

function asTypecheckOutput(value: unknown): ProjectTypecheckOutput {
  if (!isTypecheckOutput(value)) {
    throw new Error(`Expected ProjectTypecheckOutput, received: ${JSON.stringify(value)}`);
  }
  return value;
}

function asTaggedFailure(value: unknown): { readonly _tag: string; readonly code: string } {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Expected failure object, received: ${JSON.stringify(value)}`);
  }
  const tag: unknown = Reflect.get(value, '_tag');
  const code: unknown = Reflect.get(value, 'code');
  if (typeof tag !== 'string' || typeof code !== 'string') {
    throw new Error(`Expected failure with _tag and code, received: ${JSON.stringify(value)}`);
  }
  return { _tag: tag, code };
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
      'src/ChildCard.vue': `<fragment lang="graphql">
fragment ChildCard on Species {
  name
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(ChildCard) });
const { data } = useFragment(() => props.item, ChildCard);
</script>
<template><span>{{ data?.name }}</span></template>
`,
      'src/DirectUnread.vue': `<fragment lang="graphql">
fragment DirectUnread on Species {
  id
  name
  secretField
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(DirectUnread) });
const { data } = useFragment(() => props.item, DirectUnread);
</script>
<template><p>{{ data?.name }}</p></template>
`,
      'src/ProvideEscape.vue': `<fragment lang="graphql">
fragment ProvideEscape on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { provide } from 'vue';
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(ProvideEscape) });
const { data } = useFragment(() => props.item, ProvideEscape);
provide('species-data', data);
</script>
<template><div>ok</div></template>
`,
      'src/DefineExposeEscape.vue': `<fragment lang="graphql">
fragment DefineExposeEscape on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(DefineExposeEscape) });
const { data } = useFragment(() => props.item, DefineExposeEscape);
defineExpose({ data });
</script>
<template><div>ok</div></template>
`,
      'src/RefComposableEscape.vue': `<fragment lang="graphql">
fragment RefComposableEscape on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import { useStats } from './helper.js';
const props = defineProps({ item: fragmentProp(RefComposableEscape) });
const { data } = useFragment(() => props.item, RefComposableEscape);
useStats(data);
</script>
<template><div>ok</div></template>
`,
      'src/PiniaAndAssign.vue': `<fragment lang="graphql">
fragment PiniaAndAssign on Species {
  name
  title
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import { store } from './helper.js';
const props = defineProps({ item: fragmentProp(PiniaAndAssign) });
const { data } = useFragment(() => props.item, PiniaAndAssign);
store.selected = data.value;
</script>
<template><div>ok</div></template>
`,
      'src/ExplicitArrowReturn.vue': `<fragment lang="graphql">
fragment ExplicitArrowReturn on Species {
  title
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(ExplicitArrowReturn) });
const { data } = useFragment(() => props.item, ExplicitArrowReturn);
const getSummary = (): { readonly title: string } | null => data.value;
void getSummary;
</script>
<template><div>ok</div></template>
`,
      'src/GenericSink.vue': `<fragment lang="graphql">
fragment GenericSink on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import GenericTable from './GenericTable.vue';
const props = defineProps({ item: fragmentProp(GenericSink) });
const { data } = useFragment(() => props.item, GenericSink);
</script>
<template><GenericTable :row="data" /></template>
`,
      'src/GetterClosure.vue': `<fragment lang="graphql">
fragment GetterClosure on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import { useStats } from './helper.js';
const props = defineProps({ item: fragmentProp(GetterClosure) });
const { data } = useFragment(() => props.item, GetterClosure);
useStats(() => data.value);
</script>
<template><div>ok</div></template>
`,
      'src/CrossFileHelper.vue': `<fragment lang="graphql">
fragment CrossFileHelper on Species {
  name
  title
  unusedNote
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import { formatSpecies } from './helper.js';
const props = defineProps({ item: fragmentProp(CrossFileHelper) });
const { data } = useFragment(() => props.item, CrossFileHelper);
const label = formatSpecies(data.value);
</script>
<template><p>{{ label }}</p></template>
`,
      'src/DirectiveEscape.vue': `<fragment lang="graphql">
fragment DirectiveEscape on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(DirectiveEscape) });
const { data } = useFragment(() => props.item, DirectiveEscape);
const vHighlight = { mounted: (_el: HTMLElement, _binding: { readonly value: unknown }) => {} };
</script>
<template><div v-highlight="data">ok</div></template>
`,
      'src/ScopedSlotEscape.vue': `<fragment lang="graphql">
fragment ScopedSlotEscape on Species {
  name
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(ScopedSlotEscape) });
const { data } = useFragment(() => props.item, ScopedSlotEscape);
</script>
<template><slot :item="data" /></template>
`,
      'src/SpreadEscape.vue': `<fragment lang="graphql">
fragment SpreadEscape on Species {
  name
  title
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(SpreadEscape) });
const { data } = useFragment(() => props.item, SpreadEscape);
const copy = data.value ? { ...data.value } : {};
void copy;
</script>
<template><div>ok</div></template>
`,
      'src/VBindEscape.vue': `<fragment lang="graphql">
fragment VBindEscape on Species {
  name
  title
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(VBindEscape) });
const { data } = useFragment(() => props.item, VBindEscape);
</script>
<template><div v-bind="data ?? {}" /></template>
`,
      'src/PartialForwarding.vue': `<fragment lang="graphql">
fragment PartialForwarding on Species {
  title
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import { renderSummary } from './helper.js';
const props = defineProps({ item: fragmentProp(PartialForwarding) });
const { data } = useFragment(() => props.item, PartialForwarding);
const text = renderSummary(data.value);
</script>
<template><p>{{ text }}</p></template>
`,
      'src/MaskedKeyForwarding.vue': `<fragment lang="graphql">
fragment MaskedKeyForwarding on Species {
  parentOnlyUnused
  ...ChildCard
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import ChildCard from './ChildCard.vue';
const props = defineProps({ item: fragmentProp(MaskedKeyForwarding) });
const { data } = useFragment(() => props.item, MaskedKeyForwarding);
</script>
<template><ChildCard v-if="data" :item="data" /></template>
`,
      'src/DeferLoading.vue': `<fragment lang="graphql">
fragment DeferLoading on Species @loading {
  name
  deferredSummary
}
</fragment>
<script setup lang="ts">
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(DeferLoading) });
const { data } = useFragment(() => props.item, DeferLoading);
const loading = isPending(data.value);
</script>
<template><p v-if="!loading && data">{{ data.name }}</p></template>
`,
      'src/Suppressed.vue': `<fragment lang="graphql">
fragment Suppressed on Species {
  # flamme-ignore-next-line FLM1079 -- unused suppression on read field
  name
  # flamme-ignore-next-line FLM1079 -- intentional dynamic consumer
  flavor
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(Suppressed) });
const { data } = useFragment(() => props.item, Suppressed);
</script>
<template><p>{{ data?.name }}</p></template>
`,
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

    const defaultRaw = await runCliJson(project.root, ['typecheck']);
    const defaultRun = { ...defaultRaw, json: asTypecheckOutput(defaultRaw.json) };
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

    const strictRaw = await runCliJson(project.root, ['typecheck', '--fail-on', 'warning']);
    const strictRun = { ...strictRaw, json: asTypecheckOutput(strictRaw.json) };
    expect(strictRun.exitCode).toBe(1);
    expect(strictRun.json.ok).toBe(false);

    const includeKeysRaw = await runCliJson(project.root, ['typecheck', '--include-keys']);
    const includeKeysRun = { ...includeKeysRaw, json: asTypecheckOutput(includeKeysRaw.json) };
    expect(includeKeysRun.exitCode).toBe(0);
    expect(includeKeysRun.json.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'FLM1080',
        severity: 'info',
        file: 'src/DirectUnread.vue',
        message: expect.stringContaining('"id"'),
      }),
    );

    const noUnreadRaw = await runCliJson(project.root, ['typecheck', '--no-unread-fields']);
    const noUnreadRun = { ...noUnreadRaw, json: asTypecheckOutput(noUnreadRaw.json) };
    expect(noUnreadRun.exitCode).toBe(0);
    expect(noUnreadRun.json.diagnostics).toEqual([]);
    expect(noUnreadRun.json.unreadFields.skipped).toBe(true);

    const unreadOnlyRaw = await runCliJson(project.root, ['typecheck', '--unread-fields-only']);
    const unreadOnlyRun = { ...unreadOnlyRaw, json: asTypecheckOutput(unreadOnlyRaw.json) };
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

      const parityRaw = await runCliJson(project.root, ['typecheck', '--no-unread-fields']);
      const parityRun = { ...parityRaw, json: asTypecheckOutput(parityRaw.json) };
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
      'tsconfig.app.json': JSON.stringify(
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
          include: ['src/**/*.ts'],
        },
        null,
        2,
      ),
      'tsconfig.node.json': JSON.stringify(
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
          include: ['scripts/**/*.ts'],
        },
        null,
        2,
      ),
      'tsconfig.shared.json': JSON.stringify(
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
          include: ['scripts/**/*.ts'],
        },
        null,
        2,
      ),
      'src/app.ts': 'export const ok = 1;\n',
      'scripts/build.ts': 'export const bad: number = "oops";\n',
      'nested/schema.graphql': SCHEMA,
      'nested/flamme.config.ts': BASE_FLAMME_CONFIG,
      'nested/tsconfig.json': BASE_TSCONFIG,
      'nested/tsconfig.nomapper.json': JSON.stringify(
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
          include: ['src/**/*.ts'],
        },
        null,
        2,
      ),
      'nested/tsconfig.noplugin.json': JSON.stringify(
        {
          extends: join(REPO_ROOT, 'tsconfig.base.json'),
          compilerOptions: {
            lib: ['ES2023', 'DOM', 'DOM.Iterable'],
            noEmit: true,
            skipLibCheck: true,
            types: [],
          },
          contentMappers: [
            {
              package: '@vue/content-mapper',
              extensions: ['.vue'],
            },
          ],
          include: ['src/**/*.vue'],
        },
        null,
        2,
      ),
      'nested/src/Card.vue': `<fragment lang="graphql">
fragment Card on Species {
  name
  secretField
}
</fragment>
<script setup lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
const props = defineProps({ item: fragmentProp(Card) });
const { data } = useFragment(() => props.item, Card);
</script>
<template><p>{{ data?.name }}</p></template>
`,
      'nested/src/Root.gql': 'query NestedRoot { species(id: 1) { ...Card } }\n',
    });

    const expandedRaw = await runCliJson(project.root, ['typecheck']);
    const expanded = { ...expandedRaw, json: asTypecheckOutput(expandedRaw.json) };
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

    const ownershipOffOnlyRaw = await runCliJson(project.root, [
      'typecheck',
      '--unread-fields-only',
    ]);
    const ownershipOffOnly = {
      ...ownershipOffOnlyRaw,
      json: asTypecheckOutput(ownershipOffOnlyRaw.json),
    };
    expect(ownershipOffOnly.exitCode).toBe(0);
    expect(ownershipOffOnly.json.unreadFields.skipped).toBe(true);
    expect(ownershipOffOnly.json.unreadFields.skipReason).toContain('fragmentOwnership');

    const repeatedProjectsRaw = await runCliJson(project.root, [
      'typecheck',
      '-p',
      'tsconfig.node.json',
      '-p',
      'tsconfig.shared.json',
    ]);
    const repeatedProjects = {
      ...repeatedProjectsRaw,
      json: asTypecheckOutput(repeatedProjectsRaw.json),
    };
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

    const scopedRaw = await runCliJson(project.root, ['typecheck', '-p', 'tsconfig.app.json']);
    const scoped = { ...scopedRaw, json: asTypecheckOutput(scopedRaw.json) };
    expect(scoped.exitCode).toBe(0);
    expect(scoped.json.projects).toEqual(['tsconfig.app.json']);
    expect(scoped.json.tsDiagnostics).toEqual([]);

    const parentConfigRaw = await runCliJson(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.json',
    ]);
    const parentConfig = { ...parentConfigRaw, json: asTypecheckOutput(parentConfigRaw.json) };
    expect(parentConfig.exitCode).toBe(0);
    expect(parentConfig.json.unreadFields.fragmentsAnalyzed).toBe(1);
    expect(parentConfig.json.diagnostics).toEqual([
      expect.objectContaining({
        code: 'FLM1079',
        file: 'nested/src/Card.vue',
        message: expect.stringContaining('"secretField"'),
      }),
    ]);

    const noMapperOnlyRaw = await runCliJson(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.nomapper.json',
      '--unread-fields-only',
    ]);
    const noMapperOnly = { ...noMapperOnlyRaw, json: asTaggedFailure(noMapperOnlyRaw.json) };
    expect(noMapperOnly.exitCode).toBe(1);
    expect(noMapperOnly.json._tag).toBe('TypeScriptUnavailable');
    expect(noMapperOnly.json.code).toBe('FLM2016');

    const noPluginRaw = await runCliJson(project.root, [
      'typecheck',
      '--config',
      'nested/flamme.config.ts',
      '-p',
      'nested/tsconfig.noplugin.json',
      '--unread-fields-only',
    ]);
    const noPlugin = { ...noPluginRaw, json: asTypecheckOutput(noPluginRaw.json) };
    expect(noPlugin.exitCode).toBe(0);
    expect(noPlugin.json.unreadFields.fragmentsAnalyzed).toBe(0);
    expect(noPlugin.json.unreadFields.fragmentsSkipped).toBe(1);
    expect(noPlugin.json.unreadFields.skippedFragments).toEqual([
      expect.objectContaining({
        fragment: 'Card',
        reason: expect.stringContaining('Card$data'),
      }),
    ]);

    const conflictRaw = await runCliJson(project.root, [
      'typecheck',
      '--no-unread-fields',
      '--unread-fields-only',
    ]);
    const conflict = { ...conflictRaw, json: asTaggedFailure(conflictRaw.json) };
    expect(conflict.exitCode).toBe(1);
    expect(conflict.json._tag).toBe('ConfigError');
    expect(conflict.json.code).toBe('FLM2001');

    const missingConfigRaw = await runCliJson(project.root, [
      'typecheck',
      '-p',
      'tsconfig.missing.json',
    ]);
    const missingConfig = { ...missingConfigRaw, json: asTaggedFailure(missingConfigRaw.json) };
    expect(missingConfig.exitCode).toBe(1);
    expect(missingConfig.json._tag).toBe('TypeScriptUnavailable');
    expect(missingConfig.json.code).toBe('FLM2016');
  }, 60_000);
});
