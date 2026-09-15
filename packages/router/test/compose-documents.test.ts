/**
 * The route composer: one composed query per route record
 * (`research/route-composition-design.md` §2).
 *
 * The fixture is a real three-record chain planned by `planRoutes` (a root layout, a page and a
 * nested route group), so the chain arithmetic, the participant order and the naming are the
 * planner's own and not restated here. Each merge rule is asserted on the printed document, and a
 * rule that cannot merge asserts both the diagnostic and the absence of a composed document: the
 * record then keeps one request per document.
 */
import { resolveConfig, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import {
  composedDocumentName,
  planComposition,
  type PlanCompositionInput,
  type RouteComposition,
} from '../src/compose-documents.js';
import { planRoutes, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA = [
  'type Query { site: Site species(id: Int): Species }',
  'type Site { name: String tagline: String }',
  'type Species { id: ID name: String }',
].join(' ');

/** Builds one `RawDocument` the way `extractProject` would. */
function extractedDocument(name: string, raw: string, relativePath: string): RawDocument {
  const ast = parse(raw);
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
    ast,
    source: raw,
  };
}

/** The convention tree: a root layout, a page and a route group nested in the page. */
const FILES: Readonly<Record<string, string>> = {
  // the root index page is what makes the root layout a record of its own (FLM3001 otherwise)
  '/app/src/pages/index.vue': '<template><RouterView /></template>',
  '/app/src/pages/+layout.vue': '<template><RouterView /></template>',
  '/app/src/pages/+layout.gql': '',
  '/app/src/pages/[slug].vue': '<template><RouterView /></template>',
  '/app/src/pages/[slug]/+page.gql': '',
  '/app/src/pages/[slug]/(body)/+page.vue': '<template><p /></template>',
  '/app/src/pages/[slug]/(body)/+page.gql': '',
};

/** The documents of that tree, with the merge case under test applied to each. */
function documents(input: {
  readonly layout: string;
  readonly page: string;
  readonly group: string;
}): readonly RawDocument[] {
  return [
    extractedDocument('Chrome', input.layout, 'src/pages/+layout.gql'),
    extractedDocument('DocPage', input.page, 'src/pages/[slug]/+page.gql'),
    extractedDocument('Body', input.group, 'src/pages/[slug]/(body)/+page.gql'),
  ];
}

/** Plans the tree and composes it. */
function compose(
  input: { readonly layout: string; readonly page: string; readonly group?: string },
  overrides: { readonly compose?: 'route' | 'document' } = {},
): RouteComposition {
  const config = resolveConfig(
    { schema: SCHEMA, include: ['src/**/*'], ...(overrides.compose === undefined ? {} : { routing: { compose: overrides.compose } }) },
    '/app',
  );
  const docs = documents({
    layout: input.layout,
    page: input.page,
    group:
      input.group ??
      'query Body($slug: String!) { species(id: 1) { id } }',
  });
  const planInput: Parameters<typeof planRoutes>[0] = {
    config,
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files: FILES,
    documents: docs,
  };
  const plan: RoutePlan = planRoutes(planInput);
  const compositionInput: PlanCompositionInput = { plan, documents: docs, config };
  return planComposition(compositionInput);
}

/** The composed document of one record, or a failure naming the record. */
function composed(composition: RouteComposition, record: string): string {
  const entry = composition.records.get(record);
  if (entry === undefined) {
    throw new Error(`the record "${record}" did not compose`);
  }
  const source = composition.documents.find((document) => document.name === entry.name);
  if (source === undefined) {
    throw new Error(`the composed document of "${record}" is missing`);
  }
  return source.raw;
}

describe('the composed document', () => {
  it('is the chain of participant documents, in chain order', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });

    // the deepest record carries the whole chain
    const deepest = composition.records.get('[slug]/(body)');
    expect(deepest?.chain).toEqual(['Chrome', 'DocPage', 'Body']);
    const raw = composed(composition, '[slug]/(body)');
    expect(raw).toContain('query Route_slug___body__');
    expect(raw).toContain('site');
    expect(raw).toContain('species(id: 1)');
    // the page record's own composition is the layout plus the page, not the group
    expect(composition.records.get('[slug]')?.chain).toEqual(['Chrome', 'DocPage']);
    expect(composed(composition, '[slug]')).not.toContain('species');
  });

  it('names the composed document Route<Sanitized(record)>_<base36(fnv1a32(record), 6)>', () => {
    // the hash covers the record name alone, so adding a route never renames an existing artifact
    expect(composedDocumentName('index')).toBe('Routeindex_1pcgrc');
    expect(composedDocumentName('[slug]')).toMatch(/^Route_slug__[0-9a-z]{6}$/u);
    expect(composedDocumentName('[slug]/(body)')).toMatch(/^Route_slug___body__[0-9a-z]{6}$/u);
    expect(composedDocumentName('[slug]')).toBe(composedDocumentName('[slug]'));
  });

  it('lives at <runtimeDir>/composed/<Name>.composed.gql and names its participants', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
    });
    const source = composition.documents.find((entry) => entry.record === '[slug]');
    expect(source?.relativePath).toBe(
      `.flamme/composed/${String(source?.name)}.composed.gql`,
    );
    expect(source?.participants).toEqual(['Chrome', 'DocPage']);
  });

  it('is absent when routing.compose is document', () => {
    const composition = compose(
      {
        layout: 'query Chrome { site { name } }',
        page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      },
      { compose: 'document' },
    );
    expect(composition.documents).toEqual([]);
    expect(composition.records.size).toBe(0);
    expect(composition.warnings).toEqual([]);
  });

  it('keeps loaders: [] for a chain with no query', () => {
    const config = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app');
    const docs = [
      extractedDocument('Chrome', 'query Chrome { site { name } }', 'src/pages/+layout.gql'),
      // a page whose document is a fragment: no loader, so the page's chain is just the layout
      extractedDocument('Plain', 'fragment Plain on Site { name }', 'src/pages/plain/+page.gql'),
    ];
    const plan = planRoutes({
      config,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/index.vue': '',
        '/app/src/pages/+layout.vue': '',
        '/app/src/pages/+layout.gql': '',
        '/app/src/pages/plain.vue': '',
        '/app/src/pages/plain/+page.gql': '',
      },
      documents: docs,
    });
    const composition = planComposition({ plan, documents: docs, config });
    // a page with no document of its own still participates as a carrier of the layout's
    expect(composition.records.get('plain')?.chain).toEqual(['Chrome']);
  });
});

