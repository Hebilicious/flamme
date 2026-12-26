/**
 * The documentation, checked at the content level.
 *
 * The retired VitePress suite (`docs/site/checks/**`) asserted over built HTML: a class name, a
 * section's markup, an asset on disk. This file is the half of it that survives now that the docs are
 * read through the content module instead: which pages exist, what the proofs promise, what the prose
 * is allowed to say, which examples are marked as generated, what the service worker may fetch, what
 * the search index carries, and which API names a page is allowed to use. Nothing here asserts a DOM
 * shape, because a class name is the theme's business and not the documentation's.
 *
 * The subject is what the build ships: `.content/content.ts` as `src/content.ts` re-exports it, and
 * the app's own sources under `apps/docs/`. A fact that belongs to the built `dist/` tree (a page
 * really rendered, a link really resolved, an asset really on disk) is proved by the build and by the
 * browser check (`scripts/offline-check.ts`), not here.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import * as cli from '@flamme-graphql/cli';
import * as core from '@flamme-graphql/core';
import * as effect from '@flamme-graphql/effect';
import * as effectVue from '@flamme-graphql/effect/vue';
import * as local from '@flamme-graphql/local';
import * as localVue from '@flamme-graphql/local/vue';
import * as router from '@flamme-graphql/router';
import * as routerAuto from '@flamme-graphql/router/auto';
import * as runtime from '@flamme-graphql/runtime';
import * as vite from '@flamme-graphql/vite';
import * as vue from '@flamme-graphql/vue';
import { describe, expect, it } from 'vitest';

import {
  appDir,
  buildSearchIndex,
  contentModulePath,
  searchIndexPath,
  type SearchEntry,
  type SearchIndex,
} from '../scripts/build-content.ts';
import { GENERATION_PREFIX } from '../scripts/sw-policy.ts';
import { renderServiceWorker } from '../scripts/service-worker.ts';
import { docs, type PageContent } from '../src/content.js';
import { checkNames } from '../src/proofs/registry.js';
import { labeled } from './labeled.js';

/** Every proof the content declares, with the page that claims it. */
const declaredProofs = docs.pages.flatMap((page) => page.proofs.map((proof) => ({ page, proof })));

/** The entities the pipeline writes for ordinary characters, back to those characters. */
function decodeEntities(text: string): string {
  return text
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&middot;', '·')
    .replaceAll('&amp;', '&');
}

/** Every element `id="..."` attribute present in a rendered HTML fragment. */
function elementIdsOf(html: string): Set<string> {
  const ids = new Set<string>();
  for (const match of html.matchAll(/\bid="([^"]+)"/gu)) {
    if (match[1] !== undefined) {
      ids.add(match[1]);
    }
  }
  return ids;
}

/**
 * One page's text as a reader reads it as prose.
 *
 * A fenced block leaves its caption and its language badge in the page, an inline span carries an
 * identifier, and a figure is inline SVG written by `scripts/figures.mjs`; none of the three is a
 * sentence of this app's prose, so a rule about the prose reads past all of them. Everything else is
 * the page's text, including a callout and a table cell.
 */
