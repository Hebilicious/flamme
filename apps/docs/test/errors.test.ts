import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import {
  compileDocuments,
  ConfigError,
  EmitError,
  extractProject,
  resolveConfig,
  SchemaError,
  toPosix,
} from '@flamme-graphql/core';
import { planComposition, planRoutes } from '@flamme-graphql/router/codegen';
import {
  ClientDisposedError,
  GraphQLHttpError,
  HttpError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SnapshotLimitExceededError,
  SnapshotScopeMismatchError,
  SnapshotVersionMismatchError,
  SubscriptionTransportError,
  UnknownListError,
  UnknownPaginationError,
} from '@flamme-graphql/runtime';
import { VizeSeamError } from '@flamme-graphql/vite';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const ERRORS_DOC_PATH = join(REPO_ROOT, 'apps/docs/content/errors.md');

type Subsystem =
  | 'compiler'
  | 'config-io'
  | 'vite-seam'
  | 'route-plan'
  | 'route-compose'
  | 'runtime-error'
  | 'runtime-warn'
  | 'wiring-error';

function walkFiles(dir: string, extension: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extension, out);
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

function stripCommentsAndRustTests(source: string, isRust: boolean): string {
  const withoutTests = isRust ? (source.split('#[cfg(test)]')[0] ?? source) : source;
  return withoutTests
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/^\s*\/\/.*$/gmu, '')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

function subsystemFor(repoRelativePath: string, code: string): Subsystem {
  if (repoRelativePath.startsWith('crates/flamme-core/src/')) {
    return code.startsWith('FLM2') ? 'config-io' : 'compiler';
  }
  if (
    repoRelativePath === 'packages/core/src/extract.ts' ||
    repoRelativePath === 'packages/core/src/page-module.ts'
  ) {
    return 'compiler';
  }
  if (
    repoRelativePath.startsWith('packages/core/src/') ||
    repoRelativePath.startsWith('packages/cli/src/') ||
    repoRelativePath === 'packages/vite/src/options.ts'
  ) {
    return 'config-io';
  }
  if (repoRelativePath === 'packages/vite/src/errors.ts') {
    return 'vite-seam';
  }
  if (
    repoRelativePath === 'packages/router/src/routes-plan.ts' ||
    repoRelativePath === 'packages/router/src/nuxt-plan.ts'
  ) {
    return 'route-plan';
  }
  if (repoRelativePath === 'packages/router/src/compose-documents.ts') {
    return 'route-compose';
  }
  if (
    repoRelativePath.startsWith('packages/router/src/') ||
    repoRelativePath.startsWith('packages/effect/src/vue/')
  ) {
    return 'wiring-error';
  }
  if (repoRelativePath === 'packages/vue/src/client.ts') {
    return 'runtime-warn';
  }
  if (repoRelativePath === 'packages/runtime/src/plugins/mutation.ts') {
    if (code === 'FLM4007' || code === 'FLM4024') {
      return 'runtime-warn';
    }
    return 'runtime-error';
  }
  if (
    repoRelativePath.startsWith('packages/runtime/src/') ||
    repoRelativePath.startsWith('packages/vue/src/') ||
    repoRelativePath.startsWith('packages/effect/src/')
  ) {
    return 'runtime-error';
  }
  return 'config-io';
}

function extractEmittedCodes(): Map<string, Set<Subsystem>> {
  const rustFiles = walkFiles(join(REPO_ROOT, 'crates/flamme-core/src'), '.rs');
  const packagesDir = join(REPO_ROOT, 'packages');
  const tsFiles: string[] = [];
  for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) {
      continue;
    }
    const srcDir = join(packagesDir, pkg.name, 'src');
    try {
      walkFiles(srcDir, '.ts', tsFiles);
    } catch {
      continue;
    }
  }

  const byCode = new Map<string, Set<Subsystem>>();
  const record = (code: string, subsystem: Subsystem): void => {
    let set = byCode.get(code);
    if (set === undefined) {
      set = new Set();
      byCode.set(code, set);
    }
    set.add(subsystem);
  };

  for (const file of [...rustFiles, ...tsFiles]) {
    const rel = relative(REPO_ROOT, file).replace(/\\/gu, '/');
    const isRust = file.endsWith('.rs');
    const stripped = stripCommentsAndRustTests(readFileSync(file, 'utf8'), isRust);
    for (const match of stripped.matchAll(/FLM[0-9]{4}/gu)) {
      const code = match[0];
      if (rel === 'packages/router/src/nuxt-plan.ts' && code === 'FLM4010') {
        continue;
      }
      if (rel === 'packages/core/src/config.ts' && (code === 'FLM2006' || code === 'FLM2007')) {
        continue;
      }
      record(code, subsystemFor(rel, code));
    }
  }
  return byCode;
}

