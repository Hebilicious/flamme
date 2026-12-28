/**
 * Verifies route document composition does not rely on `OperationTypeNode` as a runtime enum,
 * which is type-only in `graphql@15`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig, type RawDocument } from '@flamme-graphql/core';
import { parse } from 'graphql';

function extractedDocument(name: string, raw: string, relativePath: string): RawDocument {
  return {
    name,
    kind: 'query',
    raw,
    file: `/app/${relativePath}`,
    relativePath,
    surface: 'file',
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: Array.from({ length: raw.length + 1 }, (_, index) => index),
    ast: parse(raw),
    source: raw,
  };
}

describe('compose-documents graphql@15 compatibility', () => {
  afterEach(() => {
    vi.doUnmock('graphql');
    vi.resetModules();
  });

  it('composes a route query when graphql omits the runtime OperationTypeNode enum', async () => {
    vi.resetModules();
    vi.doMock('graphql', async () => {
      const actual = await vi.importActual<Record<string, unknown>>('graphql');
      const { OperationTypeNode: _omitted, ...withoutEnum } = actual;
      return withoutEnum;
    });

    const { planRoutes } = await import('../src/routes-plan.js');
    const { planComposition } = await import('../src/compose-documents.js');

    const config = resolveConfig({ schema: 'type Query { a: String b: String }' }, '/app');
    const layoutRaw = 'query Layout { a }';
    const pageRaw = 'query Page { b }';
    const documents: readonly RawDocument[] = [
      extractedDocument('Layout', layoutRaw, 'src/pages/+layout.gql'),
      extractedDocument('Page', pageRaw, 'src/pages/index/+page.gql'),
    ];
    const plan = planRoutes({
      config,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
        '/app/src/pages/+layout.gql': layoutRaw,
        '/app/src/pages/index/+page.vue': '<template><div /></template>',
        '/app/src/pages/index/+page.gql': pageRaw,
      },
      documents,
    });

    const composition = planComposition({ plan, documents, config });
    expect(composition.errors).toEqual([]);
    expect(composition.documents).toHaveLength(1);
    expect(composition.documents[0]?.raw).toMatch(/^query Route/u);
    expect(composition.documents[0]?.raw).toContain('b');
  });
});
