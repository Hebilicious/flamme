/**
 * A Nuxt `pages/` directory into a route plan (`routing.convention: 'nuxt'`).
 *
 * Nuxt owns a Nuxt app's route table: it scans `app/pages/`, names and nests the records, and hands
 * them to vue-router. What Flamme still has to know about each page is the query it loads, and that
 * is a question about files, so this planner reads the same tree with Nuxt's file rules and answers
 * it with the {@link RoutePlan} every other stage already consumes. `planComposition` composes it
 * unchanged, and the Nuxt emitter (`./nuxt-module.ts`) turns each page into a loader module instead
 * of a route record.
 *
 * ## The file rules
 *
 * | file | record |
 * | --- | --- |
 * | `quotes/[id].vue` | `/quotes/:id`, param `id` |
 * | `quotes/[[id]].vue` | `/quotes/:id?`, optional param `id` |
 * | `[...slug].vue` | `/:slug(.*)*`, catch-all param `slug` |
 * | `quotes/index.vue` | `/quotes` |
 * | `(admin)/users.vue` | `/users`: a route group adds no URL segment |
 * | `quotes.vue` beside `quotes/` | the **parent** of every page under `quotes/` (Nuxt renders the children through `<NuxtPage>`) |
 * | `quotes/[id].gql` | the query document of `quotes/[id].vue`: the document beside the page, with the page's own name |
 *
 * A page nests under the closest page named after one of its directories, so a parent page and the
 * page below it are one chain, which is exactly what a Flamme layout and its page are: composition
 * merges the parent's document and the child's into one request.
 *
 * Only `.vue` pages are records: the generator adds the page's loader as an export of the page's
 * `<script>` block, which only a single-file component has.
 */

import { documentExtensionsOf, toPosix, type RawDocument } from '@flamme-graphql/core';
import { Kind } from 'graphql';

import type { RouteSegment } from './conventions.js';
import type {
  PlannedLoader,
  PlannedRoute,
  PlanRoutesInput,
  ResolvedRoutingConfig,
  RoutePlan,
  RouteWarning,
} from './routes-plan.js';
import { paramSources, variablesOfDocument } from './variables.js';

/** The variable names a connection document adds for its own paging, which no param drives. */
const PAGING_VARIABLES = new Set(['first', 'after', 'last', 'before']);

/** The page extensions Nuxt routes besides `.vue`, none of which can export a generated loader. */
const SCRIPT_PAGE = /\.(?:tsx|ts|jsx|js|mjs|mts)$/u;

/** The suffixes Nuxt strips from a page's name before it routes it (`about.client.vue`). */
const MODE_SUFFIX = /\.(?:client|server)$/u;

/** One `[param]` token of a Nuxt segment: `[id]`, `[[id]]`, `[...slug]` or `[[...slug]]`. */
const PARAM_TOKEN = /\[(\[)?(\.\.\.)?([^\][]+?)\]\]?/gu;

/** One page file of the tree, before it is planned. */
interface PageFile {
  /** The pages-relative path, with its extension (`quotes/[id].vue`). */
  readonly key: string;
  /** The pages-relative path without the extension (`quotes/[id]`). */
  readonly stem: string;
  /** The absolute path. */
  readonly absolute: string;
}

/** The URL piece and the params of one Nuxt path segment. */
interface ParsedSegment {
  /** The vue-router spelling of the segment, `''` for `index` and for a route group. */
  readonly pattern: string;
  readonly params: readonly RouteSegment[];
}

/**
 * Parses one Nuxt file or directory name.
 *
 * `[id]` is `:id`, `[[id]]` is `:id?`, `[...slug]` is `:slug(.*)*`, a static name stays, `index` and
 * a `(group)` contribute nothing, and a mixed segment (`post-[id]`) keeps its static text around the
 * param.
 */
export function parseNuxtSegment(name: string): ParsedSegment {
  if (name === 'index' || /^\([^()/]+\)$/u.test(name)) {
    return { pattern: '', params: [] };
  }
  const params: RouteSegment[] = [];
  const pattern = name.replaceAll(
    PARAM_TOKEN,
    (_match, open: string | undefined, rest: string | undefined, param: string) => {
      const catchAll = rest === '...';
      const optional = open === '[' && !catchAll;
      params.push({ name: param, optional, catchAll });
      if (catchAll) {
        return `:${param}(.*)*`;
      }
      return optional ? `:${param}?` : `:${param}`;
    },
  );
  return { pattern, params };
}

