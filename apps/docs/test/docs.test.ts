/**
 * The documentation, checked at the content level.
 *
 * The retired VitePress suite (`docs/site/checks/**`) asserted over built HTML: a class name, a
 * section's markup, an asset on disk. This file is the half of it that survives once the docs are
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
import { basename, resolve } from 'node:path';

import * as cli from '@flamme/cli';
import * as core from '@flamme/core';
import * as effect from '@flamme/effect';
import * as effectVue from '@flamme/effect/vue';
import * as local from '@flamme/local';
import * as localVue from '@flamme/local/vue';
import * as router from '@flamme/router';
import * as routerAuto from '@flamme/router/auto';
import * as runtime from '@flamme/runtime';
import * as vite from '@flamme/vite';
import * as vue from '@flamme/vue';
import { describe, expect, it } from 'vitest';

import { PAGES } from '../../../docs/.vitepress/site.mjs';
import {
  appDir,
  buildSearchIndex,
  contentModulePath,
  DROPPED_SLUGS,
  searchIndexPath,
  type SearchEntry,
  type SearchIndex,
} from '../scripts/build-content.ts';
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

/**
 * One page's text as a reader reads it as prose.
 *
 * A fenced block leaves its caption and its language badge in the page, an inline span carries an
 * identifier, and a figure is inline SVG written by `docs/site/figures.mjs`; none of the three is a
 * sentence of this app's prose, so a rule about the prose reads past all of them. Everything else is
 * the page's text, including a callout and a table cell.
 */