function proseOf(html: string): string {
  return decodeEntities(
    html
      .replaceAll(/<figure[\s\S]*?<\/figure>/g, ' ')
      .replaceAll(/<pre[\s\S]*?<\/pre>/g, ' ')
      .replaceAll(/<header class="code-head">[\s\S]*?<\/header>/g, ' ')
      .replaceAll(/<code[\s\S]*?<\/code>/g, ' ')
      .replaceAll(/<[^>]*>/g, ' '),
  )
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** Every page's prose, computed once: the rules below read the same text. */
const prosePages: readonly { readonly slug: string; readonly prose: string }[] = docs.pages.map(
  (page) => ({ slug: page.slug, prose: proseOf(page.html) }),
);

/** A window of prose around a match, so a failure names the sentence and not only the page. */
function excerptAt(text: string, at: number, width = 60): string {
  return text.slice(Math.max(0, at - width), at + width);
}

/** Every occurrence of a pattern across the pages' prose, one entry per occurrence. */
function proseHits(
  pattern: RegExp,
  pages: readonly { readonly slug: string; readonly prose: string }[] = prosePages,
): readonly string[] {
  const found: string[] = [];
  for (const { slug, prose } of pages) {
    for (const match of prose.matchAll(pattern)) {
      found.push(`${slug}: ${excerptAt(prose, match.index)}`);
    }
  }
  return found;
}

/** One fenced block as the page carries it: its language, its caption and its text. */
interface CodeBlock {
  readonly page: string;
  readonly lang: string;
  readonly caption: string;
  readonly code: string;
}

/** The first line the emitter writes into every generated file: the banner rule's whole subject. */
const GENERATED_BANNER = '/** This file is automatically generated by Flamme. Do not edit. */';

/** One page's fenced blocks, with the parts the banner rule is about: language, caption and body. */
function codeBlocksOf(page: PageContent): readonly CodeBlock[] {
  return [...page.html.matchAll(/<div class="code-block"([^>]*)>([\s\S]*?)<\/div>/g)].map(
    (match) => {
      const attributes = match[1] ?? '';
      const body = match[2] ?? '';
      const head = /<header class="code-head">([\s\S]*?)<\/header>/.exec(body);
      const headInner = head?.[1] ?? '';
      const hasCaption = headInner.includes('class="code-path"');
      const caption = hasCaption
        ? decodeEntities(
            headInner
              .replaceAll(/<button[\s\S]*?<\/button>/g, '')
              .replaceAll(/<svg[\s\S]*?<\/svg>/g, '')
              .replaceAll(/<[^>]*>/g, ''),
          ).trim()
        : '';
      const rest = body.replace(/^<header class="code-head">[\s\S]*?<\/header>/, '');
      return {
        page: page.slug,
        lang: decodeEntities(/data-lang="([^"]*)"/.exec(attributes)?.[1] ?? ''),
        caption,
        code: decodeEntities(rest.replaceAll(/<[^>]*>/g, '')),
      };
    },
  );
}

/** Every fenced block the content ships. */
const codeBlocks = docs.pages.flatMap((page) => codeBlocksOf(page));

/** The examples that show a generated file: the caption is what marks them. */
const generatedExamples = codeBlocks.filter((block) => block.caption.includes('.flamme/'));

/** The generated-file examples that start with the banner, and the ones that do not. */
const markedExamples = generatedExamples.filter(
  (block) => block.lang !== 'json' && block.code.trimStart().startsWith(GENERATED_BANNER),
);
const unmarkedExamples = generatedExamples.filter(
  (block) => block.lang !== 'json' && !block.code.trimStart().startsWith(GENERATED_BANNER),
);

/** The JSON examples: JSON cannot hold a comment, so the rule runs the other way for them. */
const jsonExamples = generatedExamples.filter((block) => block.lang === 'json');

/** One search entry as the file on disk wrote it, or `null` when the value is not one. */
function searchEntryFrom(value: unknown): SearchEntry | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const slug: unknown = Reflect.get(value, 'slug');
  const path: unknown = Reflect.get(value, 'path');
  const title: unknown = Reflect.get(value, 'title');
  const group: unknown = Reflect.get(value, 'group');
  const text: unknown = Reflect.get(value, 'text');
  const written: unknown = Reflect.get(value, 'headings');
  if (
    typeof slug !== 'string' ||
    typeof path !== 'string' ||
    typeof title !== 'string' ||
    typeof group !== 'string' ||
    typeof text !== 'string' ||
    !Array.isArray(written)
  ) {
    return null;
  }
  const headings = written.filter((heading): heading is string => typeof heading === 'string');
  if (headings.length !== written.length) {
    return null;
  }
  return { slug, path, title, group, headings, text };
}

/** The generated search index, read from disk as the type it is, or `null` when it is not one. */
function searchIndexFrom(value: unknown): SearchIndex | null {
  if (typeof value !== 'object' || value === null || Reflect.get(value, 'version') !== 1) {
    return null;
  }
  const written: unknown = Reflect.get(value, 'entries');
  if (!Array.isArray(written)) {
    return null;
  }
  const read = written.map((entry) => searchEntryFrom(entry));
  if (read.includes(null)) {
    return null;
  }
  return { version: 1, entries: read.filter((entry): entry is SearchEntry => entry !== null) };
}

