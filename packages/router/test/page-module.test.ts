/**
 * `+page.ts` / `+layout.ts` as a page-query surface (REQ-1, REQ-2).
 *
 * A page's query comes from `+page.gql` or from the `Page` export of `+page.ts`
 * (and symmetrically for layouts). The second surface is what lets two pages
 * share one document: each page module imports the same document and the plan
 * gets two loaders over one artifact.
 */

import { resolveConfig, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import { planRoutes, type PlanRoutesInput, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA = 'type Query { species(id: Int): Species } type Species { id: ID }';

const CONFIG = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app');

/** The pages tree: one `+page.ts` per page, three of them sharing documents. */
const FILES: Readonly<Record<string, string>> = {
  '/app/src/pages/index.vue': '<template><h1>Home</h1></template>',
  '/app/src/pages/+page.ts': `import { HomeDocument } from '../documents/home.js'

export const Page = HomeDocument
`,
  '/app/src/pages/a.vue': '<template><p>a</p></template>',
  '/app/src/pages/a/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query A { species(id: 1) { id } }\`
`,
  '/app/src/pages/b.vue': '<template><p>b</p></template>',
  '/app/src/pages/b/+page.ts': `import { SharedDocument } from '../../documents/shared.js'

export const Page = SharedDocument
`,
  '/app/src/pages/c.vue': '<template><p>c</p></template>',
  '/app/src/pages/c/+page.ts': `import { SharedDocument } from '../../documents/shared.js'

export const Page = SharedDocument
`,
  // both surfaces in one directory: the document file wins
  '/app/src/pages/d.vue': '<template><p>d</p></template>',
  '/app/src/pages/d/+page.gql': 'query D { species(id: 1) { id } }',
  '/app/src/pages/d/+page.ts': `import { graphql } from '$flamme'

export const Page = graphql\`query DModule { species(id: 2) { id } }\`
`,
  // a page module that exports no Page: no loader, no crash
  '/app/src/pages/e.vue': '<template><p>e</p></template>',
  '/app/src/pages/e/+page.ts': 'export const unrelated = 1\n',
  // layouts are symmetric
  '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/+layout.ts': `import { LayoutDocument } from '../documents/layout.js'

export const Page = LayoutDocument
`,
};

/** Builds one `RawDocument` the way `extractProject` would. */
function document(
  relativePath: string,
  name: string,
  raw: string,
  surface: RawDocument['surface'],
  kind: 'query' | 'fragment' = 'query',
): RawDocument {
  return {
    name,
    kind,
    raw,
    file: `/app/${relativePath}`,
    relativePath,
    surface,
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: [],
    ast: parse(raw),
    source: raw,
  };
}

const DOCUMENTS: readonly RawDocument[] = [
  document('src/documents/home.ts', 'Home', 'query Home { species(id: 1) { id } }', 'tag'),
  document('src/pages/+page.ts', 'HomeRef', 'query HomeRef { species(id: 1) { id } }', 'tag'),
  document('src/pages/a/+page.ts', 'A', 'query A { species(id: 1) { id } }', 'tag'),
  document('src/documents/shared.ts', 'Shared', 'query Shared { species(id: 3) { id } }', 'tag'),
  document('src/pages/d/+page.gql', 'D', 'query D { species(id: 1) { id } }', 'file'),
  document('src/pages/d/+page.ts', 'DModule', 'query DModule { species(id: 2) { id } }', 'tag'),
  document(
    'src/documents/layout.ts',
    'Layout',
    'query Layout { species(id: 4) { id } }',
    'tag',
  ),
];

const INPUT: PlanRoutesInput = {
  config: CONFIG,
  projectDir: '/app',
  runtimeDir: '/app/.flamme',
  files: FILES,
  documents: DOCUMENTS,
  artifacts: DOCUMENTS.map((entry) => entry.name),
};

function plan(overrides: Partial<PlanRoutesInput> = {}): RoutePlan {
  return planRoutes({ ...INPUT, ...overrides });
}

function record(planned: RoutePlan, name: string): RoutePlan['routes'][number] {
  const found = planned.routes.find((route) => route.name === name);
  if (found === undefined) {
    throw new Error(
      `no route named "${name}"; planned: ${planned.routes.map((route) => route.name).join(', ')}`,
    );
  }
  return found;
}

describe('a page module as the loader surface', () => {
  it('uses the document a Page import resolves to', () => {
    const loaders = record(plan(), 'index').loaders;
    expect(loaders.map((loader) => loader.document)).toEqual(['Home']);
    expect(loaders[0]?.surface).toBe('page-module');
    expect(loaders[0]?.source).toBe('src/pages/+page.ts');
  });

  it('uses the document of an inline graphql() Page tag', () => {
    const loaders = record(plan(), 'a').loaders;
    expect(loaders.map((loader) => loader.document)).toEqual(['A']);
    expect(loaders[0]?.source).toBe('src/pages/a/+page.ts');
  });

  it('gives two pages two loaders over one shared artifact', () => {
    const planned = plan();
    const b = record(planned, 'b');
    const c = record(planned, 'c');
    expect(b.loaders.map((loader) => loader.document)).toEqual(['Shared']);
    expect(c.loaders.map((loader) => loader.document)).toEqual(['Shared']);
    expect(b.loaders[0]?.source).toBe('src/pages/b/+page.ts');
    expect(c.loaders[0]?.source).toBe('src/pages/c/+page.ts');
  });

  it('keeps a page with a module that exports no Page free of a loader', () => {
    expect(record(plan(), 'e').loaders).toEqual([]);
  });

  it('prefers the document file when a directory has both surfaces', () => {
    const loaders = record(plan(), 'd').loaders;
    expect(loaders.map((loader) => loader.document)).toEqual(['D']);
    expect(loaders[0]?.surface).toBe('file');
  });

  it('reads a layout module exactly like a page module', () => {
    const loaders = record(plan(), '+layout').loaders;
    expect(loaders.map((loader) => loader.document)).toEqual(['Layout']);
    expect(loaders[0]?.source).toBe('src/pages/+layout.ts');
  });

  it('reports a route whose loader document has no artifact', () => {
    const planned = plan({ artifacts: ['Home', 'A', 'Layout'] });
    const warning = planned.warnings.find(
      (entry) => entry.code === 'FLM3002' && entry.message.includes('"Shared"'),
    );
    expect(warning).toBeDefined();
  });
});
