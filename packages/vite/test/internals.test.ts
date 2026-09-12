/**
 * Unit tests for the module-internal helpers the public surface does not need
 * to expose: the range-recovery primitives, config-path helpers, the block
 * collector and the small index/error utilities.
 */

import { join } from 'node:path';

import { analyzeVueSfc } from '@houdini-vue/core';
import { describe, expect, it } from 'vitest';

import { asVizeNativeApi, readVizeVersion } from '../src/analyzer.js';
import { collectGqlBlocks } from '../src/codegen.js';
import { VizeSeamError } from '../src/errors.js';
import { createHmrRunner } from '../src/hmr.js';
import { createArtifactIndex, indexFromManifest } from '../src/indexes.js';
import { defaultRuntimeDir, missingConfigError, projectDirOf } from '../src/options.js';
import { closingQuote, identifierStart, rangeFor, specifierRange } from '../src/scan.js';
import { includeGlobs } from '../src/state.js';
import { createPluginState } from '../src/actions.js';
import { parseBlockVirtualId } from '../src/virtual.js';

import { FIXTURE_CONFIG, FIXTURE_SCHEMA, createTempProject } from './helpers/fixtures.js';

describe('scan primitives', () => {
  it('finds an unescaped closing quote and skips escapes', () => {
    // The source text is `a\`b` : the escaped backtick does not close it.
    expect(closingQuote('`a\\`b`', 1, '`')).toBe(5);
    expect(closingQuote('`unterminated', 1, '`')).toBeUndefined();
  });

  it('reads an identifier ending at an index', () => {
    expect(identifierStart('const graphql', 12)).toBe(6);
    expect(identifierStart('const !', 6)).toBeUndefined();
  });

  it('rejects a candidate that does not follow a quote', () => {
    expect(rangeFor('graphql query Info { id }', 8, 'query Info { id }')).toBeUndefined();
  });

  it('rejects a call whose callee is separated by a comment', () => {
    const source = "const a = graphql /* why */ (`query Info { id }`)";
    const offset = source.indexOf('query Info');

    expect(rangeFor(source, offset, 'query Info { id }')).toBeUndefined();
  });

  it('finds a specifier range only for the matching specifier', () => {
    const source = "import a from './a.js';\nconst b = 1;\n";

    expect(specifierRange(source, 0, './a.js')).toEqual({ start: 15, end: 21 });
    expect(specifierRange(source, 0, './other.gql')).toBeUndefined();
    expect(specifierRange('const b = 1;', 0, './a.js')).toBeUndefined();
  });
});

describe('config path helpers', () => {
  it('resolves the runtime directory against the root', () => {
    expect(defaultRuntimeDir('/app', {})).toBe(join('/app', '.houdini-vue'));
    expect(defaultRuntimeDir('/app', { config: { runtimeDir: 'generated' } })).toBe(
      join('/app', 'generated'),
    );
    expect(defaultRuntimeDir('/app', { config: { runtimeDir: '/abs/generated' } })).toBe(
      '/abs/generated',
    );
  });

  it('resolves the project directory against the root', () => {
    expect(projectDirOf('/app', {})).toBe('/app');
    expect(projectDirOf('/app', { config: { projectDir: 'packages/site' } })).toBe(
      join('/app', 'packages/site'),
    );
  });

  it('builds a clear missing-config error for any cause', () => {
    expect(missingConfigError('/app', new Error('boom')).message).toContain('boom');
    expect(missingConfigError('/app', 'plain string').message).toContain('plain string');
    expect(missingConfigError('/app', new Error('boom')).code).toBe('HV2004');
  });

  it('falls back to the default include globs without a config', () => {
    expect(includeGlobs(createPluginState())).toContain('src/**/*.{vue,ts,tsx,graphql,gql}');
  });
});

