/**
 * The codegen pass the Vite plugin runs, on the backend the product defaults to
 * (`compiler: 'rust'`), against a project built from scratch.
 *
 * Why this suite exists: `apps/docs/flamme.config.ts` carried a `compiler: 'ts'` pin
 * on the claim that the plugin's codegen pass fails against the native backend with
 * `invalid compile request: missing field \`size\`` while the CLI succeeds. The pin is
 * gone, and this is the regression net under the claim. It drives what the plugin
 * drives - `runCodegen` from `../src/codegen.js`, once without a change set and once
 * with one plus the cache the first pass returned - and inspects the request the
 * driver hands the native module, because the change-set request is the only one that
 * carries a `files` array, and therefore the only shape in which a missing per-file
 * `size` could appear at all.
 *
 * The native module is optional (`@flamme/core` falls back to the TypeScript compiler
 * with a message), so the test skips when it is not built.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig, nativeModuleBuilt } from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import { runCodegen, type GenerateCache } from '../src/codegen.js';
import { writeRoutes } from '../src/routes.js';
import { FIXTURE_SCHEMA, createTempProject, type TempProject } from './helpers/fixtures.js';

/** The built Rust module, by path, so the interposer can wrap the real thing. */
const NATIVE_MODULE = fileURLToPath(new URL('../../core/native/flamme.node', import.meta.url));

/**
 * The loader's own guard, read before any test sets the `FLAMME_NATIVE_PATH` override;
 * skipped rather than failed in a checkout that has no Rust toolchain, exactly like
 * `packages/core/test/native-parity.test.ts`.
 */
const NATIVE_BUILT = nativeModuleBuilt();
if (!NATIVE_BUILT) {
  console.warn(
    `the Rust compiler is not built at ${NATIVE_MODULE}, skipping the plugin codegen test. Run \`pnpm build:native\` and re-run.`,
  );
}

/**
 * True under `moon run <project>:test-oracle`, which sets `FLAMME_COMPILER=ts`: the
 * fixture pins no backend so that the default is what runs, and an oracle run switches
 * that default on purpose. The suite is about the Rust default, so it skips there, the
 * same way the Rust-only assertions in `packages/core/test` do.
 */
const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

/** One file of the fixture project. */
const FIXTURE_CONFIG = [
  'export default {',
  "  schema: './schema.graphql',",
  "  include: ['src/**/*.{vue,ts,gql}'],",
  "  runtimeDir: '.flamme',",
  '}',
  '',
].join('\n');

const PAGE_COMPONENT = ['<template>', '  <div>{{ page.name }}</div>', '</template>', ''].join('\n');

const PAGE_QUERY = [
  'query Home {',
  '  species(id: 1) {',
  '    id',
  '    name',
  '  }',
  '}',
  '',
].join('\n');

const PAGE_QUERY_EDITED = PAGE_QUERY.replace('    name\n', '    name\n    flavorText\n');

/** One request the driver handed the native module, as the interposer recorded it. */
/** `true` for a recorder line: an object whose `entry` is one of the two native entry points. */
function isRecordedRequest(value: unknown): value is RecordedRequest {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry: unknown = Reflect.get(value, 'entry');
  return entry === 'compile' || entry === 'compileProject';
}

interface RecordedRequest {
  readonly entry: 'compile' | 'compileProject';
  readonly request: {
    /** The `SourceFile` array of a change-set run; absent on a full run. */
    readonly files?: readonly {
      readonly relative: string;
      readonly absolute: string;
      readonly text: string;
      readonly size: number;
      readonly mtimeMs: number;
    }[];
    /** The project-relative paths whose text the caller read. */
    readonly sources?: readonly string[];
    readonly options?: { readonly files?: readonly string[] };
  };
}

afterEach(() => {
  delete process.env['FLAMME_NATIVE_PATH'];
  delete process.env['FLAMME_TEST_REQUEST_LOG'];
});

/**
 * Wraps the real native module in a recorder.
 *
 * The wrapper is loaded through the `FLAMME_NATIVE_PATH` seam the loader documents and
 * the core tests use, but every call is delegated to the real binding, so the compile,
 * the diagnostics and the written tree below are the Rust compiler's own. Only the
 * request text is observed, which is exactly what a missing `size` would corrupt.
 */
