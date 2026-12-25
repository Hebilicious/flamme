/**
 * Synthetic precision/recall stress suite for the FLM-191 prototype.
 *
 * Creates a self-contained temporary Flamme + Vue + TypeScript 7.1 project under `.tmp/`
 * (removed after the run) covering edge cases absent or rare in the workspace apps:
 * - object spreads (`{ ...data }`) and Vue `v-bind="data"`
 * - aliased fields (`displayTitle: title`)
 * - inline fragments (`... on Dog { ... }`) and explicit `__typename`
 * - `@defer` and `@loading` unread fields
 * - structural child forwarding paired with an extra dead field
 * - masked `$key` forwarding paired with a dead field
 * - template-only reads and computed wrappers
 * - known hard limits: dynamic indexing `obj[dynamicKey]`, type-only `Frag$data['x']`,
 *   and dead whole nested subtrees (`nested { a b }`)
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeProjectFragments,
  type AnalysisVariant,
  type ProjectAnalysisReport,
} from './analyzer.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Expected verdict for one synthetic stress case. */
export interface StressExpectation {
  readonly id: string;
  readonly fragment: string;
  readonly fieldPath: string;
  readonly category: string;
  readonly groundTruth: 'unread' | 'read' | 'cache-key';
  readonly note: string;
}

/** Observed stress-suite result across one variant. */
export interface StressSuiteResult {
  readonly variant: AnalysisVariant;
  readonly report: ProjectAnalysisReport;
  readonly checks: readonly {
    readonly expectation: StressExpectation;
    readonly reported: boolean;
    readonly resolution: string;
    readonly outcome: 'TP' | 'TN' | 'FP' | 'FN';
  }[];
  readonly tp: number;
  readonly tn: number;
  readonly fp: number;
  readonly fn: number;
}

const SCHEMA_SDL = `
type Query {
  article(id: ID!): Article
  pet(id: ID!): Pet
}

type Article {
  id: ID!
  title: String!
  subtitle: String!
  body: String!
  author: Author!
  metrics: Metrics!
}

type Author {
  id: ID!
  name: String!
  bio: String!
}

type Metrics {
  views: Int!
  likes: Int!
}

union Pet = Dog | Cat

type Dog {
  id: ID!
  name: String!
  barkVolume: Int!
  breed: String!
}

type Cat {
  id: ID!
  name: String!
  lives: Int!
}
`;

