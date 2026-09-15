/**
 * Driver paths the suites do not reach through a plain compile: the loader's failure
 * shapes, the emit bag's bounds, the composer merge, the cache hand-off, the schema
 * source shapes and the offset/diagnostic helpers.
 *
 * These are the seams the deleted TypeScript pipeline used to cover incidentally.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { errorMessage, hasErrors, sortDiagnostics, createDiagnostic } from '../src/diagnostics.js';
import {
  compileDocuments,
  compileProject,
  generate,
  type GenerateCache,
} from '../src/generate.js';
import {
  loadNativeModule,
  missingCompilerMessage,
  nativeLoadFailure,
  nativeModulePath,
  resetNativeModule,
} from '../src/native.js';
import { buildLineIndex, columnAt, lineAt, toPosix } from '../src/offsets.js';
import { definePlugin, type RouteDocument } from '../src/plugins/host.js';
import { readSchemaSourceForCompiler } from '../src/schema.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const temporary: string[] = [];
const projects: FixtureProject[] = [];

afterEach(async () => {
  delete process.env['FLAMME_NATIVE_PATH'];
  resetNativeModule();
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** A scratch directory that is removed with the test. */
async function scratch(prefix: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix));
  temporary.push(path);
  return path;
}

describe('the native loader', () => {
  it('names a module that loads but has the wrong shape', async () => {
    const path = join(tmpdir(), `flamme-wrong-shape-${process.pid}.cjs`);
    temporary.push(path);
    await writeFile(path, 'module.exports = { version: () => "0.0.0" };\n', 'utf8');
    process.env['FLAMME_NATIVE_PATH'] = path;
    expect(nativeModulePath()).toBe(path);
    expect(loadNativeModule()).toBeUndefined();
    expect(nativeLoadFailure()?.reason).toContain('does not export compile()');
    expect(missingCompilerMessage()).toContain('does not export compile()');
    expect(missingCompilerMessage()).toContain('pnpm build:native');
  });
});

describe('the emit bag bounds', () => {
  it('reports an out-of-directory key as absent, and a delete of one throws', async () => {
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { site: Site! }\ntype Site { name: String! }\n',
      'src/Q.gql': 'query Q { site { name } }\n',
    });
    projects.push(project);
    const runtimeDir = await scratch('flamme-bag-');
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    let bag: {
      has(path: string): boolean;
      get(path: string): string | undefined;
      delete(path: string): boolean;
      add(path: string, content: string): void;
    } | undefined;
    await generate(
      {
        ...config,
        runtimeDir,
        plugins: [
          definePlugin({
            name: 'test:bag',
            beforeEmit: (context) => {
              bag = context.emit;
            },
          }),
        ],
      },
      { update: false },
    );
    expect(bag?.has('../escaped.ts')).toBe(false);
    expect(bag?.get('../escaped.ts')).toBeUndefined();
    expect(bag?.delete('artifacts/Missing.ts')).toBe(false);
    expect(() => bag?.add('../escaped.ts', 'x')).toThrowError(/escapes the generated directory/u);
  });
});

/** One plugin that composes, so a run takes the two-pass path. */
function composer(name: string, composed: readonly RouteDocument[]): ReturnType<typeof definePlugin> {
  return definePlugin({
    name: `test:${name}`,
    routeDocuments: () => ({ documents: composed }),
  });
}