async function interpose(project: TempProject): Promise<string> {
  const log = join(project.dir, 'native-requests.log');
  const shim = join(project.dir, 'native-recorder.cjs');
  await writeFile(
    shim,
    [
      "'use strict';",
      "const { appendFileSync } = require('node:fs');",
      `const real = require(${JSON.stringify(NATIVE_MODULE)});`,
      'const record = (entry, requestJson) => {',
      '  appendFileSync(',
      '    process.env.FLAMME_TEST_REQUEST_LOG,',
      '    `${JSON.stringify({ entry, request: JSON.parse(requestJson) })}\\n`,',
      '  );',
      '};',
      'module.exports = {',
      '  version: () => real.version(),',
      '  compile: (requestJson) => {',
      '    record("compile", requestJson);',
      '    return real.compile(requestJson);',
      '  },',
      '  compileProject: (requestJson) => {',
      '    record("compileProject", requestJson);',
      '    return real.compileProject(requestJson);',
      '  },',
      '};',
      '',
    ].join('\n'),
    'utf8',
  );
  process.env['FLAMME_NATIVE_PATH'] = shim;
  process.env['FLAMME_TEST_REQUEST_LOG'] = log;
  return log;
}

/** The requests the interposer recorded, in call order. */
async function recorded(log: string): Promise<readonly RecordedRequest[]> {
  const text = await readFile(log, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const value: unknown = JSON.parse(line);
      if (!isRecordedRequest(value)) {
        throw new Error(`the recorder wrote a line that is not a request: ${line.slice(0, 80)}`);
      }
      return value;
    });
}

/** A fresh project: a schema, one document and the route that reads it. */
async function createProject(): Promise<TempProject> {
  return createTempProject([
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
    { path: 'src/pages/index.vue', content: PAGE_COMPONENT },
    { path: 'src/pages/index/+page.gql', content: PAGE_QUERY },
  ]);
}

describe.skipIf(IS_ORACLE)('the plugin codegen pass on the Rust backend', () => {
  it.skipIf(!NATIVE_BUILT)(
    'compiles a fresh project, then a change set with the cache, over a real native request',
    async () => {
      const project = await createProject();
      try {
        const log = await interpose(project);
        const config = await loadConfig(project.dir);

        // The fixture pins no backend and the test sets no FLAMME_COMPILER: this is the
        // default the plugin gets in an app that configures nothing.
        expect(config.compiler).toBe('rust');

        // The plugin's full pass (`prepare` in `../src/actions.js`).
        const cache: GenerateCache = {};
        const first = await runCodegen({ config, cache });

        expect(first.result.backend).toBe('rust');
        expect(first.result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
        expect(first.result.artifacts.map((artifact) => artifact.name)).toContain('Home');
        expect(first.result.written.length).toBeGreaterThan(0);
        // The cache the plugin hands the next pass is the native state of this run.
        expect(typeof cache.native).toBe('string');
        expect(cache.native).not.toBe('');

        // The route flow runs inside the same pass; the plugin writes the route table, the shim and
        // the per-record `usePageQuery()` modules (with the barrel over them).
        expect(first.routes.plan.routes.map((route) => route.path)).toEqual(['/']);
        const written = await writeRoutes(first.routes, project.runtimeDir);
        expect(written).toContain('routes.ts');
        expect(written).toContain('auto-routes.ts');
        expect(written).toContain('records.ts');
        expect(written.filter((file) => file.startsWith('records/'))).toEqual(['records/index.ts']);
        expect(await project.exists('.flamme/routes.ts')).toBe(true);

        // The plugin's change-set pass (`regenerate`): one edited document plus the cache.
        await project.write('src/pages/index/+page.gql', PAGE_QUERY_EDITED);
        const second = await runCodegen({
          config,
          files: ['src/pages/index/+page.gql'],
          cache,
        });

        expect(second.result.backend).toBe('rust');
        expect(second.result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
        expect(second.result.written.length).toBeGreaterThan(0);
        expect(second.result.compiled).toContain('Home');
        expect(second.result.artifacts.find((artifact) => artifact.name === 'Home')?.raw).toContain(
          'flavorText',
        );

        // The requests the Rust compiler actually received. A full run lets the native
        // side walk; a change-set run sends the `SourceFile` array, and that array is
        // where the reported `missing field 'size'` would have to come from.
        const requests = await recorded(log);
        expect(requests.map((entry) => entry.entry)).toEqual(['compileProject', 'compile']);
        expect(requests[0]?.request.files).toBeUndefined();

        const changeSet = requests[1]?.request;
        expect(changeSet?.sources).toEqual(['src/pages/index/+page.gql']);
        expect(changeSet?.files?.length).toBeGreaterThan(0);
        for (const file of changeSet?.files ?? []) {
          expect(typeof file.size).toBe('number');
          expect(Number.isFinite(file.size)).toBe(true);
          expect(typeof file.mtimeMs).toBe('number');
        }
        const edited = changeSet?.files?.find(
          (file) => file.relative === 'src/pages/index/+page.gql',
        );
        expect(edited?.text).toContain('flavorText');
        expect(edited?.size).toBeGreaterThan(0);
        expect(edited?.size).toBe(Buffer.byteLength(edited?.text ?? '', 'utf8'));
      } finally {
        await project.cleanup();
      }
    },
    60_000,
  );
});
