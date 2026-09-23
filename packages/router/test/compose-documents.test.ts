/**
 * The route composer: one composed query per route record
 * (`research/route-composition-design.md` §2).
 *
 * The fixture is a real three-record chain planned by `planRoutes` (a root layout, a page and a
 * nested route group), so the chain arithmetic, the participant order and the naming are the
 * planner's own and not restated here. Each merge rule is asserted on the printed document, and a
 * rule that cannot merge asserts both the diagnostic and the absence of a composed document: the
 * record then keeps one request per document. The one case that needs the compiled artifact (the
 * conditional selection a cache write and read exercise) compiles the project plus the composed
 * synthetic document through `compileDocuments`, so it reads the compiler's own IR.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  base36,
  compileDocuments,
  extractProject,
  fnv1a32,
  resolveConfig,
  toPosix,
  type IrDocument,
  type RawDocument,
} from '@flamme/core';
import type { Artifact } from '@flamme/runtime';
import { createClient } from '@flamme/runtime';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import {
  composedDocumentName,
  composedRecordsOf,
  composesRecord,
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

/** One throwaway project on disk: what the compiler reads, and the page tree the planner reads. */
interface TempProject {
  /** The project root, absolute. */
  readonly dir: string;
  /** Every file, as absolute posix path -> its text, the shape `planRoutes` takes. */
  readonly files: Readonly<Record<string, string>>;
  dispose(): Promise<void>;
}

/** Writes one temp project from posix relative path -> text. */
async function createTempProject(files: Readonly<Record<string, string>>): Promise<TempProject> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-compose-documents-'));
  const absolute: Record<string, string> = {};
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      const target = join(dir, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
      absolute[toPosix(target)] = content;
    }),
  );
  return { dir, files: absolute, dispose: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * The emitted artifact module of one compiled document: the compiler's IR plus the emitter's own
 * literal members, which is the one boundary a test that needs the runtime handle restates.
 */
function artifactOf(document: IrDocument): Artifact<'query'> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the artifact module is the IR document plus the emitter's literals
  return { ...document, stripVariables: [] } as unknown as Artifact<'query'>;
}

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
  '/app/src/pages/[slug]/+layout.vue': '<template><slot /></template>',
  '/app/src/pages/[slug]/+layout.gql': '',
  '/app/src/pages/[slug]/(body)/+layout.vue': '<template><slot /></template>',
  '/app/src/pages/[slug]/(body)/+layout.gql': '',
};

/** The documents of that tree, with the merge case under test applied to each. */
function chainDocuments(input: {
  readonly layout: string;
  readonly page: string;
  readonly group: string;
}): readonly RawDocument[] {
  return [
    extractedDocument('Chrome', input.layout, 'src/pages/+layout.gql'),
    extractedDocument('DocPage', input.page, 'src/pages/[slug]/+layout.gql'),
    extractedDocument('Body', input.group, 'src/pages/[slug]/(body)/+layout.gql'),
  ];
}