/** The shipped index, or a thrown error naming the file when it is missing or malformed. */
function readShippedIndex(): SearchIndex {
  const parsed: unknown = JSON.parse(readFileSync(searchIndexPath, 'utf8'));
  const index = searchIndexFrom(parsed);
  if (index === null) {
    throw new Error(`${searchIndexPath} is not a version 1 search index`);
  }
  return index;
}

/** The comparable shape of an index: the fields a search reads, with the text only as a length. */
function indexSignature(entries: readonly SearchEntry[]): readonly string[] {
  return entries.map((entry) => `${entry.slug}|${entry.path}|${entry.title}|${entry.text.length}`);
}

/** The package entry points a documented name can come from, as the namespace each one exports. */
const PACKAGE_ENTRIES = {
  '@flamme-graphql/core': core,
  '@flamme-graphql/runtime': runtime,
  '@flamme-graphql/vue': vue,
  '@flamme-graphql/local': local,
  '@flamme-graphql/local/vue': localVue,
  '@flamme-graphql/router': router,
  '@flamme-graphql/router/auto': routerAuto,
  '@flamme-graphql/effect': effect,
  '@flamme-graphql/effect/vue': effectVue,
  '@flamme-graphql/cli': cli,
  '@flamme-graphql/vite': vite,
} as const;

type PackageEntry = keyof typeof PACKAGE_ENTRIES;

/** Every name one entry point exports, as `Object.keys` on its module namespace reports it. */
function exportedNames(entry: PackageEntry): ReadonlySet<string> {
  return new Set(Object.keys(PACKAGE_ENTRIES[entry]));
}

/**
 * The names the documentation may use, and the entry point that has to export each one.
 *
 * The list is curated rather than derived: it is the API surface the prose and the examples name, and
 * a name that moves to another package is a documentation bug even while both packages exist. A name
 * the docs use that no entry exports fails this suite on purpose: the documentation must not teach an
 * API that does not exist.
 */
