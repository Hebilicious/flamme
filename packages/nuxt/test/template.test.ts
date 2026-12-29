/**
 * `#build/flamme.mjs`: the build's clients, the page registry import and the module's options, as the
 * runtime plugin imports them.
 */
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { PAYLOAD_KEY, clientTemplate } from '../src/template.js';

/** Evaluates the generated `#build/flamme.mjs` module with stubbed imports and returns its `local` factory. */
function evalLocalFactory(source: string): (name?: string) => unknown {
  const body = source
    .replace(/^\s*import\b[^\n]*$/gmu, '')
    .replace(/\bexport\s+const\s+/gu, 'const ');
  const evaluated: unknown = runInNewContext(`(() => {\n${body}\nreturn local;\n})()`, {
    createLocalFirst: (options: Record<string, unknown>) => options,
    DEFAULT_KEY: 'flamme.local.v1',
    cacheKeys: {},
    cacheMerge: [],
    defaultKeys: [],
    schemaHash: '',
    keys0: {},
    mergeTypes0: [],
    defaults0: [],
    schemaHash0: '',
    keys1: {},
    mergeTypes1: [],
    defaults1: [],
    schemaHash1: '',
  });
  if (typeof evaluated !== 'function') {
    throw new Error('expected generated local export to be a factory function');
  }
  return (name?: string): unknown => Reflect.apply(evaluated, undefined, [name]);
}

describe('the #build/flamme.mjs template', () => {
  it('imports one schema’s keys from $flamme and registers the pages', () => {
    const source = clientTemplate({
      clients: undefined,
      forwardHeaders: ['cookie'],
      forwardHeadersTo: [],
      prefetchLinks: true,
    });
    expect(source).not.toContain('@flamme-graphql/local');
    expect(source).toBe(
      [
        "import { cacheKeys, cacheMerge, defaultKeys, schemaHash } from '$flamme'",
        "import '$flamme/routes'",
        '',
        `export const payloadKey = "${PAYLOAD_KEY}"`,
        'export const forwardHeaders = ["cookie"]',
        'export const forwardHeadersTo = []',
        'export const prefetchLinks = true',
        'export const devtools = true',
        'export const local = false',
        'export const clients = [{ name: undefined, keys: cacheKeys, mergeTypes: cacheMerge, defaultKeys, schemaHash }]',
        '',
      ].join('\n'),
    );
  });

  it('imports each client’s keys from its own barrel and namespaces default local keys per client', () => {
    const source = clientTemplate({
      clients: ['shop', 'cms'],
      forwardHeaders: [],
      forwardHeadersTo: ['https://api.example.com'],
      prefetchLinks: false,
      devtools: false,
      local: true,
    });
    expect(source).toContain('export const forwardHeadersTo = ["https://api.example.com"]');
    expect(source).toContain(
      'import { cacheKeys as keys0, cacheMerge as mergeTypes0, defaultKeys as defaults0, schemaHash as schemaHash0 } from "$flamme/shop"',
    );
    expect(source).toContain(
      'import { cacheKeys as keys1, cacheMerge as mergeTypes1, defaultKeys as defaults1, schemaHash as schemaHash1 } from "$flamme/cms"',
    );
    expect(source).toContain(
      "import { createLocalFirst, DEFAULT_KEY } from '@flamme-graphql/local'",
    );
    expect(source).toContain('export const prefetchLinks = false');
    expect(source).toContain('export const devtools = false');
    expect(source).toContain(
      'export const clients = [{ name: "shop", keys: keys0, mergeTypes: mergeTypes0, defaultKeys: defaults0, schemaHash: schemaHash0 }, { name: "cms", keys: keys1, mergeTypes: mergeTypes1, defaultKeys: defaults1, schemaHash: schemaHash1 }]',
    );

    const factory = evalLocalFactory(source);
    expect(factory(undefined)).toEqual({});
    expect(factory('shop')).toEqual({ key: 'flamme.local.v1.shop' });
    expect(factory('cms')).toEqual({ key: 'flamme.local.v1.cms' });
  });

  it('serializes NuxtLocalOptions while omitting non-finite numeric defaults and namespacing per client', () => {
    const source = clientTemplate({
      clients: undefined,
      forwardHeaders: ['cookie'],
      forwardHeadersTo: [],
      prefetchLinks: true,
      local: {
        key: 'app.local.v1',
        maxAge: 60_000,
        queryMaxAge: { Site: 5_000 },
        maxBytes: 1024 * 1024,
        maxAttempts: Number.POSITIVE_INFINITY,
        retry: { initialDelayMs: 500, maxDelayMs: 5_000, factor: 2 },
        user: 'u-1',
      },
    });
    expect(source).toContain(
      "import { createLocalFirst, DEFAULT_KEY } from '@flamme-graphql/local'",
    );
    const factory = evalLocalFactory(source);
    expect(factory(undefined)).toEqual({
      key: 'app.local.v1',
      retry: { initialDelayMs: 500, maxDelayMs: 5_000, factor: 2 },
      user: 'u-1',
      maxAge: 60_000,
      queryMaxAge: { Site: 5_000 },
      maxBytes: 1024 * 1024,
    });
    expect(factory('shop')).toEqual({
      key: 'app.local.v1.shop',
      retry: { initialDelayMs: 500, maxDelayMs: 5_000, factor: 2 },
      user: 'u-1',
      maxAge: 60_000,
      queryMaxAge: { Site: 5_000 },
      maxBytes: 1024 * 1024,
    });
  });
});
