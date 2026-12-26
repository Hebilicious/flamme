/**
 * A Nuxt `pages/` and `layouts/` tree into a route plan (`routing.convention: 'nuxt'`).
 *
 * Nuxt owns a Nuxt app's route table: it scans `app/pages/`, names and nests the records, and hands
 * them to vue-router. What Flamme still has to know about each page is the query it loads (and any
 * static layout query that composes with it), so this planner reads the same tree with Nuxt's file
 * rules and answers with the {@link RoutePlan} every other stage already consumes.
 * `planComposition` composes static layout + parent page + child page into one request unchanged,
 * and the Nuxt emitter (`./nuxt-module.ts`) turns each page into a loader module instead of a route
 * record.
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
 * | `quotes.vue` beside `quotes/` | the **parent** of every page under `quotes/` (Nuxt renders children through `<NuxtPage>`) |
 * | `quotes/[id].page.gql` / `.page.ts` | the query loader of `quotes/[id].vue` (plain `.gql` files stay standalone queries or fragments) |
 * | `app/layouts/<name>.layout.gql` / `.layout.ts` | the query loader of static layout `<name>`, composed into pages using it |
 *
 * Only `.vue` pages are records: the generator adds the page's loader as an export of the page's
 * `<script>` block, which only a single-file component has.
 */

import {
  analyzeVueSfc,
  documentExtensionsOf,
  resolvePageModule,
  toPosix,
  type RawDocument,
} from '@flamme-graphql/core';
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

/** Prefix of synthetic layout records emitted into the Nuxt `RoutePlan` for composition. */
const LAYOUT_RECORD_PREFIX = '@layout/';

/** Suffix of Nuxt programmatic page loader modules (`<stem>.page.ts`). */
const NUXT_PAGE_MODULE_SUFFIX = '.page.ts';

/** Suffix of Nuxt programmatic layout loader modules (`<stem>.layout.ts`). */
const NUXT_LAYOUT_MODULE_SUFFIX = '.layout.ts';

/** One page or layout file of the tree, before it is planned. */
interface PageFile {
  /** The directory-relative path, with its extension (`quotes/[id].vue`). */
  readonly key: string;
  /** The directory-relative path without the extension (`quotes/[id]`). */
  readonly stem: string;
  /** The absolute path. */
  readonly absolute: string;
}

/** One static `definePageMeta({ layout })` outcome extracted from a page `.vue` file. */
type StaticLayoutChoice =
  | { readonly kind: 'default' }
  | { readonly kind: 'none' }
  | { readonly kind: 'dynamic' }
  | { readonly kind: 'static'; readonly name: string };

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

/** One top-level property lookup inside an object literal body. */
type ObjectPropertyLookup =
  | { readonly kind: 'missing' }
  | { readonly kind: 'dynamic' }
  | { readonly kind: 'value'; readonly raw: string };

/** Result of scanning one script block for a `definePageMeta(...)` call. */
type DefinePageMetaCall =
  | { readonly found: false }
  | { readonly found: true; readonly body: string | undefined };

/**
 * Extracts the static layout name declared in a Nuxt page's `definePageMeta({ layout: '...' })`.
 *
 * Parses only the SFC's `<script>` / `<script setup>` blocks and ignores comments and strings so
 * non-code occurrences never match. Returns `{ kind: 'default' }` when `definePageMeta` is absent
 * or omits `layout`, `{ kind: 'none' }` for `layout: false` (or `''`), `{ kind: 'static', name }`
 * for a static string literal, and `{ kind: 'dynamic' }` for shorthands, spreads, non-object calls,
 * or non-literal expressions so runtime-dynamic layouts are never statically composed.
 */
export function staticNuxtLayoutOf(source: string): StaticLayoutChoice {
  let scripts: readonly { readonly content: string }[];
  try {
    scripts = analyzeVueSfc(source, 'page.vue').scripts;
  } catch {
    return { kind: 'dynamic' };
  }
  for (const script of scripts) {
    const call = findDefinePageMetaCall(script.content);
    if (!call.found) {
      continue;
    }
    if (call.body === undefined) {
      return { kind: 'dynamic' };
    }
    const property = topLevelObjectProperty(call.body, 'layout');
    if (property.kind === 'missing') {
      return { kind: 'default' };
    }
    if (property.kind === 'dynamic') {
      return { kind: 'dynamic' };
    }
    const trimmed = property.raw.trim();
    if (trimmed === 'false' || trimmed === 'undefined' || trimmed === 'null') {
      return { kind: 'none' };
    }
    const quoted = /^(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)$/u.exec(trimmed);
    if (quoted !== null) {
      const name = quoted[1] ?? quoted[2] ?? quoted[3] ?? '';
      return name.length === 0 ? { kind: 'none' } : { kind: 'static', name };
    }
    return { kind: 'dynamic' };
  }
  return { kind: 'default' };
}