function proseOf(html: string): string {
  return decodeEntities(
    html
      // A rendered block is `<div class="code-block"><span class="code-lang">…</span>` followed by
      // Shiki's own `<pre>…</pre>`, so the `<pre>` run is taken out first: a lazy match to the first
      // `</div>` stops inside the frame and leaves a fence caption behind as if it were prose.
      .replaceAll(/<figure[\s\S]*?<\/figure>/g, ' ')
      .replaceAll(/<pre[\s\S]*?<\/pre>/g, ' ')
      .replaceAll(/<span class="code-(?:lang|caption)">[\s\S]*?<\/span>/g, ' ')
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

/**
 * The prose this app authors: `apps/docs/content/**`.
 *
 * While the retired site still builds, a handful of pages it owns are read through the same pipeline.
 * A style rule applies to what this app writes; the migrated copy is deleted at the cutover, so a page
 * under `docs/**` is reported by the cutover, not failed here. The shadowed sources are named in the
 * `content` task's own output.
 */
const ownedProse: readonly { readonly slug: string; readonly prose: string }[] = docs.pages
  .filter((page) => page.source.startsWith('apps/docs/content/'))
  .map((page) => ({ slug: page.slug, prose: proseOf(page.html) }));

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
      const caption = /<span class="code-caption">([\s\S]*?)<\/span>/.exec(body);
      // The badge and the caption come before the body, so the code starts after them.
      const rest = body.replace(
        /^(?:<span class="(?:code-lang|code-caption)">[\s\S]*?<\/span>)+/,
        '',
      );
      return {
        page: page.slug,
        lang: decodeEntities(/data-lang="([^"]*)"/.exec(attributes)?.[1] ?? ''),
        caption: caption === null ? '' : decodeEntities(caption[1] ?? ''),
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
  // A dropped heading would make the shipped index a quietly different one, so a non-string is a
  // rejection rather than something to filter away.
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
  '@flamme/core': core,
  '@flamme/runtime': runtime,
  '@flamme/vue': vue,
  '@flamme/local': local,
  '@flamme/local/vue': localVue,
  '@flamme/router': router,
  '@flamme/router/auto': routerAuto,
  '@flamme/effect': effect,
  '@flamme/effect/vue': effectVue,
  '@flamme/cli': cli,
  '@flamme/vite': vite,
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
  // The Vue surface: what a page's examples are written against.
  { name: 'createFlamme', owner: '@flamme/vue' },
  { name: 'useQuery', owner: '@flamme/vue' },
  { name: 'usePageQuery', owner: '@flamme/router/auto' },
  { name: 'useFragment', owner: '@flamme/vue' },
  { name: 'usePaginatedFragment', owner: '@flamme/vue' },
  { name: 'useMutation', owner: '@flamme/vue' },
  { name: 'useSubscription', owner: '@flamme/vue' },
  { name: 'useSyncStatus', owner: '@flamme/vue' },
  { name: 'useAwaitedQuery', owner: '@flamme/vue' },
  { name: 'useDeferred', owner: '@flamme/vue' },
  { name: 'useFlamme', owner: '@flamme/vue' },
  // The router: the loaders, the prefetch pair, and the errors a loader reports.
  { name: 'useRouteQuery', owner: '@flamme/router' },
  { name: 'createRouteLoaders', owner: '@flamme/router' },
  { name: 'queryLoader', owner: '@flamme/router' },
  { name: 'prefetch', owner: '@flamme/router' },
  { name: 'prefetchFragment', owner: '@flamme/router' },
  { name: 'QueryLoaderError', owner: '@flamme/router' },
  { name: 'reroute', owner: '@flamme/router' },
  { name: 'DataLoaderPlugin', owner: '@flamme/router' },
  { name: 'createFlammeRouter', owner: '@flamme/router/auto' },
  { name: 'defineFlammeRoutes', owner: '@flamme/router/auto' },
  { name: 'composeFlammeRoutes', owner: '@flamme/router/auto' },
  { name: 'createPageLoader', owner: '@flamme/router/auto' },
  { name: 'setGeneratedRoutes', owner: '@flamme/router/auto' },
  // Local-first: the store, its three adapters, and the Vue half.
  { name: 'createLocalFirst', owner: '@flamme/local' },
  { name: 'browserAdapter', owner: '@flamme/local' },
  { name: 'indexedDBAdapter', owner: '@flamme/local' },
  { name: 'localStorageAdapter', owner: '@flamme/local' },
  { name: 'memoryAdapter', owner: '@flamme/local' },
  { name: 'useLocalMutation', owner: '@flamme/local/vue' },
  { name: 'localFirstPlugin', owner: '@flamme/local/vue' },
  // The runtime: the client, the transports and the errors a read can fail with.
  { name: 'createClient', owner: '@flamme/runtime' },
  { name: 'countPage', owner: '@flamme/runtime' },
  { name: 'createFetchTransport', owner: '@flamme/runtime' },
  { name: 'createSseTransport', owner: '@flamme/runtime' },
  { name: 'createWebSocketTransport', owner: '@flamme/runtime' },
  { name: 'NetworkError', owner: '@flamme/runtime' },
  { name: 'FlammeRuntimeError', owner: '@flamme/runtime' },
  { name: 'GraphQLHttpError', owner: '@flamme/runtime' },
  { name: 'hasFragment', owner: '@flamme/runtime' },
  // The compiler: config and codegen, plus the two inspectors and the diagnostic formatters.
  { name: 'definePlugin', owner: '@flamme/core' },
  { name: 'generate', owner: '@flamme/core' },
  { name: 'explainDocument', owner: '@flamme/core' },
  { name: 'findReferences', owner: '@flamme/core' },
  { name: 'formatDiagnostic', owner: '@flamme/core' },
  { name: 'formatDiagnostics', owner: '@flamme/core' },
  // Effect: the layer a program is built from, and the atoms half over the same client.
  { name: 'clientLayer', owner: '@flamme/effect' },
  { name: 'flammeLayer', owner: '@flamme/effect' },
  { name: 'FlammeGraphQLError', owner: '@flamme/effect' },
  { name: 'createFlammeAtoms', owner: '@flamme/effect/vue' },
  { name: 'flammeAtomsPlugin', owner: '@flamme/effect/vue' },
  { name: 'useFlammeAtoms', owner: '@flamme/effect/vue' },
  // The build integration and the command line, which the operating pages name by entry point.
  { name: 'flammeRoutesPlugin', owner: '@flamme/vite' },
  { name: 'formatDiagnosticList', owner: '@flamme/vite' },
  { name: 'parseArgs', owner: '@flamme/cli' },
  { name: 'formatCliDiagnostic', owner: '@flamme/cli' },
];

/** `true` when any page names the identifier, in prose or in an example. */
function documented(name: string): boolean {
  // Every curated name is an identifier of word characters, so `\b` is the whole boundary rule.
  const pattern = new RegExp(`\\b${name}\\b`);
  return docs.pages.some((page) => pattern.test(page.html));
}

/** The curated names the documentation actually uses. */
const usedApiNames: ReadonlySet<string> = new Set(
  DOCUMENTED_APIS.map((api) => api.name).filter(documented),
);

describe('the pages the content ships', () => {
  it('has one page per markdown source, with a unique slug', () => {
    const slugs = docs.pages.map((page) => page.slug);
    expect(new Set(slugs).size).toBe(slugs.length);

    // The sources are the app's own `content/**` plus the `docs/**` pages it has not shadowed with a
    // page of its own, which is the rule `readSourcePages` applies. A dropped page is neither: it is
    // the retired site's own machinery, so the app serves no route and no source for it. A page here
    // with no source, or a source with no page, is a page a reader cannot reach or prose the build
    // silently dropped. A failure right after a markdown edit means `.content` is stale: run the
    // app's `content` task.
    const appFiles = readdirSync(resolve(appDir, 'content'))
      .filter((file) => file.endsWith('.md'))
      .toSorted();
    const appSources = appFiles.map((file) => `apps/docs/content/${file}`);
    const owned = new Set(appFiles.map((file) => basename(file, '.md')));
    const migrated = PAGES.filter((page) => {
      const slug = page.file.replace(/\.md$/, '');
      return !owned.has(slug) && !DROPPED_SLUGS.has(slug);
    }).map((page) => `docs/${page.file}`);
    expect(docs.pages.map((page) => page.source).toSorted()).toEqual(
      [...appSources, ...migrated].toSorted(),
    );
  });

  it('drops a retired page whose subject is the old site rather than Flamme', () => {
    // The syntax-switch page documents the retired site's own control, its markup and its storage
    // key. It is not migrated, nothing links to it, and no page of this app may name it.
    expect([...DROPPED_SLUGS].length).toBeGreaterThan(0);
    for (const slug of DROPPED_SLUGS) {
      labeled(slug, () => {
        expect(docs.pages.some((page) => page.slug === slug)).toBe(false);
      });
    }
    const named = prosePages.filter(({ prose }) => prose.includes('syntax switch'));
    expect(named.map(({ slug }) => slug)).toEqual([]);
  });

  it('gives every page a title, a group, an order and rendered HTML', () => {
    // The sidebar, the pager and the page head all read these four fields, so an empty one is a
    // blank heading or an unsorted entry rather than a build failure.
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
    // The published slugs. A rename here breaks a URL a reader may have bookmarked, so the list is
    // written out rather than derived from the content it checks.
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
    ];
    const slugs = new Set(docs.pages.map((page) => page.slug));
    expect(promised.filter((slug) => !slugs.has(slug))).toEqual([]);
  });
});