/** Plans the tree and composes it. */
function compose(
  input: { readonly layout: string; readonly page: string; readonly group?: string },
  overrides: { readonly compose?: 'route' | 'document' } = {},
): RouteComposition {
  const config = resolveConfig(
    {
      schema: SCHEMA,
      include: ['src/**/*'],
      ...(overrides.compose === undefined ? {} : { routing: { compose: overrides.compose } }),
    },
    '/app',
  );
  const docs = chainDocuments({
    layout: input.layout,
    page: input.page,
    group: input.group ?? 'query Body($slug: String!) { species(id: 1) { id } }',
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
  const entry = composedRecordsOf(composition, record)[0];
  if (entry === undefined) {
    throw new Error(`the record "${record}" did not compose`);
  }
  const source = composition.documents.find((document) => document.name === entry.name);
  if (source === undefined) {
    throw new Error(`the composed document of "${record}" is missing`);
  }
  return source.raw;
}

/** The single composition of one record: the shape every single-schema test asserts. */
function firstComposed(
  composition: Parameters<typeof composedRecordsOf>[0],
  record: string,
): ReturnType<typeof composedRecordsOf>[number] | undefined {
  return composedRecordsOf(composition, record)[0];
}


describe('composition per client', () => {
  it('composes one document per client, named and hashed with its client', () => {
    const config = resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app');
    // A chain whose participants span two schemas: the root layout and the page's layout are the
    // shop's documents, the route group's is the CMS's.
    const shopDocuments = [
      { ...extractedDocument('Chrome', 'query Chrome { site }', 'src/pages/+layout.gql'), client: 'shop' },
      {
        ...extractedDocument('ShopPage', 'query ShopPage { site }', 'src/pages/[slug]/+layout.gql'),
        client: 'shop',
      },
    ];
    const cmsDocuments = [
      {
        ...extractedDocument('CmsPage', 'query CmsPage { site }', 'src/pages/[slug]/(body)/+layout.gql'),
        client: 'cms',
      },
    ];
    const documents = [...shopDocuments, ...cmsDocuments];
    const plan = planRoutes({
      config,
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: FILES,
      documents,
    });
    const composition = planComposition({
      plan,
      documents,
      config,
      clients: [
        { name: 'shop', documents: shopDocuments },
        { name: 'cms', documents: cmsDocuments },
      ],
    });

    const records = composedRecordsOf(composition, '[slug].(body).+layout');
    expect(records.map((record) => record.client)).toEqual(['shop', 'cms']);
    // Two operations against two schemas: different names, so different artifacts and hashes.
    expect(records[0]?.name).not.toBe(records[1]?.name);
    expect(records[0]?.chain).toEqual(['Chrome', 'ShopPage']);
    expect(records[1]?.chain).toEqual(['CmsPage']);
    for (const record of records) {
      const entry = composition.documents.find((document) => document.name === record.name);
      expect(entry?.client).toBe(record.client);
      expect(entry?.record).toBe('[slug].(body).+layout');
      // The printed operation name is the artifact name the compiler emits: the planner and the
      // emitter must spell the client-qualified name the same way, or the route table imports a
      // module no run wrote.
      expect(entry?.raw).toContain(`query ${record.name}`);
    }
    // The single-schema names are unchanged: a project that adds `clients` renames its composed
    // artifacts because they are different operations, and only then.
    expect(composedDocumentName('[slug].(body).+layout')).toBe(
      'Route_slug___body___layout_' + base36(fnv1a32('[slug].(body).+layout'), 6),
    );
    expect(records[0]?.name).toContain('_shop_');
    expect(records[1]?.name).toContain('_cms_');
  });
});

describe('the composed document', () => {
  it('is the chain of participant documents, in chain order', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });

    // the deepest record carries the whole chain
    const deepest = firstComposed(composition, '[slug].(body).+layout');
    expect(deepest?.chain).toEqual(['Chrome', 'DocPage', 'Body']);
    const raw = composed(composition, '[slug].(body).+layout');
    expect(raw).toContain('query Route_slug___body___layout_');
    expect(raw).toContain('site');
    expect(raw).toContain('species(id: 1)');
    // the page record's own composition is the layout plus the page, not the group
    expect(composedRecordsOf(composition, '[slug].+layout')[0]?.chain).toEqual(['Chrome', 'DocPage']);
    expect(composed(composition, '[slug].+layout')).not.toContain('species');
  });

  it('names the composed document Route<Sanitized(record)>_<base36(fnv1a32(record), 6)>', () => {
    // the hash covers the record name alone, so adding a route never renames an existing artifact
    expect(composedDocumentName('index')).toBe('Routeindex_1pcgrc');
    expect(composedDocumentName('[slug].+layout')).toMatch(/^Route_slug___layout_[0-9a-z]{6}$/u);
    expect(composedDocumentName('[slug].(body).+layout')).toMatch(/^Route_slug___body___layout_[0-9a-z]{6}$/u);
    expect(composedDocumentName('[slug].+layout')).toBe(composedDocumentName('[slug].+layout'));
  });

  it('lives at <runtimeDir>/composed/<Name>.composed.gql and names its participants', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
    });
    const source = composition.documents.find((entry) => entry.record === '[slug].+layout');
    expect(source?.relativePath).toBe(`.flamme/composed/${String(source?.name)}.composed.gql`);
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
    expect(composition.byRecord.size).toBe(0);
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
    expect(composedRecordsOf(composition, 'plain')[0]?.chain).toEqual(['Chrome']);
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
    const raw = composed(composition, '[slug].+layout');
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
    const raw = composed(composition, '[slug].(body).+layout');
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
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
    expect(composesRecord(composition, '[slug].(body).+layout')).toBe(false);
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3013');
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toContain('response key "species"');
    expect(warning?.message).toContain('src/pages/+layout.gql');
    expect(warning?.message).toContain('src/pages/[slug]/+layout.gql');
    expect(warning?.message).toContain('FLM3013');
    expect(warning?.location.file).toBe('src/pages/+layout.gql');
    expect(warning?.related?.[0]?.location.file).toBe('src/pages/[slug]/+layout.gql');
    // the layout composes on its own: its chain has one participant
    expect(composedRecordsOf(composition, '+layout')[0]?.chain).toEqual(['Chrome']);
  });

  it('falls back when one response key names two different fields', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { site: species(id: 1) { id } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
    expect(composition.warnings.some((entry) => entry.code === 'FLM3013')).toBe(true);
  });

  it('prints both occurrences when only one participant selects the key conditionally', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!, $x: Boolean!) { site { name @include(if: $x) } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug].+layout');
    // Both occurrences print, so the server's CollectFields includes the field for the
    // unconditional participant whatever `$x` is (design §2.6). Merging them into the
    // conditional occurrence would drop `name` from the layout's own read when `$x` is false.
    expect(raw).toMatch(/site \{\s*name\s*\n\s*name @include\(if: \$x\)\s*\n\s*\}/u);
  });

  it('prints both occurrences when the two conditions differ', () => {
    const composition = compose({
      layout: 'query Chrome($x: Boolean!) { site { name @include(if: $x) } }',
      page: 'query DocPage($slug: String!, $y: Boolean!) { site { name @include(if: $y) } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    // Identical field and arguments, different conditions: legal GraphQL, and the union of the
    // two occurrences is what each participant asked for. Not a response-key conflict.
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug].+layout');
    expect(raw).toContain('name @include(if: $x)');
    expect(raw).toContain('name @include(if: $y)');
  });

  it('still falls back when two conditions disagree about the arguments', () => {
    const composition = compose({
      layout: 'query Chrome($x: Boolean!) { species(id: 1) @include(if: $x) { id } }',
      page: 'query DocPage($slug: String!, $y: Boolean!) { species(id: 2) @include(if: $y) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    // the conditions differ, so both occurrences would print; the arguments differ, so that is a
    // response-key conflict the composer still has to report (§2.1)
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
    expect(composition.warnings.some((entry) => entry.code === 'FLM3013')).toBe(true);
  });

  it('falls back when the conflict is nested under two different conditions', () => {
    const composition = compose({
      layout: 'query Chrome($x: Boolean!) { site @include(if: $x) { species(id: 1) { id } } }',
      page: 'query DocPage($slug: String!, $y: Boolean!) { site @include(if: $y) { species(id: 2) { id } } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    // The two `site` occurrences print, and the server collects both into one response shape, so
    // the conflicting `species` under them would be an `OverlappingFieldsCanBeMerged` error the
    // composer's own probe has to surface as the FLM3013 fallback instead.
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
    const warning = composition.warnings.find((entry) => entry.code === 'FLM3013');
    expect(warning?.message).toContain('response key "species"');
  });

  it('merges two occurrences that carry the same condition into one', () => {
    const composition = compose({
      layout: 'query Chrome($x: Boolean!) { site { name @include(if: $x) } }',
      page: 'query DocPage($slug: String!, $x: Boolean!) { site { name @include(if: $x) } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.warnings).toEqual([]);
    expect(composed(composition, '[slug].+layout').match(/name/gu)).toHaveLength(1);
  });

  it('keeps both occurrences of different response keys', () => {
    const composition = compose({
      layout: 'query Chrome { site { name } }',
      page: 'query DocPage($slug: String!) { brand: site { tagline } }',
      group: 'query Body($slug: String!) { species(id: 1) { id } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug].+layout');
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
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
  });

  it('keeps the default when only one participant declares one', () => {
    const composition = compose({
      layout: 'query Chrome($slug: String! = "home") { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.warnings).toEqual([]);
    expect(composed(composition, '[slug].+layout')).toContain('$slug: String! = "home"');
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
    expect(composed(composition, '[slug].+layout')).toContain('$slug: String! = "home"');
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
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
  });

  it('rewrites every unlabelled @defer to a participant-stable label', () => {
    const composition = compose({
      layout: 'query Chrome { ...ChromeParts @defer }',
      page: 'query DocPage($slug: String!) { species(id: 1) { ...SpeciesParts @defer } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug].+layout');
    expect(raw).toContain('label: "Chrome_1"');
    expect(raw).toContain('label: "DocPage_1"');
  });

  it('derives a label that no participant already uses explicitly', () => {
    const composition = compose({
      // the layout's explicit label is exactly what the page's unlabelled target would derive
      layout: 'query Chrome { ...ChromeParts @defer(label: "DocPage_1") }',
      page: 'query DocPage($slug: String!) { species(id: 1) { ...SpeciesParts @defer } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    // composing must not fail the build with FLM1026 (labels are unique in the composed document)
    expect(composition.warnings).toEqual([]);
    const raw = composed(composition, '[slug].+layout');
    expect(raw.match(/label: "DocPage_1"/gu)).toHaveLength(1);
    expect(raw).toContain('label: "DocPage_2"');
  });
});

describe('an operation-level directive', () => {
  it('carries the maximum of the participants’ cache policies and the OR of partial', () => {
    const composition = compose({
      layout: 'query Chrome @cache(policy: CacheOrNetwork) { site { name } }',
      page: 'query DocPage($slug: String!) @cache(policy: NetworkOnly) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const raw = composed(composition, '[slug].+layout');
    expect(raw).toContain('@cache(policy: NetworkOnly)');
    // a participant that always fetches is reported: its component read issues its own request
    expect(composition.warnings.some((entry) => entry.code === 'FLM3014')).toBe(true);
  });

  it('drops a conflicting @dedupe, warns FLM3014 and still composes (design §2.7)', () => {
    const composition = compose({
      layout: 'query Chrome @dedupe(match: variables, cancelFirst: true) { site { name } }',
      page: 'query DocPage($slug: String!) @dedupe(match: id) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    const warning = composition.warnings.find(
      (entry) => entry.code === 'FLM3014' && entry.message.includes('@dedupe'),
    );
    expect(warning?.message).toContain('carries none');
    // one request per navigation is the point of composition: the composed operation carries no
    // @dedupe and the runtime default applies, exactly as the warning and the design say
    const raw = composed(composition, '[slug].+layout');
    expect(raw).not.toContain('@dedupe');
    expect(composedRecordsOf(composition, '[slug].+layout')[0]?.chain).toEqual(['Chrome', 'DocPage']);
  });

  it('copies one participant’s @dedupe', () => {
    const composition = compose({
      layout: 'query Chrome @dedupe(match: id) { site { name } }',
      page: 'query DocPage($slug: String!) { species(id: 1) { id } }',
      group: 'query Body($slug: String!) { site { tagline } }',
    });
    expect(composesRecord(composition, '[slug].+layout')).toBe(true);
    expect(composed(composition, '[slug].+layout')).toContain('@dedupe(match: id)');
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
    expect(composesRecord(composition, '[slug].+layout')).toBe(false);
  });
});

describe('a conditional selection on a shared response key', () => {
  /** A keyed `Site`, so `name` is addressable in the cache and a missing write is observable. */
  const CONDITIONAL_SCHEMA = 'type Query { site: Site } type Site { id: ID! name: String! }';

  /**
   * The compiled composed artifact and the layout's own read handle, for the reviewer's repro: a
   * layout that selects `site { id name }` unconditionally and a page that selects `name` under
   * `@include(if: $x)`.
   *
   * The composed document is the composer's own (`planComposition` over the compiler's extraction)
   * and it is compiled by the real compiler through `compileDocuments(config, { routeDocuments })`,
   * so the selection the cache writes and the layout reads is the IR the product ships.
   */
  async function artifacts(): Promise<{
    readonly composed: Artifact<'query'>;
    readonly chrome: Artifact<'query'>;
  }> {
    const project = await createTempProject({
      'src/pages/index.vue': '<template><RouterView /></template>\n',
      'src/pages/+layout.vue': '<template><RouterView /></template>\n',
      'src/pages/+layout.gql': 'query Chrome { site { id name } }\n',
      'src/pages/[slug].vue': '<template><RouterView /></template>\n',
      'src/pages/[slug]/+layout.vue': '<template><slot /></template>\n',
      'src/pages/[slug]/+layout.gql':
        'query DocPage($x: Boolean!) { site { name @include(if: $x) } }\n',
    });
    try {
      const config = resolveConfig(
        { schema: CONDITIONAL_SCHEMA, include: ['src/**/*'] },
        project.dir,
      );
      const extraction = await extractProject(config, {});
      const plan = planRoutes({
        config,
        projectDir: toPosix(config.projectDir),
        runtimeDir: toPosix(config.runtimeDir),
        files: project.files,
        documents: extraction.documents,
      });
      const composition = planComposition({ plan, documents: extraction.documents, config });
      const source = composition.documents.find((entry) => entry.record === '[slug].+layout');
      if (source === undefined) {
        throw new Error('the conditional fixture did not compose');
      }
      const compiled = await compileDocuments(config, { routeDocuments: [source] });
      // the composed document's own duplicate response key is legal: the real compiler has to
      // validate and emit it, which is what the whole test is about
      const failed = compiled.diagnostics.filter((entry) => entry.severity === 'error');
      if (failed.length > 0) {
        throw new Error(
          `the conditional fixture did not compile: ${failed.map((entry) => `${entry.code} ${entry.message}`).join('; ')}`,
        );
      }
      const composedDocument = compiled.documents.find((document) => document.name === source.name);
      const chrome = compiled.documents.find((document) => document.name === 'Chrome');
      if (composedDocument === undefined || chrome === undefined) {
        throw new Error(
          `the compiler returned no "${composedDocument === undefined ? source.name : 'Chrome'}" document`,
        );
      }
      return { composed: artifactOf(composedDocument), chrome: artifactOf(chrome) };
    } finally {
      await project.dispose();
    }
  }

  it('lets the unconditional participant read its field after the composed write', async () => {
    const { composed: composedArtifact, chrome } = await artifacts();
    // The server answers the composed document: `name` is present because the unconditional
    // occurrence asks for it whatever `$x` is. The write goes through the composed artifact's own
    // selection, exactly as the composed loader's request does.
    const client = createClient({ fetch: () => Promise.reject(new Error('no transport')) });
    client.cache.write({
      selection: composedArtifact.selection,
      data: { site: { id: '1', name: 'Flamme' } },
      variables: { x: false },
    });
    const read = client.readQuery(chrome, {});
    // Before the merge fix the composed selection carried `@include(if: $x)` alone, the writer
    // dropped `name` for `x = false`, and the layout's own read was `{ site: { id: '1' } }` with
    // `partial: true`: the field the layout always asks for was gone.
    expect(read.data).toEqual({ site: { id: '1', name: 'Flamme' } });
    expect(read.partial).toBe(false);
    client.dispose();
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
    expect([...composition.byRecord.keys()].toSorted()).toEqual([
      '+layout',
      '[slug]',
      '[slug].(body).+layout',
      '[slug].+layout',
      'index',
    ]);
    expect(composition.documents).toHaveLength(5);
  });
});
