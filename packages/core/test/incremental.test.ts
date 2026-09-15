/**
 * Incremental extraction and compilation (`GenerateOptions.files` +
 * `GenerateOptions.cache`): what one edit of one file is allowed to touch.
 *
 * The contract a driver relies on:
 *
 * - a change set names the files that changed; every other file is reused from the
 *   native session's cache, so it is not read or parsed again;
 * - `CodegenResult.compiled` names exactly the documents the run rebuilt, which is
 *   the edit's document plus the parents of a fragment it declares;
 * - the emitted artifacts of every other document are left alone, and the whole
 *   tree is byte-identical to what a cold run produces.
 *
 * `GenerateCache.native` is the session state a run hands the next one, opaque to
 * TypeScript; the TypeScript extraction no longer keeps a cache of its own. What a
 * run re-read is asserted through what it extracted and what it rebuilt, which is
 * what a driver observes.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  generate,
  type CodegenResult,
  type CompiledArtifact,
  type GenerateCache,
} from '../src/generate.js';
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

/** One compiled artifact by name, or a failure. */
function artifactNamed(artifacts: readonly CompiledArtifact[], name: string): CompiledArtifact {
  const found = artifacts.find((artifact) => artifact.name === name);
  if (found === undefined) {
    throw new Error(`the run compiled no artifact named "${name}"`);
  }
  return found;
}

/** True for a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The document names a `manifest.json` reports, or a failure. */
function manifestNames(text: string): readonly string[] {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed['documents'])) {
    throw new Error('manifest.json has no "documents" array');
  }
  return parsed['documents'].map((entry) =>
    isRecord(entry) && typeof entry['name'] === 'string' ? entry['name'] : '',
  );
}

/** `document name -> the source text the run extracted`, for every document. */
function extracted(run: CodegenResult): Record<string, string> {
  return Object.fromEntries(
    (run.extraction?.documents ?? []).map((document) => [document.name, document.raw]),
  );
}

/** One document's extracted source text, or a failure. */
function sourceOf(run: CodegenResult, name: string): string {
  const found = run.extraction?.documents.find((document) => document.name === name);
  if (found === undefined) {
    throw new Error(
      `the run extracted no document named "${name}"; it extracted: ${(run.extraction?.documents ?? [])
        .map((document) => document.name)
        .join(', ')}`,
    );
  }
  return found.raw;
}

/** A fragment whose changes reach the SFC that points at it through `<script src>`. */
const EXTERNAL = (fields: string): string =>
  `import { graphql } from '$flamme'\n\nexport const fragment = graphql(\`fragment External on Species {\n${fields}\n}\n\`)\n`;

/** The `Favorites` query with `name` added to its list selection. */
const FAVORITES_WITH_NAME = `query Favorites @loading {
	favorites @list(name: "FavoriteSpecies") {
		id
		name
		...FavoritePreview
	}
}
`;

describe('incremental extraction', () => {
  it('reuses every file the change set does not name, byte for byte', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    const files = first.artifacts.map((artifact) => artifact.artifactFile);
    const before = await readTree(project.config.runtimeDir, files);

    // The change set names a file whose bytes did not change: every other file is
    // reused from the cache, and nothing is rebuilt or rewritten.
    const second = await generate(project.config, {
      files: ['src/components/Sprite.vue'],
      cache,
    });
    expect(extracted(second)).toEqual(extracted(first));
    expect(second.diagnostics).toEqual(first.diagnostics);
    expect(second.compiled).toEqual([]);
    expect(second.written).toEqual([]);
    expect(await readTree(project.config.runtimeDir, files)).toEqual(before);
  });

  it('extracts a changed document without touching the others', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    await writeFile(join(project.root, 'src/routes/+layout.gql'), FAVORITES_WITH_NAME, 'utf8');
    const second = await generate(project.config, {
      files: ['src/routes/+layout.gql'],
      cache,
    });

    // The edit is in the operation alone, so every other document's extracted text is
    // the text the previous run read.
    expect(sourceOf(second, 'Favorites')).toContain('\t\tname\n');
    expect(sourceOf(second, 'Info')).toBe(sourceOf(first, 'Info'));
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
      EXTERNAL('\tname\n'),
      'utf8',
    );
    await writeFile(
      join(project.root, 'src/routes/external.gql'),
      'query UsesExternal { species(id: 1) { ...External } }\n',
      'utf8',
    );
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    expect(Object.keys(extracted(first))).toContain('External');

    await writeFile(
      join(project.root, 'src/components/externals.ts'),
      EXTERNAL('\tname\n\tid\n'),
      'utf8',
    );
    // only the target changed; the SFC that points at it must be re-read anyway
    const second = await generate(project.config, {
      files: ['src/components/externals.ts'],
      cache,
    });
    expect(sourceOf(second, 'External')).toContain('\tid\n');
  });

  it('honours a missed watcher event: a rewritten file is re-read even when the change set is empty', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    const target = join(project.root, 'src/components/MoveDisplay.vue');
    const original = await readFile(target, 'utf8');
    await writeFile(target, original.replace('\tlearned_at\n\tmethod\n', '\tmethod\n\tlearned_at\n'), 'utf8');

    // `files: []` claims nothing changed; the file's stamp says otherwise
    const second = await generate(project.config, { files: [], cache });
    const move = sourceOf(second, 'MoveDisplay');
    expect(move).not.toBe(sourceOf(first, 'MoveDisplay'));
    expect(move.indexOf('method')).toBeLessThan(move.indexOf('learned_at'));
  });
});

describe('incremental compilation', () => {
  it('recompiles the edited document and only the edited document', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    expect(first.compiled.length).toBe(first.artifacts.length);

    await writeFile(join(project.root, 'src/routes/+layout.gql'), FAVORITES_WITH_NAME, 'utf8');
    const second = await generate(project.config, {
      files: ['src/routes/+layout.gql'],
      cache,
    });

    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(second.compiled).toEqual(['Favorites']);
    // the artifact the edit reaches carries new bytes: its hash moved
    expect(artifactNamed(second.artifacts, 'Favorites').hash).not.toBe(
      artifactNamed(first.artifacts, 'Favorites').hash,
    );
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
  it('rewrites the aggregate members and leaves the un-rebuilt artifact modules alone', async () => {
    const project = await pocProject();
    const cache: GenerateCache = {};
    const first = await generate(project.config, { cache });
    const names = first.artifacts.map((artifact) => artifact.name).toSorted();
    const infoBefore = await readFile(
      join(project.config.runtimeDir, 'artifacts/Info.ts'),
      'utf8',
    );
    await writeFile(join(project.root, 'src/routes/+layout.gql'), FAVORITES_WITH_NAME, 'utf8');    const second = await generate(project.config, {
      files: ['src/routes/+layout.gql'],
      cache,
    });

    // Only the edited document's module is re-serialized; the aggregate members still
    // describe the whole project and are written with it.
    expect(second.written).toContain('artifacts/Favorites.ts');
    expect(second.written).toContain('index.ts');
    expect(second.written).toContain('manifest.json');
    expect(second.written).not.toContain('artifacts/Info.ts');
    const manifest = await readFile(join(project.config.runtimeDir, 'manifest.json'), 'utf8');
    expect(manifestNames(manifest).toSorted()).toEqual(names);
    // A module the run did not rebuild keeps the bytes the previous run wrote.
    expect(await readFile(join(project.config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).toBe(
      infoBefore,
    );
  });
});
