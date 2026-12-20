import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { runInThisContext } from 'node:vm';
import { ConfigError, EmitError, SchemaError } from '@flamme-graphql/core';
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

import { buildLlmsTxt, searchTextOf } from '../scripts/build-content.ts';
import { checkErrorsSync } from '../scripts/errors-sync.ts';
import { inject } from '../scripts/prerender.ts';
import { docs } from '../src/content.js';
import { readHydratePayload } from '../src/hydrate.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const ERRORS_DIR = join(REPO_ROOT, 'apps/docs/content/errors');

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
  const documented: string[] = [];
  for (const entry of readdirSync(ERRORS_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const raw = readFileSync(join(ERRORS_DIR, entry.name), 'utf8');
    const match = /^code:\s*"(FLM[0-9]{4})"/mu.exec(raw);
    if (match?.[1] !== undefined) {
      documented.push(match[1]);
    }
  }
  return documented.toSorted();
}

describe('FLM diagnostic and runtime error code registry', () => {
  it('assigns every documented FLM code once with zero duplicate files under content/errors/', () => {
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

  it('keeps apps/docs/content/errors/ in exact sync with emitted FLM codes', () => {
    const emitted = new Set(extractEmittedCodes().keys());
    const documented = new Set(extractDocumentedCodes());

    const undocumented = [...emitted].filter((code) => !documented.has(code)).toSorted();
    const phantom = [...documented].filter((code) => !emitted.has(code)).toSorted();

    expect(undocumented).toEqual([]);
    expect(phantom).toEqual([]);
  });

  it('verifies documented error message templates and severities against compiler and runtime sources', () => {
    const sync = checkErrorsSync();
    expect(sync.issues).toEqual([]);
    expect(sync.current).toBe(true);
    expect(sync.checkedCodes).toBe(sync.extractedCodes);
    expect(sync.checkedCodes).toBeGreaterThanOrEqual(128);
  });

  it('flags template drift, channel mismatches, missing sections, bare wildcards, ${...} syntax, and runtime drift', () => {
    const tmpBase = join(REPO_ROOT, '.tmp');
    mkdirSync(tmpBase, { recursive: true });
    const fakeRoot = mkdtempSync(join(tmpBase, 'errors-sync-'));
    try {
      mkdirSync(join(fakeRoot, 'crates/flamme-core/src'), { recursive: true });
      mkdirSync(join(fakeRoot, 'packages/runtime/src'), { recursive: true });
      mkdirSync(join(fakeRoot, 'apps/docs/content/errors'), { recursive: true });
      writeFileSync(
        join(fakeRoot, 'crates/flamme-core/src/validate.rs'),
        [
          'fn check() {',
          '  DiagnosticInput::warning("FLM1099", format!("Actual message for \\"{name}\\"."), loc);',
          '  DiagnosticInput::error("FLM1098", "Undocumented error.", loc);',
          '  DiagnosticInput::error("FLM1097", format!("Unknown item \\"{name}\\"."), loc);',
          '  DiagnosticInput::error("FLM1096", "Real literal compiler message.", loc);',
          '  DiagnosticInput::error("FLM1095", "Deleted doc section message.", loc);',
          '  DiagnosticInput::error("FLM1094", format!("{}.{} has a bad argument.", ty, field), loc);',
          '}',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'packages/runtime/src/errors.ts'),
        ['export class NetworkError extends Error {', "  readonly code = 'FLM3001';", '}', ''].join(
          '\n',
        ),
      );
      writeFileSync(
        join(fakeRoot, 'packages/runtime/src/socket.ts'),
        [
          "import { NetworkError } from './errors.js';",
          'function asNetworkError(error: unknown, message: string): NetworkError {',
          '  return error instanceof NetworkError ? error : new NetworkError(message);',
          '}',
          'export function fail() {',
          "  throw new NetworkError('The transport rejected before a response existed.');",
          '}',
          'export function failForwarded(err: unknown) {',
          "  return asNetworkError(err, 'The subscription stream failed mid-flight.');",
          '}',
          'export function warn(devWarn: (m: string) => void) {',
          "  devWarn('Rollback failed cleanly (FLM4007).');",
          '}',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM1099.md'),
        [
          '---',
          'code: "FLM1099"',
          'title: "Demo"',
          'group: "Compiler"',
          'channel: "error"',
          'label: "Error"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          'Stale message for "<name>".',
          '```',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM1097.md'),
        [
          '---',
          'code: "FLM1097"',
          'title: "JsInterp"',
          'group: "Compiler"',
          'channel: "error"',
          'label: "Error"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          'Unknown item "${name}".',
          '```',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM1096.md'),
        [
          '---',
          'code: "FLM1096"',
          'title: "BareWildcard"',
          'group: "Compiler"',
          'channel: "error"',
          'label: "Error"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          '<message>',
          '```',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM1095.md'),
        [
          '---',
          'code: "FLM1095"',
          'title: "NoSection"',
          'group: "Compiler"',
          'channel: "error"',
          'label: "Error"',
          '---',
          '',
          'No message template heading here.',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM1094.md'),
        [
          '---',
          'code: "FLM1094"',
          'title: "ChangedSeparator"',
          'group: "Compiler"',
          'channel: "error"',
          'label: "Error"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          '<type>:<field> has a bad argument.',
          '```',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM3001.md'),
        [
          '---',
          'code: "FLM3001"',
          'title: "NetworkError"',
          'group: "Runtime"',
          'channel: "class"',
          'label: "Runtime class"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          'The transport rejected before <message>.',
          '```',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(fakeRoot, 'apps/docs/content/errors/FLM4007.md'),
        [
          '---',
          'code: "FLM4007"',
          'title: "Rollback"',
          'group: "Runtime"',
          'channel: "logs"',
          'label: "Dev warning"',
          '---',
          '',
          '## Message template',
          '',
          '```text',
          'Different warning wording (FLM4007).',
          '```',
          '',
        ].join('\n'),
      );

      const sync = checkErrorsSync({ repoRoot: fakeRoot });
      expect(sync.current).toBe(false);
      expect(sync.issues.some((msg) => msg.includes('FLM1098') && msg.includes('missing'))).toBe(
        true,
      );
      expect(sync.issues.some((msg) => msg.includes('FLM1099') && msg.includes('channel'))).toBe(
        true,
      );
      expect(
        sync.issues.some((msg) => msg.includes('FLM1099') && msg.includes('Actual message')),
      ).toBe(true);
      expect(
        sync.issues.some(
          (msg) => msg.includes('FLM1097') && msg.includes('Unknown item "${name}"'),
        ),
      ).toBe(true);
      expect(sync.issues.some((msg) => msg.includes('FLM1096') && msg.includes('<message>'))).toBe(
        true,
      );
      expect(
        sync.issues.some((msg) => msg.includes('FLM1095') && msg.includes('missing ## Message')),
      ).toBe(true);
      expect(
        sync.issues.some((msg) => msg.includes('FLM1094') && msg.includes('<type>:<field>')),
      ).toBe(true);
      expect(
        sync.issues.some(
          (msg) =>
            msg.includes('FLM3001') &&
            msg.includes('The transport rejected before a response existed.'),
        ),
      ).toBe(true);
      expect(
        sync.issues.some(
          (msg) =>
            msg.includes('FLM3001') && msg.includes('The subscription stream failed mid-flight.'),
        ),
      ).toBe(true);
      expect(
        sync.issues.some((msg) => msg.includes('FLM4007') && msg.includes('Rollback failed')),
      ).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });

  it('assigns a unique FLM code to every exported error class and never mixes severities', () => {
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
    for (const entry of docs.errorCodes) {
      const label = entry.label.toLowerCase();
      if (label.includes('error') && label.includes('warning')) {
        mixedSeverity.push(`${entry.code}: ${entry.label}`);
      }
    }
    expect(mixedSeverity).toEqual([]);
  });

  it('indexes every documented FLM code on /errors and generates a per-code page and .md path', () => {
    const errorsPage = docs.pages.find((page) => page.slug === 'errors');
    expect(errorsPage).toBeDefined();
    const html = errorsPage?.html ?? '';
    const documented = extractDocumentedCodes();

    const hubLinks = [...html.matchAll(/\bhref="\/errors\/(FLM[0-9]{4})"/gu)]
      .map((match) => match[1])
      .filter((code): code is string => code !== undefined);
    expect([...new Set(hubLinks)].toSorted()).toEqual(documented);

    const hubIds = [...html.matchAll(/\bid="(FLM[0-9]{4})"/gu)]
      .map((match) => match[1])
      .filter((code): code is string => code !== undefined);
    expect(hubIds).toHaveLength(documented.length);
    expect([...new Set(hubIds)].toSorted()).toEqual(documented);

    expect(docs.errorCodes.map((entry) => entry.code).toSorted()).toEqual(documented);
    for (const entry of docs.errorCodes) {
      expect(entry.markdownPath).toBe(`/errors/${entry.code}.md`);
      expect(searchTextOf(entry.html).length).toBeGreaterThan(0);
      expect(entry.html).not.toContain('<table');
    }

    const flm3022 = docs.errorCodes.find((entry) => entry.code === 'FLM3022');
    expect(flm3022?.html).toContain('$&lt;variable&gt;');
    expect(flm3022?.html).toContain('routing.params');
    expect(buildLlmsTxt(docs)).toContain('/errors/<CODE>.md');
  });

  it('preserves literal dollar-prefixed placeholders and scopes hydration payloads to their route', () => {
    const template =
      '<!doctype html><html><head><title>x</title><meta name="description" content="y"></head>' +
      '<body><div id="app"><!--app-html--></div></body></html>';
    const sample = {
      v: 2 as const,
      compiler: '0.1.0',
      records: {},
      links: {},
      lists: {},
      pages: {},
      fetchedAt: 0,
    };
    const rendered = inject(
      template,
      {
        html: '<p>reads $&lt;variable&gt; and $&amp; literally</p>',
        cache: sample,
        title: 'Errors $&',
        description: 'Reads $&lt;variable&gt; "quoted"',
        canonical: 'https://flamme.hebilicious.workers.dev/errors/FLM3022',
      },
      '/errors/FLM3022',
    );
    expect(rendered).toContain('reads $&lt;variable&gt; and $&amp; literally');
    expect(rendered).not.toContain('<!--app-html-->lt;variable&gt;');
    expect(rendered).toContain('<title>Errors $&amp;</title>');
    expect(rendered).toContain('content="Reads $&amp;lt;variable&amp;gt; &quot;quoted&quot;"');
    expect(rendered).toContain(
      '<link rel="canonical" href="https://flamme.hebilicious.workers.dev/errors/FLM3022" />',
    );

    const scriptMatch = /<script>([\s\S]*?)<\/script>/u.exec(rendered);
    expect(scriptMatch?.[1]).toBeDefined();

    const prevHydrate = globalThis.flammeHydrate;
    const prevRoute = globalThis.flammeHydrateRoute;
    try {
      runInThisContext(scriptMatch?.[1] ?? '');
      expect(readHydratePayload('/errors/FLM3022')).toEqual(sample);
      expect(readHydratePayload('/errors/FLM3022/')).toEqual(sample);
      expect(readHydratePayload('/')).toBeUndefined();
      expect(readHydratePayload('/errors/flm3022')).toBeUndefined();
    } finally {
      globalThis.flammeHydrate = prevHydrate;
      globalThis.flammeHydrateRoute = prevRoute;
    }
  });
});