describe('the composer merge', () => {
  const SCHEMA = 'type Query { site: Site! }\ntype Site { name: String!, tagline: String! }\n';

  it('merges two composers, and a composer that returns nothing leaves the first pass alone', async () => {
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/pages/index/+page.gql': 'query Home { site { name } }\n',
    });
    projects.push(project);
    const runtimeDir = await scratch('flamme-compose-');
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const first: RouteDocument = {
      name: 'Routeindex',
      raw: 'query Routeindex { site { name } }\n',
      absolute: '/virtual/Routeindex.gql',
      relativePath: 'generated/Routeindex.gql',
      record: 'index',
      file: 'src/pages/index/+page.gql',
      participants: ['Home'],
    };
    const second: RouteDocument = {
      name: 'Routelayout',
      raw: 'query Routelayout { site { tagline } }\n',
      absolute: '/virtual/Routelayout.gql',
      relativePath: 'generated/Routelayout.gql',
      record: 'layout',
      file: 'src/pages/+layout.gql',
      participants: ['Chrome'],
    };
    const result = await generate(
      {
        ...config,
        runtimeDir,
        plugins: [composer('one', [first]), composer('two', [second])],
      },
      { update: false },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.artifacts.map((artifact) => artifact.name).toSorted()).toContain('Routeindex');
    expect(result.artifacts.map((artifact) => artifact.name).toSorted()).toContain('Routelayout');

    // A composer that plans nothing leaves the single-pass result: nothing is composed,
    // so the second pass never runs.
    const quiet = await generate(
      { ...config, runtimeDir, plugins: [composer('quiet', [])] },
      { update: false },
    );
    expect(quiet.diagnostics).toEqual([]);
    expect(quiet.artifacts.map((artifact) => artifact.name).toSorted()).toEqual(['Home']);
  });

  it('reports a schema that cannot be read before any composition is planned', async () => {
    const project = await createFixtureProject({ 'src/Only.gql': 'query Q { site { name } }\n' });
    projects.push(project);
    const runtimeDir = await scratch('flamme-compose-schema-');
    const config = resolveConfig(
      { schemaPath: './missing.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const result = await generate(
      {
        ...config,
        runtimeDir,
        plugins: [composer('one', [])],
      },
      { update: false },
    );
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['FLM2002']);
    expect(result.written).toEqual([]);
  });
});

describe('the cache hand-off', () => {
  it('advances the native state and leaves no TypeScript one', async () => {
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { site: Site! }\ntype Site { name: String! }\n',
      'src/Q.gql': 'query Q { site { name } }\n',
    });
    projects.push(project);
    const runtimeDir = await scratch('flamme-cache-');
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const cache: GenerateCache = {
      extraction: { documents: [], diagnostics: [], imports: [], importedNames: [], files: [], byFile: new Map() },
      documents: new Map(),
      schemaHash: 'stale',
      lists: 'stale',
    };
    await generate({ ...config, runtimeDir }, { cache });
    expect(typeof cache.native).toBe('string');
    expect(cache.extraction).toBeUndefined();
    expect(cache.documents).toBeUndefined();
    expect(cache.schemaHash).toBeUndefined();
    expect(cache.lists).toBeUndefined();
  });
});

/** The message of a rejected schema source, or the empty string when it resolved. */
async function failure(
  source: Parameters<typeof readSchemaSourceForCompiler>[0],
): Promise<string> {
  try {
    await readSchemaSourceForCompiler(source);
    return '';
  } catch (error) {
    return errorMessage(error);
  }
}

describe('the schema sources', () => {
  it('reads inline SDL, an introspection object and a JSON file', async () => {
    const root = await scratch('flamme-schema-');
    const sdl = 'type Query { site: Site! }\ntype Site { name: String! }\n';
    const inline = await readSchemaSourceForCompiler({ projectDir: root, schema: sdl });
    expect(inline).toEqual({ sdl, file: '<inline>' });

    const missingFile = await readSchemaSourceForCompiler({
      projectDir: root,
      schemaPath: './schema.graphql',
    }).then(
      () => '',
      (error: unknown) => errorMessage(error),
    );
    expect(missingFile).toContain('Cannot read schema file');

    // An introspection payload without `__schema` is rejected with its own message.
    expect(await failure({ projectDir: root, schema: { data: {} } })).toContain(
      'has no __schema field',
    );

    const path = join(root, 'bad.json');
    await writeFile(path, '{ not json', 'utf8');
    expect(await failure({ projectDir: root, schema: './bad.json' })).toContain('as JSON');

    expect(await failure({ projectDir: root })).toContain('No schema source configured');
  });
});

/** One diagnostic at `file:line`, for the sort assertions. */
function at(file: string, line: number, code: `FLM${number}`): ReturnType<typeof createDiagnostic> {
  return createDiagnostic({
    code,
    severity: 'error',
    message: 'x',
    location: { file, line, column: 1, length: 1 },
  });
}