describe('collectGqlBlocks', () => {
  it('skips unreadable files, failing analyzers and files without a block', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Plain.vue', content: '<script setup>const a = 1</script>\n' },
      { path: 'src/WithGql.vue', content: '<script setup>const a = 1</script>\n<gql>query Info { species(id: 1) { id } }</gql>\n' },
      {
        path: 'src/Mixed.vue',
        content: [
          '<script setup>const a = 1</script>',
          '<art name="card">x</art>',
          '<gql>query Second { species(id: 1) { id } }</gql>',
          '<i18n>en</i18n>',
          '',
        ].join('\n'),
      },
    ]);
    try {
      const files = [
        join(project.dir, 'src/Missing.vue'),
        join(project.dir, 'src/Plain.vue'),
        join(project.dir, 'src/WithGql.vue'),
        join(project.dir, 'src/Mixed.vue'),
        join(project.dir, 'src/not-a-vue.ts'),
      ];

      const collected = await collectGqlBlocks(files, (source, filename) => {
        if (filename.endsWith('Missing.vue')) {
          throw new Error('unreachable: the file is not readable');
        }
        return analyzeVueSfc(source, filename);
      });

      expect(collected.gqlBlockFiles).toEqual([
        join(project.dir, 'src/WithGql.vue'),
        join(project.dir, 'src/Mixed.vue'),
      ]);
      expect(collected.blocks.get(join(project.dir, 'src/WithGql.vue'))?.byType.get(0)).toBe('Info');

      // Only `<gql>` blocks are registered, under both index shapes: a trailing
      // non-gql block must not clobber the per-type map (review §1.3 F5).
      const mixed = collected.blocks.get(join(project.dir, 'src/Mixed.vue'));
      expect(mixed?.byType.get(0)).toBe('Second');
      expect(mixed?.byGlobal.get(1)).toBe('Second');
      expect(mixed?.byGlobal.has(0)).toBe(false);
      expect(mixed?.byGlobal.get(2)).toBeUndefined();

      const throwing = await collectGqlBlocks(files, () => {
        throw new Error('analyzer exploded');
      });
      expect(throwing.blocks.size).toBe(0);
    } finally {
      await project.cleanup();
    }
  });
});

describe('artifact indexes', () => {
  it('keeps the first record per name and tolerates a missing file', () => {
    const index = createArtifactIndex([
      { name: 'Info', artifactFile: 'artifacts/Info.ts' },
      { name: 'Info', artifactFile: 'artifacts/Other.ts', file: '/app/src/Info.gql' },
    ]);

    expect(index.size).toBe(1);
    expect(index.records).toHaveLength(2);
    expect(index.byName('Info')?.artifactFile).toBe('artifacts/Info.ts');
    expect(index.byName('Missing')).toBeUndefined();
    expect(index.byFile('/nope.gql')).toBeUndefined();
    expect(index.byFile('/app/src/Info.gql')?.artifactFile).toBe('artifacts/Other.ts');
  });

  it('reads what a manifest has and defaults what it lacks', async () => {
    const project = await createTempProject([
      {
        path: '.houdini-vue/manifest.json',
        content: JSON.stringify({
          documents: [
            { name: 'Bare' },
            { name: 'Relative', file: 'artifacts/Relative.ts', sources: ['src/Relative.gql', 7] },
            { name: 'Absolute', sources: ['/abs/Absolute.gql'] },
          ],
        }),
      },
    ]);
    try {
      const index = await indexFromManifest(project.dir, join(project.dir, '.houdini-vue'));

      expect(index.byName('Bare')?.artifactFile).toBe('artifacts/Bare.ts');
      expect(index.byName('Bare')?.source).toBeUndefined();
      expect(index.byName('Relative')?.file).toBe(join(project.dir, 'src/Relative.gql'));
      expect(index.byName('Absolute')?.file).toBe('/abs/Absolute.gql');
    } finally {
      await project.cleanup();
    }
  });
});

describe('small utilities', () => {
  it('rejects a block virtual id without a numeric index', () => {
    expect(parseBlockVirtualId('\0houdini-vue:block:/app/src/App.vue')).toBeUndefined();
    expect(parseBlockVirtualId('\0houdini-vue:block:/app/src/App.vue&index=x')).toBeUndefined();
  });

  it('keeps the cause of a VizeSeamError', () => {
    const cause = new Error('inner');
    const error = new VizeSeamError('outer', { cause });

    expect(error.cause).toBe(cause);
    expect(error.code).toBe('HV2004');
  });

  it('reads the installed Vize version and survives a failed lookup', async () => {
    await expect(readVizeVersion()).resolves.toEqual(expect.any(String));
    await expect(
      readVizeVersion(() => {
        throw new Error('not installed');
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects a Vize namespace whose extractor is not a function', async () => {
    expect(asVizeNativeApi(null)).toBeUndefined();
    const api = asVizeNativeApi({ extractSfcCustomBlocks: () => 'not an array' });
    expect(api?.extractSfcCustomBlocks('', 'App.vue')).toEqual([]);
  });

  it('classifies a .gql file outside include by its content', async () => {
    const runner = createHmrRunner({
      projectDir: '/app',
      runtimeDir: '/app/.houdini-vue',
      include: ['src/**/*.gql'],
      regenerate: async () => [],
      readFile: async (file) => (file === '/app/other/x.gql' ? "import '$houdini-vue'\n" : undefined),
      isKnownDocumentFile: () => false,
      isOwnWrite: () => false,
      onDelete: () => undefined,
      invalidate: () => undefined,
      send: () => undefined,
    });

    expect(await runner.ownership('/app/other/x.gql')).toBe('owned');
    expect(await runner.ownership('/app/other/missing.gql')).toBe('other');

    await runner.flush();
    expect(runner.pending).toBe(0);
  });
});
