import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { extractProject } from '../src/extract.js';
import {
  INFO_QUERY,
  createPocProject,
  createSurfaceProject,
  type FixtureProject,
} from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';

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
