/**
 * Incremental extraction and compilation (`GenerateOptions.files` +
 * `GenerateOptions.cache`): what one edit of one file is allowed to touch.
 *
 * The contract a driver relies on:
 *
 * - a change set names the files that changed; every other file is reused, so the
 *   extraction does not read or parse it again;
 * - `CodegenResult.compiled` names exactly the documents the run rebuilt, which is
 *   the edit's document plus the parents of a fragment it declares;
 * - the emitted artifacts of every other document are left alone, and the whole
 *   tree is byte-identical to what a cold run produces.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { emitTree } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr } from '../src/ir.js';
import { generate, type GenerateCache } from '../src/generate.js';
import { loadSchema } from '../src/schema.js';
import { prepareProject } from '../src/validate.js';
import { createPocProject, type FixtureProject } from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';

const projects: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
});

async function pocProject(): Promise<FixtureProject & { config: ResolvedConfig }> {
  const project = await createPocProject();
  projects.push(project);
  return project;
}

/** Every file of the generated tree, as `relative path -> content`. */
async function readTree(runtimeDir: string, files: readonly string[]): Promise<Record<string, string>> {
  const entries = await Promise.all(
    files.map(async (file): Promise<readonly [string, string]> => [
      file,
      await readFile(join(runtimeDir, file), 'utf8'),
    ]),
  );
  return Object.fromEntries(entries);
}

describe('incremental extraction', () => {
  it('reuses every file the change set does not name, byte for byte', async () => {
    const project = await pocProject();
    const first = await extractProject(project.config);
    const second = await extractProject(project.config, {
      files: ['src/components/Sprite.vue'],
      previous: first,
    });

    // the same documents, in the same order, with the same diagnostics
    expect(second.documents.map((document) => document.name)).toEqual(
      first.documents.map((document) => document.name),
    );
    expect(second.documents.map((document) => document.raw)).toEqual(
      first.documents.map((document) => document.raw),
    );
    expect(second.diagnostics).toEqual(first.diagnostics);
    expect(second.imports).toEqual(first.imports);
    expect(second.importedNames).toEqual(first.importedNames);
    // the reused documents are literally the previous objects: nothing re-parsed them
    const reused = second.documents.find((document) => document.name === 'Info');
    expect(reused).toBe(first.documents.find((document) => document.name === 'Info'));
  });

  it('extracts a changed document without touching the others', async () => {
    const project = await pocProject();
    const first = await extractProject(project.config);
    await writeFile(
      join(project.root, 'src/routes/+layout.gql'),
      'query Favorites @loading {\n\tfavorites @list(name: "FavoriteSpecies") {\n\t\tid\n\t\tname\n\t\t...FavoritePreview\n\t}\n}\n',
      'utf8',
    );
    const second = await extractProject(project.config, {
      files: ['src/routes/+layout.gql'],
      previous: first,
    });

    const favorites = second.documents.find((document) => document.name === 'Favorites');
    expect(favorites?.raw).toContain('\t\tname\n');
    expect(favorites).not.toBe(first.documents.find((document) => document.name === 'Favorites'));
    expect(second.documents.find((document) => document.name === 'Info')).toBe(
      first.documents.find((document) => document.name === 'Info'),
    );
  });

  it('re-extracts a file whose <script src> target changed', async () => {
    const project = await pocProject();
    await writeFile(
      join(project.root, 'src/components/Externals.vue'),
      '<script lang="ts" src="./externals.ts"></script>\n<template><div /></template>\n',
      'utf8',
    );
    await writeFile(
      join(project.root, 'src/components/externals.ts'),
      "import { graphql } from '$flamme'\n\nexport const fragment = graphql(`fragment External on Species {\n\tname\n}\n`)\n",
      'utf8',
    );
    const first = await extractProject(project.config);
    expect(first.documents.map((document) => document.name)).toContain('External');

    await writeFile(
      join(project.root, 'src/components/externals.ts'),
      "import { graphql } from '$flamme'\n\nexport const fragment = graphql(`fragment External on Species {\n\tname\n\tid\n}\n`)\n",
      'utf8',
    );
    // only the target changed; the SFC that points at it must be re-read anyway
    const second = await extractProject(project.config, {
      files: ['src/components/externals.ts'],
      previous: first,
    });
    const external = second.documents.find((document) => document.name === 'External');
    expect(external?.raw).toContain('\tid\n');
  });

  it('honours a missed watcher event: a rewritten file is re-read even when the change set is empty', async () => {
    const project = await pocProject();
    const first = await extractProject(project.config);
    const target = join(project.root, 'src/components/MoveDisplay.vue');
    const original = await readFile(target, 'utf8');
    await writeFile(target, original.replace('\tlearned_at\n\tmethod\n', '\tmethod\n\tlearned_at\n'), 'utf8');

    // `files: []` claims nothing changed; the mtime stamp says otherwise
    const second = await extractProject(project.config, { files: [], previous: first });
    const move = second.documents.find((document) => document.name === 'MoveDisplay');
    const before = first.documents.find((document) => document.name === 'MoveDisplay');
    expect(move).not.toBe(before);
    expect(move?.raw).not.toBe(before?.raw);
    expect(move?.raw.indexOf('method')).toBeLessThan(move?.raw.indexOf('learned_at') ?? -1);
  });
});