const DOCUMENTED_APIS: readonly { readonly name: string; readonly owner: PackageEntry }[] = [
  { name: 'createFlamme', owner: '@flamme-graphql/vue' },
  { name: 'useQuery', owner: '@flamme-graphql/vue' },
  { name: 'usePageQuery', owner: '@flamme-graphql/router/auto' },
  { name: 'useFragment', owner: '@flamme-graphql/vue' },
  { name: 'usePaginatedFragment', owner: '@flamme-graphql/vue' },
  { name: 'useMutation', owner: '@flamme-graphql/vue' },
  { name: 'useSubscription', owner: '@flamme-graphql/vue' },
  { name: 'useSyncStatus', owner: '@flamme-graphql/vue' },
  { name: 'useAwaitedQuery', owner: '@flamme-graphql/vue' },
  { name: 'useDeferred', owner: '@flamme-graphql/vue' },
  { name: 'useFlamme', owner: '@flamme-graphql/vue' },
  { name: 'useRouteQuery', owner: '@flamme-graphql/router' },
  { name: 'createRouteLoaders', owner: '@flamme-graphql/router' },
  { name: 'queryLoader', owner: '@flamme-graphql/router' },
  { name: 'prefetch', owner: '@flamme-graphql/router' },
  { name: 'prefetchFragment', owner: '@flamme-graphql/router' },
  { name: 'QueryLoaderError', owner: '@flamme-graphql/router' },
  { name: 'reroute', owner: '@flamme-graphql/router' },
  { name: 'DataLoaderPlugin', owner: '@flamme-graphql/router' },
  { name: 'prefetchRoute', owner: '@flamme-graphql/router' },
  { name: 'prefetchOnNavigate', owner: '@flamme-graphql/router' },
  { name: 'defineFlammePage', owner: '@flamme-graphql/router/auto' },
  { name: 'createFlammeRouter', owner: '@flamme-graphql/router/auto' },
  { name: 'defineFlammeRoutes', owner: '@flamme-graphql/router/auto' },
  { name: 'composeFlammeRoutes', owner: '@flamme-graphql/router/auto' },
  { name: 'createPageLoader', owner: '@flamme-graphql/router/auto' },
  { name: 'setGeneratedRoutes', owner: '@flamme-graphql/router/auto' },
  { name: 'createLocalFirst', owner: '@flamme-graphql/local' },
  { name: 'browserAdapter', owner: '@flamme-graphql/local' },
  { name: 'indexedDBAdapter', owner: '@flamme-graphql/local' },
  { name: 'localStorageAdapter', owner: '@flamme-graphql/local' },
  { name: 'memoryAdapter', owner: '@flamme-graphql/local' },
  { name: 'useLocalMutation', owner: '@flamme-graphql/local/vue' },
  { name: 'localFirstPlugin', owner: '@flamme-graphql/local/vue' },
  { name: 'createClient', owner: '@flamme-graphql/runtime' },
  { name: 'countPage', owner: '@flamme-graphql/runtime' },
  { name: 'createFetchTransport', owner: '@flamme-graphql/runtime' },
  { name: 'createSseTransport', owner: '@flamme-graphql/runtime' },
  { name: 'createWebSocketTransport', owner: '@flamme-graphql/runtime' },
  { name: 'NetworkError', owner: '@flamme-graphql/runtime' },
  { name: 'FlammeRuntimeError', owner: '@flamme-graphql/runtime' },
  { name: 'GraphQLHttpError', owner: '@flamme-graphql/runtime' },
  { name: 'hasFragment', owner: '@flamme-graphql/runtime' },
  { name: 'definePlugin', owner: '@flamme-graphql/core' },
  { name: 'generate', owner: '@flamme-graphql/core' },
  { name: 'findReferences', owner: '@flamme-graphql/core' },
  { name: 'formatDiagnostic', owner: '@flamme-graphql/core' },
  { name: 'formatDiagnostics', owner: '@flamme-graphql/core' },
  { name: 'clientLayer', owner: '@flamme-graphql/effect' },
  { name: 'flammeLayer', owner: '@flamme-graphql/effect' },
  { name: 'FlammeGraphQLError', owner: '@flamme-graphql/effect' },
  { name: 'createFlammeAtoms', owner: '@flamme-graphql/effect/vue' },
  { name: 'flammeAtomsPlugin', owner: '@flamme-graphql/effect/vue' },
  { name: 'useFlammeAtoms', owner: '@flamme-graphql/effect/vue' },
  { name: 'flammeRoutesPlugin', owner: '@flamme-graphql/vite' },
  { name: 'run', owner: '@flamme-graphql/cli' },
];

/** `true` when any page names the identifier, in prose or in an example. */
function documented(name: string): boolean {
  const pattern = new RegExp(`\\b${name}\\b`);
  return (
    docs.pages.some((page) => pattern.test(page.html)) ||
    docs.apiPackages.some((pkg) => pattern.test(pkg.html))
  );
}

/** The curated names the documentation actually uses. */
const usedApiNames: ReadonlySet<string> = new Set(
  DOCUMENTED_APIS.map((api) => api.name).filter(documented),
);