/** The absolute URL pattern and the params of a pages-relative stem (`quotes/[id]`). */
export function nuxtPathOf(stem: string): {
  readonly path: string;
  readonly params: readonly RouteSegment[];
} {
  const parts: string[] = [];
  const params: RouteSegment[] = [];
  for (const segment of stem.split('/')) {
    const parsed = parseNuxtSegment(segment);
    if (parsed.pattern !== '') {
      parts.push(parsed.pattern);
    }
    params.push(...parsed.params);
  }
  return { path: `/${parts.join('/')}`, params };
}

/** The pages-relative directory of a stem (`''` at the pages root). */
function directoryOf(stem: string): string {
  const at = stem.lastIndexOf('/');
  return at === -1 ? '' : stem.slice(0, at);
}

/** The project-relative posix path of an absolute path. */
function relativeTo(projectDir: string, absolute: string): string {
  const prefix = projectDir.endsWith('/') ? projectDir : `${projectDir}/`;
  return toPosix(absolute.startsWith(prefix) ? absolute.slice(prefix.length) : absolute);
}

/** The operation name of a document when it is a query, `undefined` otherwise. */
function queryOperationName(document: RawDocument): string | undefined {
  for (const definition of document.ast.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    const operation: string = definition.operation;
    return operation === 'query' ? definition.name?.value : undefined;
  }
  return undefined;
}

/**
 * Plans a Nuxt pages tree: one record per `.vue` page, nested the way Nuxt nests them, each with the
 * loader of the query document beside it.
 */