describe('recursive merge', () => {
  it('merges one response key with identical arguments and unions the sub-selections', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug]');
    // one `site` occurrence, both sub-selections in it, layout's first
    expect(raw.match(/site/gu)).toHaveLength(1);
    expect(raw).toMatch(/site \{\s*name\s*tagline\s*\}/u);
  });

  it('merges nested selections recursively', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    const raw = composed(composition, '[slug]/(body)');
    expect(raw.match(/site/gu)).toHaveLength(1);
  });
});

describe('a response-key conflict', () => {
  it('falls back with FLM3013 naming both files and both declarations', () => {
    const composition = compose({
      layout: 'query Chrome { species(id: 1) { id } }',
      page: 'query DocPage($slug: String!) { species(id: 2) { id } }',
      group: 'query Body($slug: String!) { site { name } }',
    });
    // neither the page nor the group composes: the page's conflict is in both chains
    expect(composition.records.has('[slug]')).toBe(false);
    expect(composition.records.has('[slug]/(body)')).toBe(false);
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3013');
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toContain('response key "species"');
    expect(warning?.message).toContain('src/pages/+layout.gql');
    expect(warning?.message).toContain('src/pages/[slug]/+page.gql');
    expect(warning?.message).toContain('FLM3013');
    expect(warning?.location.file).toBe('src/pages/+layout.gql');
    expect(warning?.related?.[0]?.location.file).toBe('src/pages/[slug]/+page.gql');
    // the layout composes on its own: its chain has one participant
    expect(composition.records.get('+layout')?.chain).toEqual(['Chrome']);
  });

  it('falls back when one response key names two different fields', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site: species(id: 1) { id } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.records.has('[slug]')).toBe(false);
    expect(composition.warnings.some((entry) => entry.code === 'FLM3013')).toBe(true);
  });

  it('keeps both occurrences of different response keys', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { brand: site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug]');
    expect(raw).toContain('site');
    expect(raw).toContain('brand: site');
  });
});