describe('the offset and diagnostic helpers', () => {
  it('treats CRLF, LF and a lone CR as line terminators', () => {
    const index = buildLineIndex('a\r\nb\nc\rd');
    expect(index).toEqual([0, 3, 5, 7]);
    expect(lineAt(index, 4)).toBe(2);
    expect(columnAt(index, 4)).toBe(2);
  });

  it('normalizes win32 separators and sorts diagnostics by location', () => {
    expect(toPosix('src\\pages\\+page.gql')).toBe('src/pages/+page.gql');
    const sorted = sortDiagnostics([at('b.gql', 1, 'FLM1002'), at('a.gql', 2, 'FLM1001'), at('a.gql', 1, 'FLM1001')]);
    expect(sorted.map((entry) => `${entry.location.file}:${entry.location.line}`)).toEqual([
      'a.gql:1',
      'a.gql:2',
      'b.gql:1',
    ]);
    expect(hasErrors(sorted)).toBe(true);
    expect(errorMessage('plain')).toBe('plain');
  });
});

describe('the read-only drivers', () => {
  const SCHEMA = 'type Query { site: Site! }\ntype Site { name: String! }\n';

  it('refuses a hook the compiler cannot run, and reports a schema it cannot read', async () => {
    const project = await createFixtureProject({ 'schema.graphql': SCHEMA });
    projects.push(project);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const withHook = {
      ...config,
      plugins: [definePlugin({ name: 'hooked', validate: () => undefined })],
    };
    await expect(compileProject(withHook)).rejects.toThrowError(/FLM2005|defines validate/u);
    const inspected = await compileDocuments(withHook);
    expect(inspected.documents).toEqual([]);
    expect(inspected.schema).toBeUndefined();
    expect(inspected.diagnostics.map((entry) => entry.code)).toEqual(['FLM2005']);

    const missing = resolveConfig(
      { schemaPath: './nope.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    await expect(compileProject(missing)).rejects.toThrowError(/FLM2002/u);
    const readOnly = await compileDocuments(missing);
    expect(readOnly.documents).toEqual([]);
    expect(readOnly.schema).toBeUndefined();
    expect(readOnly.diagnostics.map((entry) => entry.code)).toEqual(['FLM2002']);
  });

  it('reports its phases and re-serializes a missing module', async () => {
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/Q.gql': 'query Q { site { name } }\n',
    });
    projects.push(project);
    const runtimeDir = await scratch('flamme-phases-');
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const phases: string[] = [];
    const cold = await generate(
      { ...config, runtimeDir },
      { onPhase: (measurement) => phases.push(measurement.phase) },
    );
    expect(phases).toContain('native');
    expect(cold.written).toContain('artifacts/Q.ts');

    // A rollback or a plugin's delete can remove a module the cache still considers
    // current; a later run puts it back rather than leaving a manifest naming a file
    // that is gone.
    await rm(join(runtimeDir, 'artifacts/Q.ts'), { force: true });
    const cache: GenerateCache = {};
    const repaired = await generate({ ...config, runtimeDir }, { cache });
    expect(repaired.written).toEqual(['artifacts/Q.ts']);
  });
});

describe('a composed finding', () => {
  const SCHEMA = 'type Query { site: Site! }\ntype Site { name: String!, tagline: String! }\n';

  it('is moved to the record and deduplicated against the participant finding', async () => {
    const project = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/pages/index/+page.gql': 'query Home { site { name } }\n',
    });
    projects.push(project);
    const runtimeDir = await scratch('flamme-relocate-');
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    // The composed document selects a field the schema does not offer, at a path the
    // participants do not cover: the finding exists only in the union, so it is kept,
    // moved to the record's file and named as a composed finding.
    const composed: RouteDocument = {
      name: 'Routeindex',
      raw: 'query Routeindex { site { tagline brokenField } }\n',
      absolute: '/virtual/Routeindex.gql',
      relativePath: 'generated/Routeindex.gql',
      record: 'index',
      file: 'src/pages/index/+page.gql',
      participants: ['Home'],
    };
    const result = await generate(
      {
        ...config,
        runtimeDir,
        plugins: [definePlugin({ name: 'test:compose', routeDocuments: () => ({ documents: [composed] }) })],
      },
      { update: false },
    );
    const errors = result.diagnostics.filter((entry) => entry.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('brokenField');
    expect(errors[0]?.message).toContain('this finding is in the composed document "Routeindex"');
    expect(errors[0]?.location).toEqual({
      file: 'src/pages/index/+page.gql',
      line: 1,
      column: 1,
      length: 1,
    });
  });
});