/** Whether `char` can appear inside a JavaScript identifier or member access before a call. */
function isIdentifierChar(char: string): boolean {
  return /[\w$]/u.test(char);
}

/** Advances `index` past whitespace and JavaScript line/block comments. */
function skipTrivia(source: string, index: number): number {
  let pos = index;
  while (pos < source.length) {
    const char = source[pos] ?? '';
    const next = source[pos + 1] ?? '';
    if (/\s/u.test(char)) {
      pos += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      pos += 2;
      while (pos < source.length && source[pos] !== '\n') {
        pos += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      pos += 2;
      while (pos + 1 < source.length && !(source[pos] === '*' && source[pos + 1] === '/')) {
        pos += 1;
      }
      pos += 2;
      continue;
    }
    break;
  }
  return pos;
}

/** Locates the first live `definePageMeta(...)` call in `script`, skipping comments and strings. */
function findDefinePageMetaCall(script: string): DefinePageMetaCall {
  const callee = 'definePageMeta';
  let quote: string | undefined;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < script.length; index += 1) {
    const char = script[index] ?? '';
    const next = script[index + 1] ?? '';
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote !== undefined) {
      if (char === '\\') {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (!script.startsWith(callee, index)) {
      continue;
    }
    const prev = index > 0 ? (script[index - 1] ?? '') : '';
    const after = script[index + callee.length] ?? '';
    if ((prev !== '' && (isIdentifierChar(prev) || prev === '.')) || isIdentifierChar(after)) {
      continue;
    }
    const openParen = skipTrivia(script, index + callee.length);
    if (script[openParen] !== '(') {
      continue;
    }
    const argStart = skipTrivia(script, openParen + 1);
    if (script[argStart] !== '{') {
      return { found: true, body: undefined };
    }
    return { found: true, body: extractBalancedBraces(script, argStart) };
  }
  return { found: false };
}

/** Returns the interior of `{ ... }` starting at `openIndex`, skipping strings and comments. */
function extractBalancedBraces(source: string, openIndex: number): string | undefined {
  let depth = 0;
  let quote: string | undefined;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index] ?? '';
    const next = source[index + 1] ?? '';
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote !== undefined) {
      if (char === '\\') {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openIndex + 1, index);
      }
    }
  }
  return undefined;
}