describe('a variable conflict', () => {
  it('falls back with FLM3011 when the same variable has two types', () => {
    const composition = compose({
      layout: 'query Chrome($slug: String!) { site { name } }',
      page: 'query DocPage($slug: Int!) { species(id: 1) { id } }',
      group: 'query Body($slug: Int!) { site { tagline } }',
    });
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3011');
    expect(warning?.message).toContain('$slug as String! and Int!');
    expect(composition.records.has('[slug]')).toBe(false);
  });

  it('keeps the default when only one participant declares one', () => {
    const composition = compose({
      layout: 'query Chrome($slug: String! = "home") { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.warnings).toEqual([]);
    expect(composed(composition, '[slug]')).toContain('$slug: String! = "home"');
  });

  it('keeps the first default and warns FLM3013 when two defaults disagree', () => {
    const composition = compose({
      layout: 'query Chrome($slug: String! = "home") { site { name } }',
      page: 'query DocPage($slug: String! = "other") { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3013');
    expect(warning?.message).toContain('different defaults');
    // the composed document still exists: this warning keeps the first default and the route composes
    expect(composed(composition, '[slug]')).toContain('$slug: String! = "home"');
  });
});

describe('a @defer label conflict', () => {
  it('falls back with FLM3012 when two participants declare the same explicit label', () => {
    const composition = compose({
      layout: 'query Chrome { ...ChromeParts @defer(label: "chrome") }',
      page: 'query DocPage($slug: String!) { species(id: 1) { ...SpeciesParts @defer(label: "chrome") } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3012');
    expect(warning?.message).toContain('label "chrome"');
    expect(composition.records.has('[slug]')).toBe(false);
  });

  it('rewrites every unlabelled @defer to a participant-stable label', () => {
    const composition = compose({
      layout: 'query Chrome { ...ChromeParts @defer }',
      page: 'query DocPage($slug: String!) { species(id: 1) { ...SpeciesParts @defer } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug]');
    expect(raw).toContain('label: "Chrome_1"');
    expect(raw).toContain('label: "DocPage_1"');
  });
});

describe('an operation-level directive', () => {
  it('carries the maximum of the participants’ cache policies and the OR of partial', () => {
    const composition = compose({
      layout: 'query Chrome @cache(policy: CacheOrNetwork) { site { name } }',
      page: 'query DocPage($slug: String!) @cache(policy: NetworkOnly) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const raw = composed(composition, '[slug]');
    expect(raw).toContain('@cache(policy: NetworkOnly)');
    // a participant that always fetches is reported: its component read issues its own request
    expect(composition.warnings.some((entry) => entry.code === 'FLM3014')).toBe(true);
  });

  it('drops a conflicting @dedupe and warns FLM3014', () => {
    const composition = compose({
      layout: 'query Chrome @dedupe(match: variables, cancelFirst: true) { site { name } }',
      page: 'query DocPage($slug: String!) @dedupe(match: id) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const warning = composition.warnings.find(
      (entry) => entry.code === 'FLM3014' && entry.message.includes('@dedupe'),
    );
    expect(warning).toBeDefined();
    expect(composition.records.has('[slug]')).toBe(false);
  });

  it('copies one participant’s @dedupe', () => {
    const composition = compose({
      layout: 'query Chrome @dedupe(match: id) { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.records.has('[slug]')).toBe(true);
    expect(composed(composition, '[slug]')).toContain('@dedupe(match: id)');
  });
});

describe('two @paginate fields', () => {
  it('falls back with FLM3015', () => {
    const composition = compose({
      layout: 'query Chrome { species(id: 1) @paginate { id } }',
      page: 'query DocPage($slug: String!) { site @paginate { name } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3015');
    expect(warning?.message).toContain('each paginate a field');
    expect(composition.records.has('[slug]')).toBe(false);
  });
});

describe('a chain whose participants are all queries', () => {
  it('composes every record in the tree', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.warnings).toEqual([]);
    expect([...composition.records.keys()].toSorted()).toEqual([
      '+layout',
      '[slug]',
      '[slug]/(body)',
      'index',
    ]);
    expect(composition.documents).toHaveLength(4);
  });
});