describe('the proofs the content declares', () => {
  it('names a registered check in every proof', () => {
    // The check name is a string in the prose, so nothing but this assertion connects it to the
    // function the proof panel calls: an unknown name ships as a button that reports no check.
    const registered = new Set(checkNames());
    const unknown = declaredProofs
      .filter(({ proof }) => !registered.has(proof.check))
      .map(({ page, proof }) => `${page.slug}/${proof.id} names ${proof.check}`);
    expect(unknown).toEqual([]);
  });

  it('leaves no registered check unnamed', () => {
    // The other direction: a check in the registry that no page claims is dead code, or a proof whose
    // name was edited on one side only.
    const named = new Set(declaredProofs.map(({ proof }) => proof.check));
    expect(
      checkNames()
        .filter((name) => !named.has(name))
        .toSorted(),
    ).toEqual([]);
  });

  it('anchors every proof in the page that declares it', () => {
    // The proof panel is rendered next to the claim the block was written beside, so the page has to
    // both list the proof and leave the anchor the card hangs off.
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
    // A reader of the published site cannot run `pnpm docs:` or edit `docs/site/`: naming this
    // repository's own tooling in the prose sends them to a command that does not exist for them.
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
    // The retired suite allowed one bare `moon` in agents-and-ci, inside the paragraph that says it is
    // this repository's internal tooling. The content names it nowhere at all today, so the rule is
    // stated without an exemption; a page that needs it has to say so here first.
    expect(proseHits(/\bmoon\b/gi)).toEqual([]);
  });

  it('writes the prose without an em dash', () => {
    // House style: a comma, a colon or a parenthesis carries the same contrast without the dash.
    expect(proseHits(/\u2014/g, ownedProse)).toEqual([]);
  });

  it('leaves only the migrated pages an em dash to carry', () => {
    // The rule above is about what this app writes. A `docs/**` page is the retired site's copy, which
    // this app reads read-only and deletes at the cutover, so its remaining em dashes are pinned
    // rather than failed: the count is printed, and every one has to stay on `routing` until the page
    // is migrated. Figure labels are outside the prose and are not counted here.
    const migrated = proseHits(
      /\u2014/g,
      prosePages.filter(({ slug }) => !ownedProse.some((page) => page.slug === slug)),
    );
    console.log(`      ${migrated.length} em dash(es) remain in the migrated pages`);
    expect(migrated.every((entry) => entry.startsWith('routing:'))).toBe(true);
  });

  it('writes the prose in the third person', () => {
    // "we" and "our" make a claim about who did the work; the documentation states what the code
    // does. Fenced code and inline spans are already out of `proseOf`, so an identifier that happens
    // to contain those letters cannot trip this.
    expect(proseHits(/\b(we|our|us)\b/gi)).toEqual([]);
  });
});

