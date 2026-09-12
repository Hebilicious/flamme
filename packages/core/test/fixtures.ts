/**
 * Shared test fixtures: the PoC documents of `research/pokedex-example-spec.md`
 * section C, written into a temporary project directory, plus small projects for
 * the extraction surfaces and the diagnostic cases.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';

/** The PoC fixture schema, taken verbatim from the example app's SDL. */
export const SCHEMA_PATH = fileURLToPath(
  new URL('../../../apps/pokedex/server/schema.graphql', import.meta.url),
);

/** Reads the fixture schema from the example app (read-only; core never edits it). */
export async function readFixtureSchema(): Promise<string> {
  return readFile(SCHEMA_PATH, 'utf8');
}

/** `src/routes/[[id]]/+page.gql` — the PoC page query (`research/pokedex-example-spec.md` C.1). */
export const INFO_QUERY = `query Info($id: Int! = 1) @loading {
\tspecies(id: $id, delay: 500) {
\t\tid
\t\tpokedexNumber
\t\tname
\t\tflavor_text
\t\tfavorite
\t\t...SpriteInfo
\t\tevolution_chain {
\t\t\tid
\t\t\t...SpeciesPreview
\t\t}
\t\tmoves(first: 1) @paginate(mode: SinglePage) {
\t\t\tedges @loading(count: 1) {
\t\t\t\tnode {
\t\t\t\t\t...MoveDisplay @mask_enable
\t\t\t\t}
\t\t\t}
\t\t\tpageInfo {
\t\t\t\thasNextPage
\t\t\t\thasPreviousPage
\t\t\t}
\t\t}
\t}
}
`;

/** `src/routes/+layout.gql` — the PoC favourites query (C.2). */
export const FAVORITES_QUERY = `query Favorites @loading {
\tfavorites @list(name: "FavoriteSpecies") {
\t\tid
\t\t...FavoritePreview
\t}
}
`;

/** The PoC mutation (C.3), declared inline through a `graphql()` tag in the Vue port. */
export const TOGGLE_FAVORITE_MUTATION = `mutation ToggleFavorite($id: Int!) {
\ttoggleFavorite(id: $id) {
\t\tspecies {
\t\t\tid
\t\t\tfavorite
\t\t\t...FavoriteSpecies_toggle
\t\t}
\t}
}
`;

/** `fragment SpriteInfo on Species @loading` (C.6 + the final branches' `@loading`). */
export const SPRITE_INFO_FRAGMENT = `fragment SpriteInfo on Species @loading {
\tname
\tsprites {
\t\tfront
\t}
}
`;

/** `fragment SpeciesPreview on Species @loading`. */
export const SPECIES_PREVIEW_FRAGMENT = `fragment SpeciesPreview on Species @loading {
\tname
\tid
\tpokedexNumber
\t...SpriteInfo
}
`;

/** `fragment MoveDisplay on SpeciesMove @loading`. */
export const MOVE_DISPLAY_FRAGMENT = `fragment MoveDisplay on SpeciesMove @loading {
\tlearned_at
\tmethod
\tmove {
\t\tname
\t\taccuracy
\t\tpower
\t\tpp
\t\ttype
\t}
}
`;

/** `fragment FavoritePreview on Species @loading`. */
export const FAVORITE_PREVIEW_FRAGMENT = `fragment FavoritePreview on Species @loading {
\tid
\tpokedexNumber
\tname
\tsprites {
\t\tfront
\t}
}
`;

/** The PoC config, verbatim from `spec/spec.md` §4.1. */
export const POC_CONFIG = `import { defineConfig } from '@houdini-vue/core'

export default defineConfig({
  schemaPath: './server/schema.graphql',
  url: '/graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  exclude: ['server/schema.graphql'],
  types: {
    SpeciesMove: { keys: ['name'] },
  },
})
`;

function componentWithTag(name: string, document: string): string {
  return `<script setup lang="ts">
import { graphql } from '$houdini-vue'
import { ${name} } from '$houdini-vue'

const document = graphql\`${document}\`
</script>

<template>
  <div>{{ document.name }}</div>
</template>
`;
}