export function planNuxtRoutes(input: PlanRoutesInput, routing: ResolvedRoutingConfig): RoutePlan {
  const artifacts = input.artifacts === undefined ? undefined : new Set(input.artifacts);
  const warnings: RouteWarning[] = [];
  const pagesPrefix = routing.pagesDir === '' ? '' : `${routing.pagesDir}/`;

  const pages = new Map<string, PageFile>();
  const scriptPages: string[] = [];
  for (const absolute of Object.keys(input.files).toSorted()) {
    const relative = relativeTo(input.projectDir, absolute);
    if (pagesPrefix !== '' && !relative.startsWith(pagesPrefix)) {
      continue;
    }
    const key = relative.slice(pagesPrefix.length);
    if (SCRIPT_PAGE.test(key)) {
      scriptPages.push(key);
      continue;
    }
    if (!key.endsWith('.vue')) {
      continue;
    }
    const stem = key.slice(0, -'.vue'.length).replace(MODE_SUFFIX, '');
    pages.set(stem, { key, stem, absolute: toPosix(absolute) });
  }

  const documentsByPath = new Map<string, RawDocument[]>();
  for (const document of input.documents) {
    const list = documentsByPath.get(toPosix(document.relativePath)) ?? [];
    list.push(document);
    documentsByPath.set(toPosix(document.relativePath), list);
  }

  /** The closest page named after one of the directories a stem sits in. */
  const parentOf = (stem: string): PageFile | undefined => {
    let directory = directoryOf(stem);
    while (directory !== '') {
      const parent = pages.get(directory);
      if (parent !== undefined) {
        return parent;
      }
      directory = directoryOf(directory);
    }
    return undefined;
  };

  /** The query documents of the document files beside one page. */
  const queriesOf = (page: PageFile): readonly RawDocument[] => {
    const found: RawDocument[] = [];
    for (const extension of documentExtensionsOf(input.config.routing)) {
      const relative = `${pagesPrefix}${page.stem}${extension}`;
      for (const document of documentsByPath.get(relative) ?? []) {
        if (document.kind === 'query' && queryOperationName(document) !== undefined) {
          found.push(document);
        }
      }
    }
    return found;
  };

  /** The loader one page's own document produces, with its warnings. */
  const loaderOf = (
    page: PageFile,
    path: string,
    params: readonly RouteSegment[],
  ): PlannedLoader | undefined => {
    const queries = queriesOf(page);
    const chosen = queries[0];
    if (chosen === undefined) {
      return undefined;
    }
    const source = toPosix(chosen.relativePath);
    if (queries.length > 1) {
      warnings.push({
        code: 'FLM3023',
        file: source,
        message:
          `"${source}" declares ${String(queries.length)} query documents ` +
          `(${queries.map((document) => document.name).join(', ')}); using "${chosen.name}" ` +
          `as the loader of "${pagesPrefix}${page.key}".`,
      });
    }
    if (artifacts !== undefined && !artifacts.has(chosen.name)) {
      warnings.push({
        code: 'FLM3021',
        file: source,
        message:
          `"${source}" declares "${chosen.name}" but the compiler emitted no such artifact; the ` +
          'page will have no loader for it.',
      });
      return undefined;
    }
    const variables = variablesOfDocument(chosen.raw, input.config);
    const names = params.map((param) => param.name);
    const sources = paramSources(path, variables, names, routing.params);
    for (const variable of variables) {
      if (
        PAGING_VARIABLES.has(variable.name) ||
        variable.defaultValue !== undefined ||
        sources.some((entry) => entry.variable === variable.name)
      ) {
        continue;
      }
      warnings.push({
        code: 'FLM3022',
        file: source,
        message:
          `"${source}" reads $${variable.name} (${variable.type}) but the page "${path}" declares ` +
          `no "${variable.name}" param and the document has no default; add a param, give the ` +
          'variable a default, or map it in `routing.params`.',
      });
    }
    return {
      document: chosen.name,
      variables,
      params: sources,
      surface: 'file',
      source,
      ...(chosen.client === undefined ? {} : { client: chosen.client }),
    };
  };

  const documentStems = new Map<string, string>();
  for (const document of input.documents) {
    const relative = toPosix(document.relativePath);
    if (pagesPrefix !== '' && !relative.startsWith(pagesPrefix)) {
      continue;
    }
    const inside = relative.slice(pagesPrefix.length);
    const extension = documentExtensionsOf(input.config.routing).find((entry) =>
      inside.endsWith(entry),
    );
    if (extension !== undefined) {
      documentStems.set(inside.slice(0, -extension.length), relative);
    }
  }
  for (const key of scriptPages) {
    const stem = key.replace(SCRIPT_PAGE, '').replace(MODE_SUFFIX, '');
    const document = documentStems.get(stem);
    if (document === undefined || pages.has(stem)) {
      continue;
    }
    warnings.push({
      code: 'FLM3017',
      file: document,
      message:
        `"${document}" is the document of the page "${pagesPrefix}${key}", but only a .vue page can ` +
        'export a generated loader, so the page has none and usePageQuery() fails there (FLM4010). ' +
        'Make the page a .vue component, or read the document with useQuery in the page.',
    });
  }

  const routes: PlannedRoute[] = [];
  for (const page of [...pages.values()].toSorted((a, b) =>
    a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0,
  )) {
    const { path, params } = nuxtPathOf(page.stem);
    const parent = parentOf(page.stem);
    const loader = loaderOf(page, path, params);
    const parentPath = parent === undefined ? '' : nuxtPathOf(parent.stem).path;
    routes.push({
      name: page.key,
      path,
      segment:
        parent === undefined ? path : path.slice(parentPath === '/' ? 1 : parentPath.length + 1),
      parent: parent?.key,
      kind: 'page',
      component: page.absolute,
      params,
      loaders: loader === undefined ? [] : [loader],
      children: [...pages.values()]
        .filter((candidate) => parentOf(candidate.stem)?.key === page.key)
        .map((candidate) => candidate.key)
        .toSorted(),
      indexRedirect: undefined,
    });
  }

  return {
    routes,
    roots: routes.filter((route) => route.parent === undefined).map((route) => route.name),
    pagesDir: routing.pagesDir,
    projectDir: input.projectDir,
    runtimeDir: input.runtimeDir,
    documentFile: routing.documentFile,
    layoutDocumentFile: routing.layoutDocumentFile,
    documentFiles: routing.documentFiles,
    layoutDocumentFiles: routing.layoutDocumentFiles,
    loaders: routing.loaders,
    convention: 'nuxt',
    warnings: warnings.toSorted((a, b) =>
      a.file < b.file ? -1 : a.file > b.file ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
    ),
  };
}