const STRESS_FILES: Readonly<Record<string, string>> = {
  'schema.graphql': SCHEMA_SDL,
  'flamme.config.ts': `
export default {
  schemaPath: './schema.graphql',
  include: ['src/**/*.{gql,graphql,vue}'],
  runtimeDir: '.flamme',
};
`,
  'tsconfig.json': JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        lib: ['ES2023', 'DOM', 'DOM.Iterable'],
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
      include: ['schema.graphql', 'src/**/*.gql', 'src/**/*.vue', 'src/**/*.ts'],
    },
    null,
    2,
  ),
  'src/components/SpreadCard.vue': `
<fragment lang="graphql">
fragment SpreadCard on Article {
  title
  subtitle
}
</fragment>
<script setup lang="ts">
import { computed } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly article: SpreadCard$key }>();
const { data } = useFragment(() => props.article, SpreadCard);
const cloned = computed(() => (data.value ? { ...data.value } : null));
</script>
<template><div>{{ cloned }}</div></template>
`,
  'src/components/VBindTarget.vue': `
<script setup lang="ts">
defineProps<{ readonly title: string; readonly subtitle: string }>();
</script>
<template><div>{{ title }} {{ subtitle }}</div></template>
`,
  'src/components/VBindCard.vue': `
<fragment lang="graphql">
fragment VBindCard on Article {
  title
  subtitle
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import VBindTarget from './VBindTarget.vue';
const props = defineProps<{ readonly article: VBindCard$key }>();
const { data } = useFragment(() => props.article, VBindCard);
</script>
<template><VBindTarget v-if="data" v-bind="data" /></template>
`,
  'src/components/AliasCard.vue': `
<fragment lang="graphql">
fragment AliasCard on Article {
  displayTitle: title
  deadSubtitle: subtitle
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly article: AliasCard$key }>();
const { data } = useFragment(() => props.article, AliasCard);
</script>
<template><h1>{{ data?.displayTitle }}</h1></template>
`,
  'src/components/UnionPet.vue': `
<fragment lang="graphql">
fragment UnionPet on Pet {
  __typename
  ... on Dog {
    name
    barkVolume
    breed
  }
  ... on Cat {
    lives
  }
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly pet: UnionPet$key }>();
const { data } = useFragment(() => props.pet, UnionPet);
</script>
<template>
  <div v-if="data">
    <span v-if="data.__typename === 'Dog'">{{ data.name }} ({{ data.barkVolume }})</span>
    <span v-else>{{ data.lives }}</span>
  </div>
</template>
`,
  'src/components/UnreadTypename.vue': `
<fragment lang="graphql">
fragment UnreadTypename on Article {
  __typename
  id
  title
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly article: UnreadTypename$key }>();
const { data } = useFragment(() => props.article, UnreadTypename);
</script>
<template><h1>{{ data?.title }}</h1></template>
`,
  'src/components/DeferLoadingCard.vue': `
<fragment lang="graphql">
fragment DeferLoadingCard on Article @loading {
  title
  subtitle
  ... @defer(label: "metrics") {
    metrics {
      views
      likes
    }
  }
}
</fragment>
<script setup lang="ts">
import { isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';
const props = defineProps<{ readonly article: DeferLoadingCard$key }>();
const { data } = useFragment(() => props.article, DeferLoadingCard);
const views = computed(() => {
  const v = data.value?.metrics?.views;
  return typeof v === 'number' && !isPending(v) ? v : 0;
});
</script>
<template><div>{{ data?.title }} {{ views }}</div></template>
`,
  'src/components/AuthorBadge.vue': `
<script setup lang="ts">
defineProps<{ readonly author: { readonly name: string } }>();
</script>
<template><span>{{ author.name }}</span></template>
`,
  'src/components/PartialForwardCard.vue': `
<fragment lang="graphql">
fragment PartialForwardCard on Article {
  author {
    name
    bio
  }
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import AuthorBadge from './AuthorBadge.vue';
const props = defineProps<{ readonly article: PartialForwardCard$key }>();
const { data } = useFragment(() => props.article, PartialForwardCard);
</script>
<template><AuthorBadge v-if="data" :author="data.author" /></template>
`,
  'src/components/MaskedChild/MaskedChild.gql': `
fragment MaskedChild on Author {
  name
}
`,
  'src/components/MaskedChild/MaskedChild.vue': `
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import MaskedChild, { type MaskedChild$key } from './MaskedChild.gql';
const props = defineProps<{ readonly author: MaskedChild$key }>();
const { data } = useFragment(() => props.author, MaskedChild);
</script>
<template><span>{{ data?.name }}</span></template>
`,
  'src/components/MaskedParent.vue': `
<fragment lang="graphql">
fragment MaskedParent on Article {
  title
  author {
    bio
    ...MaskedChild
  }
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import MaskedChild from './MaskedChild/MaskedChild.vue';
const props = defineProps<{ readonly article: MaskedParent$key }>();
const { data } = useFragment(() => props.article, MaskedParent);
</script>
<template>
  <article v-if="data">
    <h1>{{ data.title }}</h1>
    <MaskedChild :author="data.author" />
  </article>
</template>
`,
  'src/components/DynamicIndexCard.vue': `
<fragment lang="graphql">
fragment DynamicIndexCard on Article {
  title
  subtitle
}
</fragment>
<script setup lang="ts">
import { computed } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly article: DynamicIndexCard$key; readonly field: 'title' | 'subtitle' }>();
const { data } = useFragment(() => props.article, DynamicIndexCard);
const picked = computed(() => data.value?.[props.field]);
</script>
<template><div>{{ picked }}</div></template>
`,
  'src/components/TypeOnlyRefCard.vue': `
<fragment lang="graphql">
fragment TypeOnlyRefCard on Article {
  title
  subtitle
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
type SubtitleType = TypeOnlyRefCard$data['subtitle'];
const props = defineProps<{ readonly article: TypeOnlyRefCard$key; readonly fallback: SubtitleType }>();
const { data } = useFragment(() => props.article, TypeOnlyRefCard);
</script>
<template><div>{{ data?.title ?? props.fallback }}</div></template>
`,
  'src/components/DeadSubtreeCard.vue': `
<fragment lang="graphql">
fragment DeadSubtreeCard on Article {
  title
  metrics {
    views
    likes
  }
}
</fragment>
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
const props = defineProps<{ readonly article: DeadSubtreeCard$key }>();
const { data } = useFragment(() => props.article, DeadSubtreeCard);
</script>
<template><div>{{ data?.title }}</div></template>
`,
};

