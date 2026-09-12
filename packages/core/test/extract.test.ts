import { afterEach, afterAll, beforeAll, describe, expect, it } from 'vitest';

import { extractProject } from '../src/extract.js';
import { resolveConfig } from '../src/config.js';
import { locationAt } from '../src/offsets.js';
import {
  INFO_QUERY,
  createFixtureProject,
  createPocProject,
  createSurfaceProject,
  type FixtureProject,
} from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';

const openProjects: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(openProjects.splice(0).map((entry) => entry.dispose()));
});

/**
 * The survived mutant of the correctness review (M2/S1): replacing
 * `offset: block.loc.start.offset` with `offset: 0` in `sfc.ts` passed the whole
 * suite, because no test asserted an *absolute* position inside a `.vue` file
 * that has content before the document. These two tests pin it.
 */
describe('SFC block offsets (mutant S1)', () => {
  it('reports absolute line/column and offsets for a <script setup> after <script>', async () => {
    const vue = `<script lang="ts">
import { graphql } from '$houdini-vue'

export const plain = graphql\`query One { post(id: "1") { id } }\`
</script>

<script setup lang="ts">
import { graphql } from '$houdini-vue'

const setup = graphql\`query Two { post(id: "2") { nope } }\`
</script>
`;
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { post(id: ID!): Post }\ntype Post { id: ID! }',
      'src/Two.vue': vue,
    });
    openProjects.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.vue'] },
      project.root,
    );
    const result = await extractProject(config);
    expect(result.diagnostics).toEqual([]);
    const two = result.documents.find((document) => document.name === 'Two');
    const one = result.documents.find((document) => document.name === 'One');
    expect(two).toBeDefined();
    expect(one).toBeDefined();
    // The document text starts where the template quasi starts in the *file*.
    expect(vue.slice(two?.start ?? 0, two?.end ?? 0)).toBe('query Two { post(id: "2") { nope } }');
    expect(two?.start).toBeGreaterThan(one?.start ?? 0);
    // The offset is the block's absolute offset, not 0 and not the file start.
    const blockStart = vue.indexOf('<script setup');
    expect(two?.offset).toBeGreaterThan(blockStart);
    const where = locationAt(two?.source ?? '', 'src/Two.vue', two?.offset ?? 0);
    // The quasi starts on line 11 of the file, after the 8-space indent + `const s = `.
    expect(where.line).toBe(10);
    expect(where.column).toBe(23);
  });

  it('reports an absolute position for a <gql> block after other blocks', async () => {
    const vue = `<template>
  <div />
</template>

<gql name="Three">
query Three { post(id: "3") { nope } }
</gql>
`;
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { post(id: ID!): Post }\ntype Post { id: ID! }',
      'src/Three.vue': vue,
    });
    openProjects.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.vue'] },
      project.root,
    );
    const result = await extractProject(config);
    const three = result.documents.find((document) => document.name === 'Three');
    // The block's content begins right after `<gql name="Three">`, which is where
    // the (leading-newline included) span starts.
    expect(three?.start).toBe(vue.indexOf('\nquery Three'));
    expect(vue.slice(three?.start ?? 0, three?.end ?? 0)).toBe(
      '\nquery Three { post(id: "3") { nope } }\n',
    );
    expect(three?.offset).toBe(three?.start);
  });
});

describe('extraction', () => {
  describe('the PoC project', () => {
    let project: FixtureProject & { config: ResolvedConfig };

    beforeAll(async () => {
      project = await createPocProject();
    });

    afterAll(async () => {
      await project.dispose();
    });

    it('finds the seven PoC documents with their names, kinds and surfaces', async () => {
      const result = await extractProject(project.config);
      const summary = result.documents
        .map((document) => `${document.surface}:${document.kind}:${document.name}`)
        .toSorted();
      expect(summary).toEqual([
        'file:query:Favorites',
        'file:query:Info',
        'gql-block:fragment:FavoritePreview',
        'script:fragment:MoveDisplay',
        'script:fragment:SpeciesPreview',
        'script:fragment:SpriteInfo',
        'tag:mutation:ToggleFavorite',
      ]);
      expect(result.diagnostics).toEqual([]);
    });

    it('extracts a standalone .gql file as one document starting at offset 0', async () => {
      const result = await extractProject(project.config);
      const info = result.documents.find((document) => document.name === 'Info');
      expect(info?.surface).toBe('file');
      expect(info?.relativePath).toBe('src/routes/[[id]]/+page.gql');
      expect(info?.offset).toBe(0);
      expect(info?.raw).toBe(INFO_QUERY);
    });

    it('extracts a graphql() tag from <script setup> with the block offset', async () => {
      const result = await extractProject(project.config);
      const sprite = result.documents.find((document) => document.name === 'SpriteInfo');
      expect(sprite?.surface).toBe('script');
      expect(sprite?.relativePath).toBe('src/components/Sprite.vue');
      // The tag's content offset is the document offset, never 0 and never the file start.
      expect(sprite?.offset).toBeGreaterThan(0);
      expect(sprite?.raw).toContain('fragment SpriteInfo on Species @loading');
    });

    it('extracts a document from a <gql> custom block', async () => {
      const result = await extractProject(project.config);
      const favorite = result.documents.find((document) => document.name === 'FavoritePreview');
      expect(favorite?.surface).toBe('gql-block');
      expect(favorite?.relativePath).toBe('src/components/FavoritePreview.vue');
      expect(favorite?.blockIndex).toBe(0);
      expect(favorite?.raw.trim()).toContain('fragment FavoritePreview on Species');
    });
  });

  describe('every surface', () => {
    let project: FixtureProject & { config: ResolvedConfig };

    beforeAll(async () => {
      project = await createSurfaceProject();
    });

    afterAll(async () => {
      await project.dispose();
    });

    it('scans both <script setup> and <script> of the same file', async () => {
      const result = await extractProject(project.config);
      const names = result.documents
        .filter((document) => document.relativePath === 'src/components/Both.vue')
        .map((document) => document.name)
        .toSorted();
      expect(names).toEqual(['SpeciesPreview', 'SpriteInfo']);
    });

    it('accepts the called form graphql("…") in a .ts file', async () => {
      const result = await extractProject(project.config);
      const mutation = result.documents.find((document) => document.name === 'ToggleFavorite');
      expect(mutation?.surface).toBe('tag');
      expect(mutation?.kind).toBe('mutation');
    });

    it('ignores a local graphql binding that is not imported from $houdini-vue', async () => {
      const result = await extractProject(project.config);
      expect(result.documents.some((document) => document.name === 'Local')).toBe(false);
      const warning = result.diagnostics.find((diagnostic) =>
        diagnostic.message.includes('src/unbound.ts'),
      );
      expect(warning?.severity).toBe('warning');
    });
  });
});