function extractDocumentedCodes(): string[] {
  const markdown = readFileSync(ERRORS_DOC_PATH, 'utf8');
  const documented: string[] = [];
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*`(FLM[0-9]{4})`\s*\|/u.exec(line);
    if (match?.[1] !== undefined) {
      documented.push(match[1]);
    }
  }
  return documented;
}

describe('FLM diagnostic and runtime error code registry', () => {
  it('assigns every documented FLM code once with zero duplicate rows in errors.md', () => {
    const documented = extractDocumentedCodes();
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const code of documented) {
      if (seen.has(code)) {
        duplicates.push(code);
      }
      seen.add(code);
    }
    expect(duplicates).toEqual([]);
  });

  it('has zero cross-subsystem FLM code collisions across compiler, router, vite, and runtime', () => {
    const emitted = extractEmittedCodes();
    const collisions: string[] = [];
    for (const [code, subsystems] of emitted.entries()) {
      if (subsystems.size > 1) {
        collisions.push(`${code}: ${[...subsystems].toSorted().join(', ')}`);
      }
    }
    expect(collisions).toEqual([]);
  });

  it('keeps apps/docs/content/errors.md in exact sync with emitted FLM codes', () => {
    const emitted = new Set(extractEmittedCodes().keys());
    const documented = new Set(extractDocumentedCodes());

    const undocumented = [...emitted].filter((code) => !documented.has(code)).toSorted();
    const phantom = [...documented].filter((code) => !emitted.has(code)).toSorted();

    expect(undocumented).toEqual([]);
    expect(phantom).toEqual([]);
  });

  it('assigns a unique FLM code to every exported error class and never mixes severities in errors.md', () => {
    const instances = [
      new NetworkError('network'),
      new HttpError('http', 500, ''),
      new GraphQLHttpError('graphql', 200, ''),
      new SubscriptionTransportError('sub'),
      new MissingRecordError('record', 'User'),
      new MissingFragmentSpreadError('fragment', 'User:1', 'Frag'),
      new UnknownListError('list', 'Items'),
      new UnknownPaginationError('pagination', 'List'),
      new SnapshotVersionMismatchError('version', 1),
      new ClientDisposedError('disposed'),
      new SnapshotScopeMismatchError('scope', 'a', 'b'),
      new SnapshotLimitExceededError('limit', 'maxRecords', 10, 5),
      new ConfigError('FLM2001', 'invalid'),
      new ConfigError('FLM2004', 'load'),
      new ConfigError('FLM2005', 'plugin'),
      new SchemaError('schema'),
      new EmitError('emit'),
      new VizeSeamError('vize'),
    ];
    const codes = instances.map((error) => error.code);
    expect(new Set(codes).size).toBe(codes.length);

    const mixedSeverity: string[] = [];
    for (const line of readFileSync(ERRORS_DOC_PATH, 'utf8').split('\n')) {
      const row = /^\|\s*`(FLM[0-9]{4})`\s*\|\s*([^|]+)\|/u.exec(line);
      if (row?.[1] !== undefined && row[2] !== undefined) {
        const severity = row[2].toLowerCase();
        if (severity.includes('error') && severity.includes('warning')) {
          mixedSeverity.push(`${row[1]}: ${row[2].trim()}`);
        }
      }
    }
    expect(mixedSeverity).toEqual([]);
  });

  it('emits distinct FLM codes for disambiguated compiler and route-composition failure modes', async () => {
    const schema = `
      type Query {
        item: Item!
        items: [Item!]!
      }
      type Mutation {
        rename(name: String!): Item!
      }
      type Item {
        id: ID!
        name: String!
      }
    `;
    const cases: readonly {
      readonly expected: string;
      readonly files: readonly { readonly name: string; readonly content: string }[];
    }[] = [
      {
        expected: 'FLM1007',
        files: [{ name: 'unknown.gql', content: 'query UnknownField { item { nope } }\n' }],
      },
      {
        expected: 'FLM1062',
        files: [
          {
            name: 'list.gql',
            content: 'query ListScalar { item { id name @list(name: "Bad") } }\n',
          },
        ],
      },
      {
        expected: 'FLM1063',
        files: [
          {
            name: 'paginate.gql',
            content: 'query PaginateScalar { item { id name @paginate } }\n',
          },
        ],
      },
      {
        expected: 'FLM1011',
        files: [{ name: 'syntax.gql', content: 'query Broken {\n' }],
      },
      {
        expected: 'FLM1064',
        files: [
          {
            name: 'multi.gql',
            content: 'query First { item { id } }\nquery Second { item { id } }\n',
          },
        ],
      },
      {
        expected: 'FLM1065',
        files: [{ name: 'typedef.gql', content: 'type NotExecutable { id: ID! }\n' }],
      },
      {
        expected: 'FLM1071',
        files: [
          {
            name: 'cache.gql',
            content: 'mutation BadCache @cache(policy: NetworkOnly) { rename(name: "a") { id } }\n',
          },
        ],
      },
      {
        expected: 'FLM1072',
        files: [
          { name: 'required.gql', content: 'query RedundantReq { item { id name @required } }\n' },
        ],
      },
      {
        expected: 'FLM1073',
        files: [
          {
            name: 'loading.gql',
            content: 'query BadLoading { items @loading(count: "two") { id } }\n',
          },
        ],
      },
      {
        expected: 'FLM1074',
        files: [
          { name: 'good.gql', content: 'query GoodList { items @list(name: "Good") { id } }\n' },
          {
            name: 'target.gql',
            content:
              'mutation BadTarget { rename(name: "a") { id ...Good_insert @listTarget(name: 123) } }\n',
          },
        ],
      },
    ];
    const dir = await mkdtemp(join(tmpdir(), 'flamme-errors-registry-'));
    try {
      const observedCompilerCodes: string[] = [];
      for (const entry of cases) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- isolated single-case fixtures
        const caseDir = await mkdtemp(join(dir, 'case-'));
        // oxlint-disable-next-line eslint/no-await-in-loop -- isolated single-case fixtures
        await Promise.all(
          entry.files.map((file) => writeFile(join(caseDir, file.name), file.content, 'utf8')),
        );
        const config = resolveConfig({ schema, include: ['*.gql'] }, caseDir);
        // oxlint-disable-next-line eslint/no-await-in-loop -- one compile per failure mode
        const compiled = await compileDocuments(config);
        const codes = compiled.diagnostics.map((diagnostic) => diagnostic.code);
        expect(codes).toContain(entry.expected);
        observedCompilerCodes.push(entry.expected);
      }
      expect(new Set(observedCompilerCodes).size).toBe(cases.length);

      const runCompose = async (layoutRaw: string, pageRaw: string) => {
        const composeDir = await mkdtemp(join(dir, 'compose-'));
        const pagesDir = join(composeDir, 'src/pages');
        await mkdir(pagesDir, { recursive: true });
        const entries: readonly (readonly [string, string])[] = [
          ['src/pages/+layout.vue', '<template><RouterView /></template>\n'],
          ['src/pages/+page.vue', '<template><div /></template>\n'],
          ['src/pages/+layout.gql', `${layoutRaw}\n`],
          ['src/pages/+page.gql', `${pageRaw}\n`],
        ];
        const files: Record<string, string> = {};
        await Promise.all(
          entries.map(async ([rel, content]) => {
            const abs = join(composeDir, rel);
            await writeFile(abs, content, 'utf8');
            files[toPosix(abs)] = content;
          }),
        );
        const composeConfig = resolveConfig(
          { schema, include: ['src/**/*.gql'], routing: { compose: 'route' } },
          composeDir,
        );
        const extracted = await extractProject(composeConfig);
        const plan = planRoutes({
          config: composeConfig,
          projectDir: toPosix(composeDir),
          runtimeDir: toPosix(composeConfig.runtimeDir),
          files,
          documents: extracted.documents,
        });
        return planComposition({ plan, documents: extracted.documents, config: composeConfig });
      };

      const keyConflict = await runCompose(
        'query Layout { a: item { id } }',
        'query Page { a: items { id } }',
      );
      const defaultConflict = await runCompose(
        'query Layout($x: Int = 1) { item { id } }',
        'query Page($x: Int = 2) { items { id } }',
      );
      const policyWarn = await runCompose(
        'query Layout @cache(policy: NetworkOnly) { item { id } }',
        'query Page { items { id } }',
      );
      const dedupeConflict = await runCompose(
        'query Layout @dedupe(enabled: true) { item { id } }',
        'query Page @dedupe(enabled: false) { items { id } }',
      );
      const composeCodes = [
        keyConflict.warnings.find((w) => w.code === 'FLM3013')?.code,
        defaultConflict.warnings.find((w) => w.code === 'FLM3024')?.code,
        policyWarn.warnings.find((w) => w.code === 'FLM3014')?.code,
        dedupeConflict.warnings.find((w) => w.code === 'FLM3025')?.code,
      ];
      expect(composeCodes).toEqual(['FLM3013', 'FLM3024', 'FLM3014', 'FLM3025']);
      expect(new Set(composeCodes).size).toBe(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