const EXPECTATIONS: readonly StressExpectation[] = [
  {
    id: 'spread-title',
    fragment: 'SpreadCard',
    fieldPath: 'title',
    category: 'object-spread',
    groundTruth: 'read',
    note: 'Object spread { ...data.value } escapes all fields',
  },
  {
    id: 'spread-subtitle',
    fragment: 'SpreadCard',
    fieldPath: 'subtitle',
    category: 'object-spread',
    groundTruth: 'read',
    note: 'Object spread { ...data.value } escapes all fields',
  },
  {
    id: 'vbind-title',
    fragment: 'VBindCard',
    fieldPath: 'title',
    category: 'v-bind',
    groundTruth: 'read',
    note: 'Template v-bind="data" forwards all fields to child props',
  },
  {
    id: 'vbind-subtitle',
    fragment: 'VBindCard',
    fieldPath: 'subtitle',
    category: 'v-bind',
    groundTruth: 'read',
    note: 'Template v-bind="data" forwards all fields to child props',
  },
  {
    id: 'alias-read',
    fragment: 'AliasCard',
    fieldPath: 'displayTitle',
    category: 'alias',
    groundTruth: 'read',
    note: 'Aliased field read in template as displayTitle',
  },
  {
    id: 'alias-unread',
    fragment: 'AliasCard',
    fieldPath: 'deadSubtitle',
    category: 'alias',
    groundTruth: 'unread',
    note: 'Aliased field never read anywhere',
  },
  {
    id: 'union-typename',
    fragment: 'UnionPet',
    fieldPath: '__typename',
    category: 'inline-fragment',
    groundTruth: 'read',
    note: '__typename read for union narrowing',
  },
  {
    id: 'union-dog-bark',
    fragment: 'UnionPet',
    fieldPath: 'barkVolume',
    category: 'inline-fragment',
    groundTruth: 'read',
    note: 'Inline fragment field read in template',
  },
  {
    id: 'union-dog-breed-dead',
    fragment: 'UnionPet',
    fieldPath: 'breed',
    category: 'inline-fragment',
    groundTruth: 'unread',
    note: 'Inline fragment field never read',
  },
  {
    id: 'unread-typename',
    fragment: 'UnreadTypename',
    fieldPath: '__typename',
    category: 'typename-key',
    groundTruth: 'cache-key',
    note: 'Explicit __typename never read',
  },
  {
    id: 'unread-id',
    fragment: 'UnreadTypename',
    fieldPath: 'id',
    category: 'typename-key',
    groundTruth: 'cache-key',
    note: 'Explicit cache key id never read',
  },
  {
    id: 'defer-loading-dead-subtitle',
    fragment: 'DeferLoadingCard',
    fieldPath: 'subtitle',
    category: 'defer-loading',
    groundTruth: 'unread',
    note: '@loading field never read',
  },
  {
    id: 'defer-loading-read-views',
    fragment: 'DeferLoadingCard',
    fieldPath: 'metrics.views',
    category: 'defer-loading',
    groundTruth: 'read',
    note: '@defer field read via computed wrapper',
  },
  {
    id: 'defer-loading-dead-likes',
    fragment: 'DeferLoadingCard',
    fieldPath: 'metrics.likes',
    category: 'defer-loading',
    groundTruth: 'unread',
    note: '@defer field never read',
  },
  {
    id: 'partial-forward-name',
    fragment: 'PartialForwardCard',
    fieldPath: 'author.name',
    category: 'structural-forwarding',
    groundTruth: 'read',
    note: 'Forwarded structurally to AuthorBadge({ name })',
  },
  {
    id: 'partial-forward-bio-dead',
    fragment: 'PartialForwardCard',
    fieldPath: 'author.bio',
    category: 'structural-forwarding',
    groundTruth: 'unread',
    note: 'NOT demanded by AuthorBadge({ name }); genuinely unread despite forwarding author!',
  },
  {
    id: 'masked-parent-bio-dead',
    fragment: 'MaskedParent',
    fieldPath: 'author.bio',
    category: 'masked-forwarding',
    groundTruth: 'unread',
    note: 'Passed to MaskedChild($key), which only demands " $fragments", so bio is unread',
  },
  {
    id: 'dynamic-index-title',
    fragment: 'DynamicIndexCard',
    fieldPath: 'title',
    category: 'dynamic-indexing',
    groundTruth: 'read',
    note: 'Hard limit test: dynamic bracket access data.value?.[props.field]',
  },
  {
    id: 'type-only-subtitle',
    fragment: 'TypeOnlyRefCard',
    fieldPath: 'subtitle',
    category: 'type-only-ref',
    groundTruth: 'unread',
    note: 'Hard limit test: referenced only in type alias TypeOnlyRefCard$data["subtitle"]',
  },
  {
    id: 'dead-subtree-root',
    fragment: 'DeadSubtreeCard',
    fieldPath: 'metrics',
    category: 'dead-subtree',
    groundTruth: 'unread',
    note: 'Entire nested object metrics { views likes } is unread',
  },
];

