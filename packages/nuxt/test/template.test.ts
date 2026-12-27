/**
 * `#build/flamme.mjs`: the build's clients, the page registry import and the module's options, as the
 * runtime plugin imports them.
 */
import { describe, expect, it } from 'vitest';

import { PAYLOAD_KEY, clientTemplate } from '../src/template.js';

describe('the #build/flamme.mjs template', () => {
  it('imports one schema’s keys from $flamme and registers the pages', () => {
    const source = clientTemplate({
      clients: undefined,
      forwardHeaders: ['cookie'],
      forwardHeadersTo: [],
      prefetchLinks: true,
    });
    expect(source).toBe(
      [
        "import { cacheKeys, defaultKeys, schemaHash } from '$flamme'",
        "import '$flamme/routes'",
        '',
        `export const payloadKey = "${PAYLOAD_KEY}"`,
        'export const forwardHeaders = ["cookie"]',
        'export const forwardHeadersTo = []',
        'export const prefetchLinks = true',
        'export const devtools = true',
        'export const local = false',
        'export const clients = [{ name: undefined, keys: cacheKeys, defaultKeys, schemaHash }]',
        '',
      ].join('\n'),
    );
  });

  it('imports each client’s keys from its own barrel', () => {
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
      'import { cacheKeys as keys0, defaultKeys as defaults0, schemaHash as schemaHash0 } from "$flamme/shop"',
    );
    expect(source).toContain(
      'import { cacheKeys as keys1, defaultKeys as defaults1, schemaHash as schemaHash1 } from "$flamme/cms"',
    );
    expect(source).toContain(
      "import { createLocalFirst, DEFAULT_KEY } from '@flamme-graphql/local'",
    );
    expect(source).toContain('export const prefetchLinks = false');
    expect(source).toContain('export const devtools = false');
    expect(source).toContain(
      'export const local = (name) => createLocalFirst(name === undefined ? {} : { key: `${DEFAULT_KEY}.${name}` })',
    );
    expect(source).toContain(
      'export const clients = [{ name: "shop", keys: keys0, defaultKeys: defaults0, schemaHash: schemaHash0 }, { name: "cms", keys: keys1, defaultKeys: defaults1, schemaHash: schemaHash1 }]',
    );
  });

  it('serializes NuxtLocalOptions while omitting non-finite numeric defaults', () => {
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
    const match =
      /^export const local = \(name\) => createLocalFirst\(\{ \.\.\.\((.+)\), \.\.\.\(name === undefined/mu.exec(
        source,
      );
    expect(match).not.toBeNull();
    expect(JSON.parse(match?.[1] ?? 'null')).toEqual({
      key: 'app.local.v1',
      retry: { initialDelayMs: 500, maxDelayMs: 5_000, factor: 2 },
      user: 'u-1',
      maxAge: 60_000,
      queryMaxAge: { Site: 5_000 },
      maxBytes: 1024 * 1024,
    });
  });
});