describe('the pages the content ships', () => {
  it('has one page per markdown source, with a unique slug', () => {
    const slugs = docs.pages.map((page) => page.slug);
    expect(new Set(slugs).size).toBe(slugs.length);

    const appFiles = readdirSync(resolve(appDir, 'content'))
      .filter((file) => file.endsWith('.md'))
      .toSorted();
    const appSources = appFiles.map((file) => `apps/docs/content/${file}`);
    expect(docs.pages.map((page) => page.source).toSorted()).toEqual(appSources.toSorted());
  });

  it('serves every retired route but the syntax-switch page', () => {
    const retired = [
      'index',
      'getting-started',
      'architecture',
      'parity',
      'concepts',
      'fragments',
      'types',
      'cache',
      'local-first',
      'directives',
      'tutorial-pokedex',
      'routing',
      'router',
      'ssr',
      'effect',
      'errors',
      'agents-and-ci',
      'plugins',
      'persisted-queries',
      'api-reference',
      'limitations',
    ];
    const slugs = new Set(docs.pages.map((page) => page.slug));
    expect(retired.filter((slug) => !slugs.has(slug))).toEqual([]);
    expect(slugs.has('switch-demo')).toBe(false);
    expect(prosePages.filter(({ prose }) => prose.includes('syntax switch'))).toEqual([]);
  });

  it('gives every page a title, a group, an order and rendered HTML', () => {
    for (const page of docs.pages) {
      labeled(page.slug, () => {
        expect(page.title.trim().length).toBeGreaterThan(0);
        expect(page.group.trim().length).toBeGreaterThan(0);
        expect(Number.isFinite(page.order)).toBe(true);
        expect(page.html.length).toBeGreaterThan(200);
      });
    }
  });

  it('serves the pages the documentation promises by name', () => {
    const promised = [
      'index',
      'getting-started',
      'concepts',
      'fragments',
      'types',
      'cache',
      'local-first',
      'directives',
      'tutorial-pokedex',
      'ssr',
      'effect',
      'errors',
      'agents-and-ci',
      'plugins',
      'proofs',
      'offline',
      'limitations',
      'routing',
      'router',
      'architecture',
      'parity',
      'persisted-queries',
      'api-reference',
      'nuxt',
      'auth',
    ];
    const slugs = new Set(docs.pages.map((page) => page.slug));
    expect(promised.filter((slug) => !slugs.has(slug))).toEqual([]);
  });
});

describe('the proofs the content declares', () => {
  it('names a registered check in every proof', () => {
    const registered = new Set(checkNames());
    const unknown = declaredProofs
      .filter(({ proof }) => !registered.has(proof.check))
      .map(({ page, proof }) => `${page.slug}/${proof.id} names ${proof.check}`);
    expect(unknown).toEqual([]);
  });

  it('leaves no registered check unnamed', () => {
    const named = new Set(declaredProofs.map(({ proof }) => proof.check));
    expect(
      checkNames()
        .filter((name) => !named.has(name))
        .toSorted(),
    ).toEqual([]);
  });

  it('anchors every proof in the page that declares it', () => {
    for (const { page, proof } of declaredProofs) {
      labeled(`${page.slug}/${proof.id}`, () => {
        expect(page.proofs.map((entry) => entry.id)).toContain(proof.id);
        expect(page.html).toContain(`id="proof-${proof.id}"`);
      });
    }
  });
});