/** A temporary project directory, disposed by `dispose`. */
export interface FixtureProject {
  /** Absolute project root. */
  readonly root: string;
  /** Removes the directory. */
  dispose(): Promise<void>;
}

/** Writes `files` (posix relative path → text) into a fresh temporary directory. */
export async function createFixtureProject(
  files: Readonly<Record<string, string>>,
  prefix = 'houdini-vue-fixture-',
): Promise<FixtureProject> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await Promise.all(
    Object.entries(files).map(async ([relative, content]) => {
      const absolute = join(root, relative);
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, content, 'utf8');
    }),
  );
  return {
    root,
    dispose: async (): Promise<void> => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** Writes the PoC project (config + schema + the seven documents) and resolves its config. */
export async function createPocProject(): Promise<FixtureProject & { config: ResolvedConfig }> {
  const project = await createFixtureProject({
    'houdini-vue.config.ts': POC_CONFIG,
    'server/schema.graphql': await readFixtureSchema(),
    'src/routes/[[id]]/+page.gql': INFO_QUERY,
    'src/routes/+layout.gql': FAVORITES_QUERY,
    'src/mutations/ToggleFavorite.ts': `import { graphql } from '$houdini-vue'\n\nexport const ToggleFavorite = graphql\`${TOGGLE_FAVORITE_MUTATION}\`\n`,
    'src/components/Sprite.vue': componentWithTag('SpriteInfo', SPRITE_INFO_FRAGMENT),
    'src/components/SpeciesPreview.vue': componentWithTag(
      'SpeciesPreview',
      SPECIES_PREVIEW_FRAGMENT,
    ),
    'src/components/MoveDisplay.vue': componentWithTag('MoveDisplay', MOVE_DISPLAY_FRAGMENT),
    'src/components/FavoritePreview.vue': `<script setup lang="ts">
import { FavoritePreview } from '$houdini-vue'

const fragment = FavoritePreview
</script>

<gql>
${FAVORITE_PREVIEW_FRAGMENT}</gql>

<template>
  <div>{{ fragment.name }}</div>
</template>
`,
  });
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      url: '/graphql',
      include: ['src/**/*.{vue,ts,graphql,gql}'],
      exclude: ['server/schema.graphql'],
      types: { SpeciesMove: { keys: ['name'] } },
    },
    project.root,
  );
  return { ...project, config };
}

/** A project that exercises every extraction surface plus the import diagnostics. */
export async function createSurfaceProject(): Promise<
  FixtureProject & { config: ResolvedConfig }
> {
  const project = await createFixtureProject({
    'server/schema.graphql': await readFixtureSchema(),
    'src/routes/+page.gql': INFO_QUERY,
    'src/components/Both.vue': `<script setup lang="ts">
import { graphql } from '$houdini-vue'

const setup = graphql\`${SPRITE_INFO_FRAGMENT}\`
</script>

<script lang="ts">
import { graphql } from '$houdini-vue'

export const plain = graphql\`${SPECIES_PREVIEW_FRAGMENT}\`
</script>

<template>
  <div />
</template>
`,
    'src/components/Block.vue': `<script setup lang="ts">
import { FavoritePreview } from '$houdini-vue'
</script>

<gql name="FavoritePreview">
${FAVORITE_PREVIEW_FRAGMENT}</gql>

<template>
  <div>{{ FavoritePreview }}</div>
</template>
`,
    'src/mutations/toggle.ts': `import { graphql } from '$houdini-vue'\n\nexport const ToggleFavorite = graphql(${JSON.stringify(TOGGLE_FAVORITE_MUTATION)})\n`,
    'src/other/Outside.gql': MOVE_DISPLAY_FRAGMENT,
    'src/unbound.ts': 'const graphql = (value: string): string => value\n\nexport const notADocument = graphql(`query Local { nope }`)\n',
    'src/outside-import.ts': "import Outside from './outside/Outside.gql'\n\nexport default Outside\n",
  });
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      include: ['src/**/*.{vue,ts,graphql,gql}'],
      exclude: ['src/other/**'],
    },
    project.root,
  );
  return { ...project, config };
}