describe('incremental compilation', () => {
  it('recompiles the edited document and only the edited document', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    expect(first.compiled.length).toBe(first.artifacts.length);

    await writeFile(
      join(project.root, 'src/routes/+layout.gql'),
      'query Favorites @loading {\n\tfavorites @list(name: "FavoriteSpecies") {\n\t\tid\n\t\tname\n\t\t...FavoritePreview\n\t}\n}\n',
      'utf8',
    );
    const second = await generate(project.config, {
      files: ['src/routes/+layout.gql'],
      cache,
    });

    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(second.compiled).toEqual(['Favorites']);
    // the artifact, the barrel (its `DocumentMap` key carries the document text) and the manifest
    expect(second.written).toEqual(['artifacts/Favorites.ts', 'index.ts', 'manifest.json']);
  });

  it('recompiles the parents of an edited fragment, and nothing else', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    await generate(project.config, { cache });
    const sprite = join(project.root, 'src/components/Sprite.vue');
    const original = await readFile(sprite, 'utf8');
    await writeFile(sprite, original.replace('\t\tfront\n', '\t\tfront\n\t\tback\n'), 'utf8');

    const second = await generate(project.config, {
      files: ['src/components/Sprite.vue'],
      cache,
    });
    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    // SpriteInfo declares the fragment; SpeciesPreview spreads it; Info spreads both.
    // MoveDisplay, FavoritePreview, Favorites and ToggleFavorite do not.
    expect(second.compiled.toSorted()).toEqual(['Info', 'SpeciesPreview', 'SpriteInfo']);
    expect(second.written).toContain('artifacts/Info.ts');
    expect(second.written).not.toContain('artifacts/MoveDisplay.ts');
    expect(second.written).not.toContain('artifacts/FavoritePreview.ts');
  });

  it('recompiles every document when the schema changed under it', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    await generate(project.config, { cache });
    const schema = join(project.root, 'server/schema.graphql');
    const original = await readFile(schema, 'utf8');
    // A schema-only change is invisible to every document's own text.
    await writeFile(schema, `${original}\n# a comment is enough to move the schema hash\n`, 'utf8');

    const second = await generate(project.config, { files: [], cache });
    expect(second.compiled.length).toBe(second.artifacts.length);
  });

  it('produces the same tree cold and incrementally', async () => {
    const cold = await pocProject();
    const incremental = await pocProject();
    const cache: GenerateCache = {};
    await generate(incremental.config, { cache });

    /**
     * Applies one edit to the incremental project, compiles it with a change set,
     * and mirrors the result into the cold project, so the two trees describe the
     * same sources by different routes.
     */
    const edit = async (file: string, from: string, to: string): Promise<readonly string[]> => {
      const target = join(incremental.root, file);
      const original = await readFile(target, 'utf8');
      const edited = original.replace(from, to);
      await writeFile(target, edited, 'utf8');
      const result = await generate(incremental.config, { files: [file], cache });
      await writeFile(join(cold.root, file), edited, 'utf8');
      return result.compiled;
    };
    // the fragment and its two parents, then the one edited operation
    expect(
      await edit('src/components/Sprite.vue', '\t\tfront\n', '\t\tfront\n\t\tback\n'),
    ).toEqual(['SpeciesPreview', 'SpriteInfo', 'Info']);
    expect(await edit('src/routes/+layout.gql', '\t\tid\n', '\t\tid\n\t\tname\n')).toEqual([
      'Favorites',
    ]);

    const [coldResult, incrementalResult] = await Promise.all([
      generate(cold.config, {}),
      generate(incremental.config, { files: [], cache }),
    ]);
    expect(coldResult.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(incrementalResult.diagnostics).toEqual(coldResult.diagnostics);
    const relative = coldResult.artifacts.map((artifact) => artifact.artifactFile);
    expect(await readTree(incremental.config.runtimeDir, relative)).toEqual(
      await readTree(cold.config.runtimeDir, relative),
    );
    // and the last run, whose change set is empty, rebuilt nothing at all
    expect(incrementalResult.compiled).toEqual([]);
  });
});

describe('incremental emission', () => {
  it('serializes only the artifacts a run rebuilt', async () => {
    const project = await pocProject();
    const schema = await loadSchema(project.config, {
      scalars: project.config.scalars,
      types: project.config.types,
      defaultKeys: project.config.defaultKeys,
    });
    const first = await extractProject(project.config);
    const index = prepareProject({
      config: project.config,
      schema,
      documents: first.documents,
    }).index;
    const documents = first.documents.map((document) =>
      buildIr(document, index, schema, project.config),
    );

    const all = emitTree(documents, schema, project.config);
    expect([...all.keys()]).toContain('artifacts/Info.ts');

    const partial = emitTree(documents, schema, project.config, {
      artifacts: new Set(['Info']),
    });
    expect([...partial.keys()].filter((file) => file.startsWith('artifacts/'))).toEqual([
      'artifacts/Info.ts',
    ]);
    // the aggregate members still describe the whole project
    expect(partial.get('manifest.json')).toBe(all.get('manifest.json'));
    expect(partial.get('index.ts')).toBe(all.get('index.ts'));
  });
});
