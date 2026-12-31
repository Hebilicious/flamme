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
import { graphql } from '$flamme'

export const plain = graphql\`fragment One on Post { id }\`
</script>

<script setup lang="ts">
import { graphql } from '$flamme'

const setup = graphql\`fragment Two on Post { id }\`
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
    expect(vue.slice(two?.start ?? 0, two?.end ?? 0)).toBe('fragment Two on Post { id }');
    expect(two?.start).toBeGreaterThan(one?.start ?? 0);
    const blockStart = vue.indexOf('<script setup');
    expect(two?.offset).toBeGreaterThan(blockStart);
    const where = locationAt(two?.source ?? '', 'src/Two.vue', two?.offset ?? 0);
    expect(where.line).toBe(10);
    expect(where.column).toBe(23);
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
        'script:fragment:FavoritePreview',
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
      expect(sprite?.offset).toBeGreaterThan(0);
      expect(sprite?.raw).toContain('fragment SpriteInfo on Species @loading');
    });

    it('extracts a fragment from the component that reads it', async () => {
      const result = await extractProject(project.config);
      const favorite = result.documents.find((document) => document.name === 'FavoritePreview');
      expect(favorite?.surface).toBe('script');
      expect(favorite?.relativePath).toBe('src/components/FavoritePreview.vue');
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

    it('ignores a local graphql binding that is not imported from $flamme', async () => {
      const result = await extractProject(project.config);
      expect(result.documents.some((document) => document.name === 'Local')).toBe(false);
      const warning = result.diagnostics.find((diagnostic) =>
        diagnostic.message.includes('src/unbound.ts'),
      );
      expect(warning?.severity).toBe('warning');
    });
  });

  describe('multi-definition .gql files and FLM1065-before-FLM1064 ordering', () => {
    it('extracts an operation plus helper fragments and multi-fragment .gql files with accurate offsets', async () => {
      const opWithHelpers =
        'query GetPost($id: ID!) {\n  post(id: $id) { ...PostBody ...PostMeta }\n}\n' +
        'fragment PostBody on Post { id }\n' +
        'fragment PostMeta on Post { title }\n';
      const multiFragments = 'fragment FragA on Post { id }\nfragment FragB on Post { title }\n';
      const project = await createFixtureProject({
        'schema.graphql':
          'type Query { post(id: ID!): Post }\ntype Post { id: ID! title: String! }',
        'src/GetPost.gql': opWithHelpers,
        'src/Helpers.graphql': multiFragments,
      });
      openProjects.push(project);
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.{gql,graphql}'] },
        project.root,
      );
      const result = await extractProject(config);
      expect(result.diagnostics).toEqual([]);
      expect(result.documents.map((doc) => `${doc.relativePath}:${doc.kind}:${doc.name}`)).toEqual([
        'src/GetPost.gql:query:GetPost',
        'src/GetPost.gql:fragment:PostBody',
        'src/GetPost.gql:fragment:PostMeta',
        'src/Helpers.graphql:fragment:FragA',
        'src/Helpers.graphql:fragment:FragB',
      ]);
      const fragB = result.documents.find((doc) => doc.name === 'FragB');
      expect(fragB?.raw).toBe('fragment FragB on Post { title }');
      const fragBWhere = locationAt(fragB?.source ?? '', 'src/Helpers.graphql', fragB?.offset ?? 0);
      expect(fragBWhere.line).toBe(2);
      expect(fragBWhere.column).toBe(1);
    });

    it('reports FLM1065 before FLM1064 for multi-definition SDL files and FLM1064 for two-operation files or inline tags', async () => {
      const project = await createFixtureProject({
        'schema.graphql':
          'type Query { post(id: ID!): Post }\ntype Post { id: ID! title: String! }',
        'src/typedefs.graphql': 'type Extra { id: ID! }\ntype Another { title: String! }\n',
        'src/two_ops.graphql':
          'query A { post(id: "1") { id } }\nquery B { post(id: "2") { title } }\n',
        'src/inline.ts':
          "import { graphql } from '$flamme';\nexport const both = graphql`fragment A on Post { id } fragment B on Post { title }`;\n",
      });
      openProjects.push(project);
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.{graphql,ts}'] },
        project.root,
      );
      const result = await extractProject(config);
      const byFile = result.diagnostics
        .map((diag) => `${diag.location.file}:${diag.code}`)
        .toSorted();
      expect(byFile).toEqual([
        'src/inline.ts:FLM1064',
        'src/two_ops.graphql:FLM1064',
        'src/typedefs.graphql:FLM1065',
      ]);
    });
  });
});