/** Reads the raw value expression of a top-level property inside an object literal body. */
function topLevelObjectProperty(body: string, key: string): ObjectPropertyLookup {
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote: string | undefined;
  let lineComment = false;
  let blockComment = false;
  let current = '';

  const entries: string[] = [];
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] ?? '';
    const next = body[index + 1] ?? '';
    if (lineComment) {
      if (char === '\n') {
        lineComment = false;
        current += ' ';
      }
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        current += ' ';
        index += 1;
      }
      continue;
    }
    if (quote !== undefined) {
      current += char;
      if (char === '\\') {
        current += next;
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      current += char;
      continue;
    }
    if (char === '{') braceDepth += 1;
    else if (char === '}') braceDepth -= 1;
    else if (char === '[') bracketDepth += 1;
    else if (char === ']') bracketDepth -= 1;
    else if (char === '(') parenDepth += 1;
    else if (char === ')') parenDepth -= 1;
    else if (char === ',' && braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
      entries.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  entries.push(current.trim());

  const valuePattern = new RegExp(`^(?:${key}|['"]${key}['"])\\s*:([\\s\\S]+)$`, 'u');
  const methodPattern = new RegExp(`^(?:get\\s+|async\\s+)?${key}\\s*\\(`, 'u');
  let result: ObjectPropertyLookup = { kind: 'missing' };
  for (const entry of entries) {
    if (entry === '') {
      continue;
    }
    if (
      entry.startsWith('...') ||
      entry.startsWith('[') ||
      entry === key ||
      methodPattern.test(entry)
    ) {
      result = { kind: 'dynamic' };
      continue;
    }
    const match = valuePattern.exec(entry);
    if (match !== null) {
      result = { kind: 'value', raw: match[1] ?? '' };
    }
  }
  return result;
}

/** Normalizes a layout file stem (`default`, `admin/index`) into its Nuxt layout name. */
function layoutNameOf(stem: string): string {
  return stem.endsWith('/index') ? stem.slice(0, -'/index'.length) : stem;
}

/**
 * Plans a Nuxt pages + layouts tree: one record per `.vue` page, nested the way Nuxt nests them,
 * with static `app/layouts/<name>.layout.{gql,ts}` records wired as ancestors for composition.
 */
export function planNuxtRoutes(input: PlanRoutesInput, routing: ResolvedRoutingConfig): RoutePlan {
  const artifacts = input.artifacts === undefined ? undefined : new Set(input.artifacts);
  const warnings: RouteWarning[] = [];
  const pagesPrefix = routing.pagesDir === '' ? '' : `${routing.pagesDir}/`;
  const layoutsPrefix =
    routing.layoutsDir === undefined || routing.layoutsDir === ''
      ? undefined
      : `${routing.layoutsDir}/`;
  const extensions = documentExtensionsOf(input.config.routing);

  const pages = new Map<string, PageFile>();
  const scriptPages: string[] = [];
  const layouts = new Map<string, PageFile>();
  const filesByRelative = new Map<string, { readonly absolute: string; readonly source: string }>();

  for (const absolute of Object.keys(input.files).toSorted()) {
    const relative = relativeTo(input.projectDir, absolute);
    const source = input.files[absolute] ?? '';
    filesByRelative.set(relative, { absolute: toPosix(absolute), source });

    if (pagesPrefix === '' || relative.startsWith(pagesPrefix)) {
      const key = relative.slice(pagesPrefix.length);
      if (key.endsWith(NUXT_PAGE_MODULE_SUFFIX)) {
        continue;
      }
      if (SCRIPT_PAGE.test(key)) {
        scriptPages.push(key);
        continue;
      }
      if (key.endsWith('.vue')) {
        const stem = key.slice(0, -'.vue'.length).replace(MODE_SUFFIX, '');
        pages.set(stem, { key, stem, absolute: toPosix(absolute) });
      }
      continue;
    }

    if (layoutsPrefix !== undefined && relative.startsWith(layoutsPrefix)) {
      const key = relative.slice(layoutsPrefix.length);
      if (key.endsWith('.vue')) {
        const stem = key.slice(0, -'.vue'.length).replace(MODE_SUFFIX, '');
        const layoutName = layoutNameOf(stem);
        if (!layouts.has(layoutName)) {
          layouts.set(layoutName, { key, stem, absolute: toPosix(absolute) });
        }
      }
    }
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

  /** Discovers the colocated `.page.<ext>` / `.layout.<ext>` or `.page.ts` / `.layout.ts` loader. */
  const resolveRoleLoader = (
    entry: PageFile,
    prefix: string,
    role: 'page' | 'layout',
    path: string,
    params: readonly RouteSegment[],
  ): PlannedLoader | undefined => {
    const marker = role === 'page' ? '.page' : '.layout';
    const moduleSuffix = role === 'page' ? NUXT_PAGE_MODULE_SUFFIX : NUXT_LAYOUT_MODULE_SUFFIX;
    const found: {
      readonly document: RawDocument;
      readonly surface: 'file' | 'page-module';
      readonly source: string;
    }[] = [];

    for (const extension of extensions) {
      const relative = `${prefix}${entry.stem}${marker}${extension}`;
      for (const document of documentsByPath.get(relative) ?? []) {
        if (document.kind === 'query' && queryOperationName(document) !== undefined) {
          found.push({ document, surface: 'file', source: toPosix(document.relativePath) });
        }
      }
    }

    if (found.length === 0) {
      const moduleRelative = `${prefix}${entry.stem}${moduleSuffix}`;
      const moduleFile = filesByRelative.get(moduleRelative);
      if (moduleFile !== undefined) {
        const resolution = resolvePageModule({
          file: moduleFile.absolute,
          relativePath: moduleRelative,
          source: moduleFile.source,
          documents: input.documents,
        });
        if (
          resolution.document !== undefined &&
          resolution.document.kind === 'query' &&
          queryOperationName(resolution.document) !== undefined
        ) {
          found.push({
            document: resolution.document,
            surface: 'page-module',
            source: moduleRelative,
          });
        }
      }
    }

    const chosen = found[0];
    if (chosen === undefined) {
      return undefined;
    }
    if (found.length > 1) {
      warnings.push({
        code: 'FLM3023',
        file: chosen.source,
        message:
          `"${chosen.source}" declares ${String(found.length)} query documents ` +
          `(${found.map((item) => item.document.name).join(', ')}); using "${chosen.document.name}" ` +
          `as the loader of "${prefix}${entry.key}".`,
      });
    }
    if (artifacts !== undefined && !artifacts.has(chosen.document.name)) {
      warnings.push({
        code: 'FLM3021',
        file: chosen.source,
        message:
          `"${chosen.source}" declares "${chosen.document.name}" but the compiler emitted no such artifact; the ` +
          `${role} will have no loader for it.`,
      });
      return undefined;
    }
    const variables = variablesOfDocument(chosen.document.raw, input.config);
    const names = params.map((param) => param.name);
    const sources = paramSources(path, variables, names, routing.params);
    for (const variable of variables) {
      if (
        PAGING_VARIABLES.has(variable.name) ||
        variable.defaultValue !== undefined ||
        sources.some((item) => item.variable === variable.name)
      ) {
        continue;
      }
      warnings.push({
        code: 'FLM3022',
        file: chosen.source,
        message:
          `"${chosen.source}" reads $${variable.name} (${variable.type}) but the ${role} "${path}" declares ` +
          `no "${variable.name}" param and the document has no default; add a param, give the ` +
          'variable a default, or map it in `routing.params`.',
      });
    }
    return {
      document: chosen.document.name,
      variables,
      params: sources,
      surface: chosen.surface,
      source: chosen.source,
      ...(chosen.document.client === undefined ? {} : { client: chosen.document.client }),
    };
  };

  const pageLoaderStems = new Map<string, string>();
  for (const document of input.documents) {
    const relative = toPosix(document.relativePath);
    if (pagesPrefix !== '' && !relative.startsWith(pagesPrefix)) {
      continue;
    }
    const inside = relative.slice(pagesPrefix.length);
    const extension = extensions.find((entry) => inside.endsWith(`.page${entry}`));
    if (extension !== undefined) {
      pageLoaderStems.set(inside.slice(0, -`.page${extension}`.length), relative);
    }
  }
  for (const relative of filesByRelative.keys()) {
    if (pagesPrefix !== '' && !relative.startsWith(pagesPrefix)) {
      continue;
    }
    const inside = relative.slice(pagesPrefix.length);
    if (inside.endsWith(NUXT_PAGE_MODULE_SUFFIX)) {
      const stem = inside.slice(0, -NUXT_PAGE_MODULE_SUFFIX.length);
      if (!pageLoaderStems.has(stem)) {
        pageLoaderStems.set(stem, relative);
      }
    }
  }
  for (const key of scriptPages) {
    const stem = key.replace(SCRIPT_PAGE, '').replace(MODE_SUFFIX, '');
    const document = pageLoaderStems.get(stem);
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

  const layoutRoutes = new Map<string, PlannedRoute>();
  if (layoutsPrefix !== undefined) {
    for (const [layoutName, layoutFile] of [...layouts.entries()].toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      const loader = resolveRoleLoader(layoutFile, layoutsPrefix, 'layout', '/', []);
      if (loader === undefined) {
        continue;
      }
      const recordName = `${LAYOUT_RECORD_PREFIX}${layoutName}`;
      layoutRoutes.set(layoutName, {
        name: recordName,
        path: '',
        segment: '',
        parent: undefined,
        kind: 'layout',
        component: layoutFile.absolute,
        params: [],
        loaders: [loader],
        children: [],
        indexRedirect: undefined,
      });
    }
  }

  const pageRoutes: PlannedRoute[] = [];
  const layoutChildren = new Map<string, string[]>();
  for (const page of [...pages.values()].toSorted((a, b) =>
    a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0,
  )) {
    const { path, params } = nuxtPathOf(page.stem);
    const parentPage = parentOf(page.stem);
    const loader = resolveRoleLoader(page, pagesPrefix, 'page', path, params);
    let parentName = parentPage?.key;
    if (parentPage === undefined) {
      const choice = staticNuxtLayoutOf(input.files[page.absolute] ?? '');
      const layoutName =
        choice.kind === 'default' ? 'default' : choice.kind === 'static' ? choice.name : undefined;
      const layoutRoute = layoutName === undefined ? undefined : layoutRoutes.get(layoutName);
      if (layoutRoute !== undefined) {
        parentName = layoutRoute.name;
        const list = layoutChildren.get(layoutRoute.name) ?? [];
        list.push(page.key);
        layoutChildren.set(layoutRoute.name, list);
      }
    }
    const parentPath = parentPage === undefined ? '' : nuxtPathOf(parentPage.stem).path;
    pageRoutes.push({
      name: page.key,
      path,
      segment:
        parentPage === undefined
          ? path
          : path.slice(parentPath === '/' ? 1 : parentPath.length + 1),
      parent: parentName,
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

  const resolvedLayouts: PlannedRoute[] = [];
  for (const route of layoutRoutes.values()) {
    resolvedLayouts.push({
      name: route.name,
      path: route.path,
      segment: route.segment,
      parent: route.parent,
      kind: route.kind,
      component: route.component,
      params: route.params,
      loaders: route.loaders,
      children: (layoutChildren.get(route.name) ?? []).toSorted(),
      indexRedirect: route.indexRedirect,
    });
  }
  const routes: PlannedRoute[] = [...resolvedLayouts, ...pageRoutes];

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