async function createTempProject(): Promise<string> {
  const tmpBase = join(REPO_ROOT, '.tmp');
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, 'flm-191-stress-'));

  await Promise.all(
    Object.entries(STRESS_FILES).map(async ([rel, content]) => {
      const target = join(root, rel);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content.trimStart(), 'utf8');
    }),
  );

  await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
  await Promise.all([
    symlink(
      join(REPO_ROOT, 'packages/content-mapper'),
      join(root, 'node_modules/@flamme-graphql/content-mapper'),
    ),
    symlink(
      join(REPO_ROOT, 'packages/runtime'),
      join(root, 'node_modules/@flamme-graphql/runtime'),
    ),
    symlink(join(REPO_ROOT, 'packages/vue'), join(root, 'node_modules/@flamme-graphql/vue')),
    symlink(join(REPO_ROOT, 'packages/core'), join(root, 'node_modules/@flamme-graphql/core')),
    symlink(join(REPO_ROOT, 'node_modules/vue'), join(root, 'node_modules/vue')),
    symlink(join(REPO_ROOT, 'node_modules/@vue'), join(root, 'node_modules/@vue')),
    symlink(join(REPO_ROOT, 'node_modules/typescript'), join(root, 'node_modules/typescript')),
  ]);

  return root;
}

/** Runs the synthetic stress suite across `variants` and removes its `.tmp/` fixture afterward. */
export async function runStressSuite(
  variants: readonly AnalysisVariant[],
): Promise<readonly StressSuiteResult[]> {
  const projectDir = await createTempProject();
  try {
    return await Promise.all(
      variants.map(async (variant) => {
        const report = await analyzeProjectFragments(projectDir, variant);
        const byKey = new Map(
          report.allFields.map((field) => [`${field.fragment}.${field.path}`, field]),
        );
        let tp = 0;
        let tn = 0;
        let fp = 0;
        let fn = 0;
        const checks = EXPECTATIONS.map((expectation) => {
          const key = `${expectation.fragment}.${expectation.fieldPath}`;
          const field = byKey.get(key);
          const reported = field?.resolution === 'unread';
          const expectedUnread =
            expectation.groundTruth === 'unread' ||
            (expectation.groundTruth === 'cache-key' && variant !== 'escape-aware-nonkey');
          let outcome: 'TP' | 'TN' | 'FP' | 'FN';
          if (expectedUnread && reported) {
            outcome = 'TP';
            tp += 1;
          } else if (!expectedUnread && !reported) {
            outcome = 'TN';
            tn += 1;
          } else if (!expectedUnread && reported) {
            outcome = 'FP';
            fp += 1;
          } else {
            outcome = 'FN';
            fn += 1;
          }
          return {
            expectation,
            reported,
            resolution: field?.resolution ?? '<missing>',
            outcome,
          };
        });
        return { variant, report, checks, tp, tn, fp, fn };
      }),
    );
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
}