describe('the prose a reader reads', () => {
  it('keeps the build machinery of this repository out of the prose', () => {
    const machinery = [
      'VitePress',
      'vitepress',
      'prototools',
      'pnpm docs:',
      'docs/site/',
      '.vitepress',
      'moon run',
    ];
    const found = prosePages.flatMap(({ slug, prose }) =>
      machinery.filter((name) => prose.includes(name)).map((name) => `${slug}: ${name}`),
    );
    expect(found).toEqual([]);
  });

  it('never sends the reader to the task runner', () => {
    expect(proseHits(/\bmoon\b/gi)).toEqual([]);
  });

  it('writes the prose without an em dash', () => {
    expect(proseHits(/\u2014/g)).toEqual([]);
  });

  it('writes the prose in the third person', () => {
    expect(proseHits(/\b(we|our|us)\b/gi)).toEqual([]);
  });

  it('keeps monorepo-checkout paths and commands out of end-user pages', () => {
    const contentDir = resolve(appDir, 'content');
    const files = readdirSync(contentDir)
      .filter((name) => name.endsWith('.md'))
      .toSorted();
    const monorepoOnly = [
      /\b(?:apps\/(?:docs|pokedex|storefront)|fixtures\/nuxt-ssr)\b/,
      /\bpackages\/[a-z*-]+\/(?:src|test|bench)\b/,
      /\bcrates\/flamme-/,
      /\bpnpm\s+--filter\b/,
      /\bpnpm\s+build:native\b/,
      /\bplaywright-cli\b/,
      /\bcargo\s+test\b/,
      /\binstall-native\.ts\b/,
      /\bnode\s+--experimental-strip-types\s+(?:apps|packages|crates|scripts)\//,
    ];
    const found: string[] = [];
    for (const file of files) {
      const source = readFileSync(resolve(contentDir, file), 'utf8');
      for (const pattern of monorepoOnly) {
        const match = pattern.exec(source);
        if (match !== null) {
          found.push(`${file}: ${match[0]}`);
        }
      }
      const checkedForMoon =
        file === 'client-benchmarks.md'
          ? source.replace(/\n## Reproduce the comparison\b[\s\S]*?(?=\n## |$)/, '')
          : source;
      if (/\bmoon\s+run\b/.test(checkedForMoon)) {
        found.push(`${file}: moon run`);
      }
    }
    expect(found).toEqual([]);
  });

  it('resolves every internal #fragment link across content/**/*.md to a real target anchor', () => {
    const anchorsBySlug = new Map<string, Set<string>>();
    for (const page of docs.pages) {
      anchorsBySlug.set(page.slug, elementIdsOf(page.html));
    }
    for (const entry of docs.errorCodes) {
      anchorsBySlug.set(`errors/${entry.code}`, elementIdsOf(entry.html));
    }
    for (const homeId of ['app', 'fragments', 'routes', 'cache', 'lab']) {
      anchorsBySlug.get('index')?.add(homeId);
    }

    const broken: string[] = [];
    const checkLinks = (sourceSlug: string, html: string): void => {
      for (const match of html.matchAll(/href="([^"]*#[^"]+)"/gu)) {
        const href = match[1];
        if (href === undefined || /^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//')) {
          continue;
        }
        const [pathPart = '', hash = ''] = href.split('#');
        if (hash === '') continue;
        const targetSlug =
          pathPart === ''
            ? sourceSlug
            : pathPart === '/'
              ? 'index'
              : pathPart.replace(/^\/+|\/+$/gu, '');
        const targetIds = anchorsBySlug.get(targetSlug);
        if (targetIds === undefined) {
          broken.push(`${sourceSlug} -> ${href} (unknown target page ${targetSlug})`);
        } else if (!targetIds.has(hash)) {
          broken.push(`${sourceSlug} -> ${href} (missing #${hash} on ${targetSlug})`);
        }
      }
    };

    for (const page of docs.pages) {
      checkLinks(page.slug, page.html);
    }
    for (const entry of docs.errorCodes) {
      checkLinks(`errors/${entry.code}`, entry.html);
    }

    expect(broken).toEqual([]);
    const localFirst = docs.pages.find((page) => page.slug === 'local-first');
    expect(localFirst?.html).toContain('href="/offline#multi-tab-coordination"');
    expect(localFirst?.html).toContain('href="/offline#expired-credentials-and-auth-holds"');
  });
});

describe('the generated-file banner', () => {
  it('finds the generated-file examples the pages show', () => {
    expect(generatedExamples.length).toBeGreaterThanOrEqual(2);
    expect(markedExamples.length).toBeGreaterThanOrEqual(1);
    expect(jsonExamples.length).toBeGreaterThan(0);
  });

  it('marks every generated-file example with the banner', () => {
    expect(unmarkedExamples.map((block) => `${block.page}: ${block.caption}`)).toEqual([]);
  });

  it('does not put a comment in the JSON example', () => {
    const pretending = jsonExamples
      .filter((block) => block.code.trimStart().startsWith('/**'))
      .map((block) => `${block.page}: ${block.caption}`);
    expect(pretending).toEqual([]);
  });

  it('states the banner rule where the generated tree is introduced', () => {
    const concepts = docs.pages.find((page) => page.slug === 'concepts');
    const withoutCode = (concepts?.html ?? '').replaceAll(
      /<div class="code-block"[\s\S]*?<\/div>/g,
      ' ',
    );
    expect(withoutCode).toContain(GENERATED_BANNER);
  });
});

describe('the offline guarantee', () => {
  it('renders a worker that names no third-party or cross-origin URL', () => {
    expect(renderServiceWorker({ version: 'docs-test' })).not.toMatch(/https?:\/\//);
  });

  it('names its cache after the build version', () => {
    const script = renderServiceWorker({ version: 'docs-test' });
    expect(script).toContain('const VERSION = "docs-test"');
    expect(script).toContain(`const CACHE = ${JSON.stringify(GENERATION_PREFIX)} + VERSION;`);
    expect(renderServiceWorker({ version: 'one' })).not.toBe(
      renderServiceWorker({ version: 'two' }),
    );
  });

  it('takes over as soon as it has installed, and tells the pages', () => {
    const script = renderServiceWorker({ version: 'docs-test' });
    expect(script).toMatch(/await precache\(\);[\s\S]*await self\.skipWaiting\(\)/);
    expect(script).toContain('await self.clients.claim()');
    expect(script).toContain('page.postMessage({ type: ACTIVATED, version: VERSION })');
    expect(script).toContain('if (data.type === ASK_VERSION)');
  });

  it('carries the build tag the page compares itself against', () => {
    expect(readFileSync(resolve(appDir, 'scripts/precache.ts'), 'utf8')).toContain('stampBuild');
    expect(readFileSync(resolve(appDir, 'index.html'), 'utf8')).toContain('name="flamme-build"');
  });

  it('precaches the manifest the build wrote, and nothing it did not', () => {
    const script = renderServiceWorker({ version: 'docs-test' });
    expect(script).toContain("const MANIFEST = '/precache-manifest.json';");
    expect(script).toContain('cache.addAll(manifest.files)');
  });

  it('builds the shell, the manifest and the search index from files inside the app', () => {
    for (const file of [
      'index.html',
      'scripts/build-content.ts',
      'scripts/prerender.ts',
      'scripts/service-worker.ts',
    ]) {
      labeled(file, () => {
        expect(existsSync(resolve(appDir, file))).toBe(true);
      });
    }
    expect(readFileSync(resolve(appDir, 'index.html'), 'utf8')).toContain('<!--app-html-->');
    expect(readFileSync(resolve(appDir, 'scripts/prerender.ts'), 'utf8')).toContain(
      'precache-manifest.json',
    );
    expect(readFileSync(resolve(appDir, 'scripts/prerender.ts'), 'utf8')).toContain(
      'search-index.json',
    );
    expect(readFileSync(resolve(appDir, 'scripts/build-content.ts'), 'utf8')).toContain(
      'search-index.json',
    );
    expect(searchIndexPath.startsWith(appDir)).toBe(true);
    expect(contentModulePath.startsWith(appDir)).toBe(true);
  });
});

describe('the search index', () => {
  const shipped = readShippedIndex();
  const rebuilt = buildSearchIndex(docs);

  it('carries the version of the format', () => {
    expect(shipped.version).toBe(1);
    expect(rebuilt.version).toBe(1);
  });

  it('has one entry per page, error code, and API package, with a path, a title and text', () => {
    expect(shipped.entries.map((entry) => entry.slug)).toEqual([
      ...docs.pages.map((page) => page.slug),
      ...docs.errorCodes.map((entry) => `errors/${entry.code}`),
      ...docs.apiPackages.map((entry) => `api-reference/${entry.slug}`),
    ]);
    for (const entry of shipped.entries) {
      labeled(entry.slug, () => {
        expect(entry.title.trim().length).toBeGreaterThan(0);
        expect(entry.text.trim().length).toBeGreaterThan(0);
        expect(entry.path.startsWith('/')).toBe(true);
        expect(entry.headings.length).toBeGreaterThan(0);
      });
    }
    expect(shipped.entries.find((entry) => entry.slug === 'index')?.path).toBe('/');
  });

  it('is the index the content it ships with builds', () => {
    expect(indexSignature(shipped.entries)).toEqual(indexSignature(rebuilt.entries));
  });

  it('mentions the words a reader searches for', () => {
    const text = shipped.entries.map((entry) => entry.text).join(' ');
    for (const word of ['fragment', 'cache', 'partial']) {
      labeled(word, () => {
        expect(text).toContain(word);
      });
    }
  });
});

describe('the API names the documentation uses', () => {
  it('exports every documented name from the package that owns it', () => {
    const missing: string[] = [];
    for (const { name, owner } of DOCUMENTED_APIS) {
      if (!usedApiNames.has(name)) {
        continue;
      }
      if (!exportedNames(owner).has(name)) {
        missing.push(`${name}: the documentation names it, but ${owner} does not export it`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps the curated list the names the documentation actually uses', () => {
    expect([...usedApiNames].toSorted()).toEqual(DOCUMENTED_APIS.map((api) => api.name).toSorted());
  });
});