describe('the generated-file banner', () => {
  it('finds the generated-file examples the pages show', () => {
    // The retired suite counted 6 marked and 1 JSON across the VitePress build. The count moves as
    // pages are added, so only the floor is asserted; the banner test below is the real rule.
    expect(generatedExamples.length).toBeGreaterThanOrEqual(7);
    expect(markedExamples.length).toBeGreaterThanOrEqual(6);
    expect(jsonExamples.length).toBeGreaterThan(0);
  });

  it('marks every generated-file example with the banner', () => {
    // A page that shows a generated file without the banner teaches that the file is hand-written,
    // and a reader who copies the example gets a file the emitter would overwrite.
    expect(unmarkedExamples.map((block) => `${block.page}: ${block.caption}`)).toEqual([]);
  });

  it('does not put a comment in the JSON example', () => {
    // JSON cannot hold a comment, so the one JSON example must not pretend to: a reader who pastes
    // the banner into it gets a file that does not parse.
    const pretending = jsonExamples
      .filter((block) => block.code.trimStart().startsWith('/**'))
      .map((block) => `${block.page}: ${block.caption}`);
    expect(pretending).toEqual([]);
  });

  it('states the banner rule where the generated tree is introduced', () => {
    // Showing the banner is not enough: the page that introduces `.flamme/` has to say what the line
    // means, or the reader has to guess why one example starts with a comment.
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
    // The worker is the offline mechanism, so one remote URL in it is one request that fails with the
    // network off. The check is absolute rather than "except localhost": the worker reaches its own
    // origin through `self.location.origin` and fetches only what the manifest lists.
    expect(renderServiceWorker({ version: 'docs-test' })).not.toMatch(/https?:\/\//);
  });

  it('names its cache after the build version', () => {
    // A changed byte is a new cache name, which is what lets the activation step delete the old one
    // instead of serving a reader a stale page from it.
    const script = renderServiceWorker({ version: 'docs-test' });
    expect(script).toContain('const VERSION = "docs-test"');
    expect(script).toMatch(/const CACHE = 'flamme-docs-' \+ VERSION;/);
    expect(renderServiceWorker({ version: 'one' })).not.toBe(
      renderServiceWorker({ version: 'two' }),
    );
  });

  it('precaches the manifest the build wrote, and nothing it did not', () => {
    // The manifest is the app's own file at the app's own root, and `addAll` is the only place the
    // worker learns a URL: a remote list cannot enter the cache without a remote manifest first.
    const script = renderServiceWorker({ version: 'docs-test' });
    expect(script).toContain("const MANIFEST = '/precache-manifest.json';");
    expect(script).toContain('cache.addAll(manifest.files)');
  });

  it('builds the shell, the manifest and the search index from files inside the app', () => {
    // The three artifacts an offline reader gets. Each has a producer under `apps/docs`, so a remote
    // template or a hosted corpus would have to be added here before it could ship.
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
    // The shell the prerender pass fills is this app's `index.html`: the placeholder is what makes
    // the first paint static HTML rather than an empty container.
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
    // Both generated assets live in the app's own gitignored tree, never in a remote one.
    expect(searchIndexPath.startsWith(appDir)).toBe(true);
    expect(contentModulePath.startsWith(appDir)).toBe(true);
  });
});

describe('the search index', () => {
  /** The index as the app fetches it, and the same index rebuilt from the content it came from. */
  const shipped = readShippedIndex();
  const rebuilt = buildSearchIndex(docs);

  it('carries the version of the format', () => {
    // A reader offline gets the index from the precache, so a stale asset has to be recognisable by
    // the file itself rather than by the cache name alone.
    expect(shipped.version).toBe(1);
    expect(rebuilt.version).toBe(1);
  });

  it('has one entry per page, with a path, a title and text', () => {
    expect(shipped.entries.map((entry) => entry.slug)).toEqual(docs.pages.map((page) => page.slug));
    for (const entry of shipped.entries) {
      labeled(entry.slug, () => {
        expect(entry.title.trim().length).toBeGreaterThan(0);
        expect(entry.text.trim().length).toBeGreaterThan(0);
        expect(entry.path.startsWith('/')).toBe(true);
        expect(entry.headings.length).toBeGreaterThan(0);
      });
    }
    // The landing page is the one route whose path is not a slug.
    expect(shipped.entries.find((entry) => entry.slug === 'index')?.path).toBe('/');
  });

  it('is the index the content it ships with builds', () => {
    // Compared as a signature rather than as text: a diff of half a megabyte is not a diagnostic.
    expect(indexSignature(shipped.entries)).toEqual(indexSignature(rebuilt.entries));
  });

  it('mentions the words a reader searches for', () => {
    // An index that dropped every occurrence of the framework's own vocabulary would still pass the
    // shape assertions above, so three words a reader arrives with are asserted by name.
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
    // The anti-drift check. A page may only name an API that exists, so a rename in a package without
    // the same rename in the prose fails here rather than shipping a reader an example that cannot
    // compile.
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
    // A curated list that stopped matching the prose would make the check above vacuous, so a name
    // that no page names any more is a stale entry rather than a harmless one.
    expect([...usedApiNames].toSorted()).toEqual(DOCUMENTED_APIS.map((api) => api.name).toSorted());
  });
});
