/**
 * The page tree into a route plan (REQ-1, REQ-2, REQ-6).
 *
 * `planRoutes` is the pure half of filesystem routing: it takes the file tree, the documents the
 * compiler extracted and the artifacts it compiled, and returns the route table a generator emits.
 * Nothing here touches the filesystem or Vite, so the whole convention matrix is unit-testable, and
 * the Vite plugin only has to walk `src/pages`, call `extractProject` once and hand the result over.
 *
 * The plan is a flat list of records with a `parent` name, layouts included; `defineFlammeRoutes`
 * turns it into vue-router records at runtime (see `./define.js`). Layouts keep the pages of their
 * own directory and nest the next layout below them, so a page is wrapped by every layout between
 * the pages root and its own directory.
 *
 * ## Which document becomes the page's loader
 *
 * A page's **primary** query comes from one of the two surfaces the page owns (REQ-2):
 *
 * | surface | how the page declares it |
 * | --- | --- |
 * | colocated document | `+page.gql` beside the page (or in the directory named after it) |
 * | page module | the `Page` export of `+page.ts`, resolved to a document |
 *
 * Fragments and mutations are never loaders. A directory that declares both surfaces is an error
 * (`FLM1030`, reported by the compiler) and the document file is the loader. A page that somehow
 * yields two query documents on its primary surface gets a warning naming both (`FLM3004`), so the
 * choice is never silent.
 *
 * ## More than one document on a route
 *
 * A page directory may also declare an **additional** document per handle:
 * `+page.<handle>.gql` (a layout's is `+layout.<handle>.gql`, and the pattern follows a configured
 * `routing.documentFile`). Every named query becomes its own loader on the same route, ordered after
 * the primary one and sorted by handle, so the request-count guarantee reads "one request per
 * declared document, all issued during navigation". The primary keeps `meta.loaders[0]`, which is
 * what `usePageQuery()` reads; a page reads a named document with
 * `usePageQuery({ document: '<handle>' })` or by index with `usePageQuery({ document: 0 })`.
 *
 * Nothing is pruned: a declared document is always loaded, even when no component of the page reads
 * it, because the declaration is what a page's data needs are and a route that silently dropped one
 * would make the file's presence a lie.
 */

import {
  LAYOUT_MODULE_FILE,
  PAGE_MODULE_FILE,
  resolvePageModule,
  toPosix,
  type RawDocument,
  type ResolvedConfig,
} from '@flamme/core';
import { Kind } from 'graphql';

import {
  DEFAULT_PAGES_DIR,
  LAYOUT_DOCUMENT_FILE,
  PAGE_DOCUMENT_FILE,
  documentHandle,
  isLayoutFile,
  isNotFoundFile,
  isPageFile,
  nameOfLayout,
  nameOfPage,
  parseSegment,
  pathOfPage,
  splitPath,
  type RouteSegment,
} from './conventions.js';
import {
  paramSources,
  variablesOfDocument,
  type RouteParamOverrides,
  type RouteParamSource,
  type RouteVariable,
} from './variables.js';

/** The routing conventions, resolved (`FlammeConfig.routing`). */
export interface ResolvedRoutingConfig {
  /** Directory that holds the pages, relative to the project root. Default `src/pages`. */
  readonly pagesDir: string;
  /** The colocated document file name for a page. Default `+page.gql`. */
  readonly documentFile: string;
  /** The colocated document file name for a layout. Default `+layout.gql`. */
  readonly layoutDocumentFile: string;
  /** Per-route param renames, keyed by route path pattern. */
  readonly params: RouteParamOverrides;
}

/** One document a route's loader runs. */
export interface PlannedLoader {
  /** The document name, which is also the artifact's exported name. */
  readonly document: string;
  /** The document's variables, in declaration order. */
  readonly variables: readonly RouteVariable[];
  /** The route params assigned to those variables, in variable order. */
  readonly params: readonly RouteParamSource[];
  /**
   * The surface the route's loader came from: `file` for a colocated document,
   * `page-module` for the `Page` export of `+page.ts`.
   */
  readonly surface: string;
  /** The source file, relative to the project root. */
  readonly source: string;
  /**
   * The handle of a named document (`+page.<handle>.gql`), or `undefined` for the page's primary
   * document. The generator emits it so the page can name the read
   * (`usePageQuery({ document: '<handle>' })`); a single-document route has no handle and its
   * generated record is byte-identical to the one this convention has always produced.
   */
  readonly handle: string | undefined;
}

/** One record of the planned route table. */
export interface PlannedRoute {
  /** The route name: the file path with `.` separators (`[id]`, `teams.[teamId]`). */
  readonly name: string;
  /** The absolute route path (`/:id`, `/teams/:teamId`). */
  readonly path: string;
  /** The path relative to the parent record's path; `''` for a page on its layout's own path. */
  readonly segment: string;
  /** The name of the record this one nests under; `undefined` at the top level. */
  readonly parent: string | undefined;
  /** `page` or `layout`; the generated module tags each record's `meta` with it. */
  readonly kind: 'page' | 'layout';
  /** Absolute path of the `.vue` file. */
  readonly component: string;
  /** The route's params, catch-all and directory params included. */
  readonly params: readonly RouteSegment[];
  /** The loaders the record's `meta.loaders` carries, in declaration order. */
  readonly loaders: readonly PlannedLoader[];
  /** Child record names, sorted; layouts only. */
  readonly children: readonly string[];
  /**
   * The layout a page renders when its nearest ancestor layout has no record of its own (a pathless
   * layout that owns no page). Absolute path of the `.vue` file; `undefined` for every other page.
   */
  readonly layout?: string | undefined;
  /**
   * The directory's index page, which a pathless layout record redirects to.
   *
   * A layout at the pages root has no path segment of its own, so it cannot also be the record for
   * `/` when an `index.vue` exists: vue-router resolves `''` to the parent's location, and the
   * layout would be replaced by (not wrapped around) the page. The layout therefore redirects to its
   * index page's full path, which matches the child record inside it.
   */
  readonly indexRedirect: string | undefined;
}

/** A generation-time finding about the route tree. */
export interface RouteWarning {
  /** A stable code, in the compiler's `FLM` namespace. */
  readonly code: 'FLM3001' | 'FLM3002' | 'FLM3003' | 'FLM3004';
  /** The project-relative file the warning is about. */
  readonly file: string;
  /** One actionable sentence. */
  readonly message: string;
}

/** What {@link planRoutes} produced. */
export interface RoutePlan {
  /** Every planned record, sorted by name. */
  readonly routes: readonly PlannedRoute[];
  /** The records with no parent, in the order the tree declares them. */
  readonly roots: readonly string[];
  /** The pages directory, relative to the project root. */
  readonly pagesDir: string;
  /** The project root, absolute; the module emitter resolves component specifiers from it. */
  readonly projectDir: string;
  /** The generated directory, absolute; the module emitter resolves specifiers against it. */
  readonly runtimeDir: string;
  /** The colocated document file name for a page. */
  readonly documentFile: string;
  /** The colocated document file name for a layout. */
  readonly layoutDocumentFile: string;
  /** Warnings, sorted by file then code. */
  readonly warnings: readonly RouteWarning[];
}

/** The input of {@link planRoutes}: the resolved config, the tree and the compiled documents. */
export interface PlanRoutesInput {
  /** The resolved compiler config; `config.routing` supplies the conventions. */
  readonly config: ResolvedConfig;
  /** The project root, absolute. */
  readonly projectDir: string;
  /** The generated directory, absolute; component specifiers are relative to it. */
  readonly runtimeDir: string;
  /** Every file the walk discovered, as absolute path -> source text. */
  readonly files: Readonly<Record<string, string>>;
  /** Every extracted document, as `extractProject` reports it. */
  readonly documents: readonly RawDocument[];
  /** The compiled artifact names; omitted entries are reported, not dropped. */
  readonly artifacts?: readonly string[];
}

/** A planned record before its optional parent is decided. */
type ParentlessRoute = Omit<PlannedRoute, 'parent'>;

/**
 * Builds a full {@link PlannedRoute} from a parentless one. `parent` is a required property that may
 * hold `undefined`, which keeps `exactOptionalPropertyTypes` out of the way: the record always
 * carries the key, and a consumer compares it against `undefined` rather than probing for it.
 */
function withParent(route: ParentlessRoute, parent: string | undefined): PlannedRoute {
  return { ...route, parent };
}

/** One extracted document with the surface it came from. */
interface Candidate {
  readonly document: RawDocument;
  readonly surface: string;
  /** The page module that declares the loader, for the `page-module` surface only. */
  readonly module?: string;
  /** The handle of a named document, or `undefined` for the primary surface. */
  readonly handle?: string;
}

/** Reads `config.routing`, filling in every default (`FlammeConfig.routing`). */
export function resolveRoutingConfig(config: ResolvedConfig): ResolvedRoutingConfig {
  const routing: unknown = config.routing;
  const record = typeof routing === 'object' && routing !== null ? routing : {};
  return {
    pagesDir: stringOption(record, 'pagesDir', DEFAULT_PAGES_DIR),
    documentFile: stringOption(record, 'documentFile', PAGE_DOCUMENT_FILE),
    layoutDocumentFile: stringOption(record, 'layoutDocumentFile', LAYOUT_DOCUMENT_FILE),
    params: paramsOption(record),
  };
}

/** One string option of `config.routing`, or its default. */
function stringOption(record: object, key: string, fallback: string): string {
  const value = Reflect.get(record, key);
  return typeof value === 'string' && value.length > 0 ? toPosix(value) : fallback;
}

/** The `params` option, with every non-string entry dropped. */
function paramsOption(record: object): RouteParamOverrides {
  const value = Reflect.get(record, 'params');
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const out: Record<string, Readonly<Record<string, string>>> = {};
  for (const [path, renames] of Object.entries(value)) {
    if (typeof renames !== 'object' || renames === null) {
      continue;
    }
    const entry: Record<string, string> = {};
    for (const [param, variable] of Object.entries(renames)) {
      if (typeof variable === 'string' && variable.length > 0) {
        entry[param] = variable;
      }
    }
    out[path] = entry;
  }
  return out;
}

/** The directory chain of a pages-relative directory as segments. */
function segmentsOfDirectory(dir: string): readonly string[] {
  return dir === '' ? [] : dir.split('/');
}

/** The project-relative posix path of an absolute path. */
function relativeTo(projectDir: string, absolute: string): string {
  const prefix = projectDir.endsWith('/') ? projectDir : `${projectDir}/`;
  return toPosix(absolute.startsWith(prefix) ? absolute.slice(prefix.length) : absolute);
}

/** The variable names a connection document adds for its own paging, which no param drives. */
const PAGING_VARIABLES = new Set(['first', 'after', 'last', 'before']);

/** The operation name of a document when it is a query, `undefined` otherwise. */
function queryOperationName(document: RawDocument): string | undefined {
  for (const definition of document.ast.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    // A page's own document is a query; `subscription` and `mutation` are not loadable by a route.
    // The operation kind is compared as a string because the AST's enum is not shared with the
    // graphql package's runtime values under `verbatimModuleSyntax`.
    const operation: string = definition.operation;
    return operation === 'query' ? definition.name?.value : undefined;
  }
  return undefined;
}

/** Registers one named document under its handle; the first declaration of a handle wins. */
function addNamedDocument(
  target: Map<string, Map<string, string>>,
  dir: string,
  handle: string | undefined,
  absolute: string,
): void {
  if (handle === undefined) {
    return;
  }
  const handles = target.get(dir) ?? new Map<string, string>();
  if (!handles.has(handle)) {
    handles.set(handle, absolute);
    target.set(dir, handles);
  }
}

/** The depth of a pages-relative directory (`''` is 0). */
function depthOf(value: string): number {
  return value === '' ? 0 : value.split('/').length;
}

/** Sorts directories shallow-first, then by name, so a parent is always planned before its child. */
function byDepthThenName(a: string, b: string): number {
  if (depthOf(a) !== depthOf(b)) {
    return depthOf(a) - depthOf(b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Plans the route table. Pure: the same input always produces the same plan, which is what makes the
 * generated module stable and the golden tests meaningful.
 */
export function planRoutes(input: PlanRoutesInput): RoutePlan {
  const routing = resolveRoutingConfig(input.config);
  const artifacts = new Set(input.artifacts ?? []);
  const warnings: RouteWarning[] = [];

  const pagesPrefix = routing.pagesDir === '' ? '' : `${routing.pagesDir}/`;
  const isInsidePages = (relative: string): boolean =>
    pagesPrefix === '' || relative.startsWith(pagesPrefix);

  /** Every file under the pages directory, keyed by its pages-relative path. */
  const pageFiles = new Map<string, string>();
  const layoutFiles = new Map<string, string>();
  const documentFiles = new Map<string, string>();
  const layoutDocuments = new Map<string, string>();
  /** Directory -> the named page documents it declares, keyed by handle. */
  const namedPageDocuments = new Map<string, Map<string, string>>();
  /** Directory -> the named layout documents it declares, keyed by handle. */
  const namedLayoutDocuments = new Map<string, Map<string, string>>();
  const pageModules = new Map<string, string>();
  const layoutModules = new Map<string, string>();
  for (const absolute of Object.keys(input.files).toSorted()) {
    const relative = relativeTo(input.projectDir, absolute);
    if (!isInsidePages(relative)) {
      continue;
    }
    const inside = pagesPrefix === '' ? relative : relative.slice(pagesPrefix.length);
    const { dir, file } = splitPath(inside);
    if (isLayoutFile(file)) {
      layoutFiles.set(dir, absolute);
    } else if (file === routing.documentFile) {
      documentFiles.set(dir, absolute);
    } else if (file === routing.layoutDocumentFile) {
      layoutDocuments.set(dir, absolute);
    } else if (file === PAGE_MODULE_FILE) {
      pageModules.set(dir, absolute);
    } else if (file === LAYOUT_MODULE_FILE) {
      layoutModules.set(dir, absolute);
    } else if (isPageFile(file)) {
      pageFiles.set(inside, absolute);
    } else {
      // A named document is a `.gql` file whose name follows the convention, in either role.
      addNamedDocument(namedPageDocuments, dir, documentHandle(file, routing.documentFile), absolute);
      addNamedDocument(
        namedLayoutDocuments,
        dir,
        documentHandle(file, routing.layoutDocumentFile),
        absolute,
      );
    }
  }

  /** The documents of one source file, with the colocated one appended for its directory. */
  const documentsBySource = new Map<string, Candidate[]>();
  for (const document of input.documents) {
    const relative = toPosix(document.relativePath);
    if (!isInsidePages(relative)) {
      continue;
    }
    const list = documentsBySource.get(relative) ?? [];
    list.push({ document, surface: document.surface });
    documentsBySource.set(relative, list);
  }

  const dirs = new Set<string>(['']);
  for (const inside of pageFiles.keys()) {
    dirs.add(splitPath(inside).dir);
  }
  for (const dir of layoutFiles.keys()) {
    dirs.add(dir);
  }

  const routes: PlannedRoute[] = [];
  const byName = new Map<string, PlannedRoute>();
  const push = (route: PlannedRoute): void => {
    routes.push(route);
    byName.set(route.name, route);
  };

  const segmentsOf = segmentsOfDirectory;

  /**
   * `true` when a file exists in the same directory as the layout being built. A pathless layout
   * renders `/` itself, so a sibling page (its index, its `[id]`) is never reachable: the layout is
   * nested under its own parent and its children are dropped. Such a file is reported instead.
   */
  const siblingExists = (layoutAbsolute: string): boolean => {
    const directory = layoutAbsolute.slice(0, layoutAbsolute.lastIndexOf('/'));
    return Object.keys(input.files).some(
      (path) =>
        path !== layoutAbsolute &&
        path.startsWith(`${directory}/`) &&
        !path.slice(directory.length + 1).includes('/') &&
        isPageFile(path.slice(path.lastIndexOf('/') + 1)),
    );
  };

  /** The loader one query candidate produces, with its variable warnings; `undefined` for a non-query. */
  const loaderOf = (
    candidate: Candidate,
    relativePath: string,
    pathPattern: string,
    params: readonly string[],
    report: boolean,
  ): PlannedLoader | undefined => {
    if (candidate.document.kind !== 'query' || queryOperationName(candidate.document) === undefined) {
      return undefined;
    }
    const document = candidate.document;
    const variables = variablesOfDocument(document.raw, input.config);
    const sources = paramSources(pathPattern, variables, params, routing.params);
    for (const variable of variables) {
      if (
        PAGING_VARIABLES.has(variable.name) ||
        variable.defaultValue !== undefined ||
        sources.some((source) => source.variable === variable.name)
      ) {
        continue;
      }
      if (report) {
        warnings.push({
          code: 'FLM3003',
          file: relativePath,
          message:
            `"${relativePath}" reads $${variable.name} (${variable.type}) but the route ` +
            `"${pathPattern}" declares no "${variable.name}" param and the document has no default; ` +
            'add a param, give the variable a default, or map it in `routing.params`.',
        });
      }
    }
    return {
      document: document.name,
      variables,
      params: sources,
      surface: candidate.surface,
      // The file the loader is declared in: the page's own file, or the page module that
      // exports the document.
      source: candidate.module ?? relativePath,
      handle: candidate.handle,
    };
  };

  /**
   * The loaders one file's **primary** query documents produce, with the surface choice applied.
   *
   * The primary surface is unchanged from the one-query convention: the first query wins, and more
   * than one query on that surface is FLM3004. Named documents are additional loaders
   * ({@link namedLoadersOf}) and never compete for the primary slot.
   */
  const loadersOf = (
    relativePath: string,
    candidates: readonly Candidate[],
    pathPattern: string,
    params: readonly string[],
    report = true,
  ): readonly PlannedLoader[] => {
    const queries = candidates.filter(
      (candidate) => candidate.document.kind === 'query' && queryOperationName(candidate.document) !== undefined,
    );
    if (queries.length === 0) {
      return [];
    }
    const chosen = queries[0];
    if (queries.length > 1 && report) {
      warnings.push({
        code: 'FLM3004',
        file: relativePath,
        message:
          `"${relativePath}" declares ${String(queries.length)} query documents ` +
          `(${queries.map((candidate) => candidate.document.name).join(', ')}); using ` +
          `"${chosen?.document.name ?? '?'}" from the ${chosen?.surface ?? '?'} surface.`,
      });
    }
    if (chosen === undefined) {
      return [];
    }
    const loader = loaderOf(chosen, relativePath, pathPattern, params, report);
    return loader === undefined ? [] : [loader];
  };

  /** The loaders one file's named documents produce, sorted by handle. */
  const namedLoadersOf = (
    relativePath: string,
    candidates: readonly Candidate[],
    pathPattern: string,
    params: readonly string[],
  ): readonly PlannedLoader[] => {
    const sorted = [...candidates].toSorted((a, b) =>
      (a.handle ?? '') < (b.handle ?? '') ? -1 : (a.handle ?? '') > (b.handle ?? '') ? 1 : 0,
    );
    const loaders: PlannedLoader[] = [];
    for (const candidate of sorted) {
      const loader = loaderOf(candidate, relativePath, pathPattern, params, true);
      if (loader !== undefined) {
        loaders.push(loader);
      }
    }
    return loaders;
  };

  /**
   * The candidate documents of one absolute `.vue` file, from the two surfaces the page owns.
   *
   * A colocated `+page.gql` belongs to the **page** of its directory, and a `+layout.gql` to the
   * layout: a layout document sits beside the pages it wraps and outlives them, which is what a
   * layout query is for. A `+page.ts`/`+layout.ts` contributes the document its `Page` export
   * resolves to, read with the same resolver the compiler validates with, so two pages that import
   * one document get two loaders over one artifact.
   *
   * A directory that declares both surfaces is FLM1030 in the compiler, and the document file is the
   * loader here, so the plan stays deterministic while the build fails loudly.
   */
  const candidatesOf = (absolute: string, scope: 'layout' | 'page'): readonly Candidate[] => {
    const relative = relativeTo(input.projectDir, absolute);
    const inline = documentsBySource.get(relative) ?? [];
    const { dir, file } = splitPath(relative);
    const insideDir = pagesPrefix === '' ? dir : dir.slice(pagesPrefix.length);
    // A layout's document is `+layout.gql` in its own directory. A page's is `+page.gql` in its own
    // directory, or - for the plain `x.vue` spelling, which has a URL segment of its own - in the
    // directory named after the page, so `search/[term].vue` reads `search/[term]/+page.gql` and a
    // root-level `[[id]].vue` reads `[[id]]/+page.gql`.
    const base = file.replace(/\.vue$/, '');
    const named = insideDir === '' ? base : `${insideDir}/${base}`;
    const colocated =
      scope === 'layout'
        ? layoutDocuments.get(insideDir)
        : (documentFiles.get(named) ?? documentFiles.get(insideDir));
    if (colocated !== undefined) {
      const colocatedRelative = relativeTo(input.projectDir, colocated);
      return [...inline, ...(documentsBySource.get(colocatedRelative) ?? [])];
    }
    const module =
      scope === 'layout'
        ? layoutModules.get(insideDir)
        : (pageModules.get(named) ?? pageModules.get(insideDir));
    if (module === undefined) {
      return inline;
    }
    const document = moduleDocument(module);
    return document === undefined
      ? inline
      : [...inline, { document, surface: 'page-module', module: relativeTo(input.projectDir, module) }];
  };

  /**
   * The named documents of one absolute `.vue` file (`+page.<handle>.gql`, `+layout.<handle>.gql`).
   *
   * A page looks in its own directory first and then in the directory named after it, so
   * `search/[term].vue` may declare `search/[term]/+page.moves.gql`; the more specific directory wins
   * a handle declared in both. A layout only owns the directory it sits in. Order does not matter
   * here: {@link namedLoadersOf} sorts by handle, which is what makes the generated table stable.
   */
  const namedCandidatesOf = (absolute: string, scope: 'layout' | 'page'): readonly Candidate[] => {
    const relative = relativeTo(input.projectDir, absolute);
    const { dir, file } = splitPath(relative);
    const insideDir = pagesPrefix === '' ? dir : dir.slice(pagesPrefix.length);
    const base = file.replace(/\.vue$/, '');
    const namedDir = insideDir === '' ? base : `${insideDir}/${base}`;
    const directories =
      scope === 'layout' || namedDir === insideDir ? [insideDir] : [namedDir, insideDir];
    const found = new Map<string, Candidate>();
    for (const directory of directories) {
      const source = scope === 'layout' ? namedLayoutDocuments : namedPageDocuments;
      for (const [handle, document] of source.get(directory) ?? []) {
        if (found.has(handle)) {
          continue;
        }
        const documentRelative = relativeTo(input.projectDir, document);
        for (const candidate of documentsBySource.get(documentRelative) ?? []) {
          found.set(handle, { ...candidate, handle });
        }
      }
    }
    return [...found.values()];
  };

  /** The document a page module's `Page` export resolves to, or `undefined` (the compiler reports why). */
  const moduleDocument = (module: string): RawDocument | undefined => {
    const relative = relativeTo(input.projectDir, module);
    const source = input.files[module];
    if (source === undefined) {
      return undefined;
    }
    const resolution = resolvePageModule({
      file: toPosix(module),
      relativePath: relative,
      source,
      documents: input.documents,
    });
    return resolution.document;
  };

  /**
   * The nearest ancestor of `dir` that has a layout, `dir` itself excluded. A `+layout.vue` wraps
   * the pages *below* its directory, so the page that shares the layout's directory (`teams/index.vue`
   * beside `teams/+layout.vue`) is that layout's child, not a sibling of it.
   */
  const nearestLayout = (dir: string): string | undefined => {
    let current = dir;
    for (;;) {
      if (layoutFiles.has(current)) {
        return nameOfLayout(segmentsOf(current));
      }
      if (current === '') {
        return undefined;
      }
      current = splitPath(current).dir;
    }
  };

  /** The layout of a page in `dir`: the nearest ancestor, or `dir`'s own layout for its index. */
  const layoutForPage = (dir: string, file: string): string | undefined => {
    const isIndex = file === 'index.vue';
    return isIndex ? nearestLayout(splitPath(dir).dir) : nearestLayout(dir);
  };

  /** The path of one record relative to its parent's path. */
  const segmentOf = (path: string, parentName: string | undefined): string => {
    if (parentName === undefined) {
      return path;
    }
    const parent = byName.get(parentName);
    if (parent === undefined || parent.path === '/') {
      return path.replace(/^\//, '');
    }
    return path.slice(parent.path.length).replace(/^\//, '');
  };

  /**
   * The path a pathless layout redirects `/` to, or `undefined` when no root page can be rendered
   * there.
   *
   * Its own `index.vue` needs no redirect (the `''` child matches `/` with the parent). Otherwise a
   * sibling is the target: a static page (`/about`), a sibling layout (`/teams`, which owns
   * `teams/index.vue`), or a **dynamic** page whose variable has a default, which is reachable at
   * that default (`[[id]].vue` with `$id: Int! = 1` is `/1`). A dynamic page with no default cannot
   * be a target: `/` would resolve back to the layout itself.
   */
  const staticAnchor = (): string | undefined => {
    if (pageFiles.has('index.vue')) {
      return undefined;
    }
    const roots = [...pageFiles.entries()]
      .filter(([inside]) => !inside.includes('/') && !isNotFoundFile(splitPath(inside).file))
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    // a static page is the best target; a dynamic page only qualifies at its own default
    for (const [inside, absolute] of roots) {
      const { path, params } = pathOfPage([], splitPath(inside).file);
      if (params.length === 0 && path !== '/') {
        return path;
      }
      void absolute;
    }
    for (const [inside, absolute] of roots) {
      const { params } = pathOfPage([], splitPath(inside).file);
      if (params.length === 0) {
        continue;
      }
      const defaults = defaultPath(absolute, inside, params);
      if (defaults !== undefined) {
        return defaults;
      }
    }
    for (const dir of [...layoutFiles.keys()].toSorted(byDepthThenName)) {
      if (dir === '' || splitPath(dir).dir !== '') {
        continue;
      }
      return pathOfPage(dir.split('/'), 'index.vue').path;
    }
    return undefined;
  };

  /**
   * The path of a dynamic root page at its own defaults (`/:id?` with `$id = 1` is `/1`), or
   * `undefined` when its query declares no default for a param (the page has no static spelling).
   */
  const defaultPath = (
    absolute: string,
    inside: string,
    params: readonly RouteSegment[],
  ): string | undefined => {
    const loaders = loadersOf(
      relativeTo(input.projectDir, absolute),
      candidatesOf(absolute, 'page'),
      pathOfPage([], splitPath(inside).file).path,
      params.map((param) => param.name),
      false,
    );
    const values: string[] = [];
    for (const param of params) {
      const variable = loaders[0]?.variables.find((entry) => entry.name === param.name);
      const fallback = variable?.defaultValue;
      if (fallback === undefined || fallback === null || typeof fallback === 'boolean') {
        return undefined;
      }
      values.push(String(fallback));
    }
    return `/${values.join('/')}`;
  };

  // A root layout that owns no page renders nothing: every root page keeps its own record and
  // renders the layout itself (`meta.layout`), so `+layout.vue` beside `[id].vue` still wraps the
  // page. It is a warning, not a silent drop, because the layout's own query would then never run.
  for (const dir of [...layoutFiles.keys()].toSorted(byDepthThenName)) {
    const absolute = layoutFiles.get(dir);
    if (absolute === undefined || pathOfPage(segmentsOf(dir), 'index.vue').path !== '/') {
      continue;
    }
    if (pageFiles.has('index.vue') || !siblingExists(absolute)) {
      continue;
    }
    warnings.push({
      code: 'FLM3001',
      file: relativeTo(input.projectDir, absolute),
      message:
        `"${relativeTo(input.projectDir, absolute)}" has no index page, so it is not a route ` +
        'record of its own; every root-level page renders it through `meta.layout`. Add an ' +
        '`index.vue` to make it the record for `/`, or move the layout to the directory it wraps.',
    });
  }

  // Pass 1: a record per layout, shallowest first.
  for (const dir of [...dirs].toSorted(byDepthThenName)) {
    const absolute = layoutFiles.get(dir);
    if (absolute === undefined) {
      continue;
    }
    const segments = segmentsOf(dir);
    const parent = dir === '' ? undefined : nearestLayout(splitPath(dir).dir);
    const { path, params } = pathOfPage(segments, 'index.vue');
    const indexInside = dir === '' ? 'index.vue' : `${dir}/index.vue`;
    const indexPage = pageFiles.get(indexInside);
    // A pathless layout is the record for `/` when it owns that page itself: its `index.vue` child
    // takes the empty segment, which vue-router matches together with the parent. Without an index
    // page it renders `/` through a redirect to the root page that owns a static spelling (a static
    // sibling, or a dynamic page at its variable's default), and when no root page has one the
    // layout has no record at all: its pages render it themselves (`meta.layout`).
    const indexPath = path !== '/' ? undefined : staticAnchor();
    if (path === '/' && indexPage === undefined && indexPath === undefined) {
      continue;
    }
    push(
      withParent(
        {
          name: nameOfLayout(segments),
          path,
          segment: segmentOf(path, parent),
          kind: 'layout',
          component: absolute,
          params,
          loaders: [
            ...loadersOf(
              relativeTo(input.projectDir, absolute),
              candidatesOf(absolute, 'layout'),
              path,
              params.map((param) => param.name),
            ),
            ...namedLoadersOf(
              relativeTo(input.projectDir, absolute),
              namedCandidatesOf(absolute, 'layout'),
              path,
              params.map((param) => param.name),
            ),
          ],
          children: [],
          indexRedirect: indexPath,
        },
        parent,
      ),
    );
  }

  // Pass 2: a record per page.
  for (const [inside, absolute] of [...pageFiles.entries()].toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const { dir, file } = splitPath(inside);
    const segments = segmentsOf(dir);
    const { path, params } = pathOfPage(segments, file);
    const name = nameOfPage(segments, file);
    if (byName.has(name)) {
      warnings.push({
        code: 'FLM3001',
        file: relativeTo(input.projectDir, absolute),
        message: `"${relativeTo(input.projectDir, absolute)}" plans the same route name "${name}" as another file; the first one wins.`,
      });
      continue;
    }
    const catchAll = isNotFoundFile(file);
    // A catch-all only ever matches at the end of a path, so it is a top-level record with the
    // route's own absolute path; nesting it under a layout would make it unmatchable.
    const parent = catchAll ? undefined : layoutForPage(dir, file);

    const directoryParams = segments.flatMap((segment) => {
      const parsed = parseSegment(segment);
      return parsed === undefined ? [] : [parsed.name];
    });
    // A page whose nearest layout has no record of its own (a pathless layout that owns no page)
    // renders that layout itself: `meta.layout` is what `defineFlammeRoutes` reads for it, so the
    // page keeps its single source of truth (its own loader) and the shell still wraps it.
    const ownLayout = parent === undefined || byName.has(parent) ? undefined : layoutFiles.get(dir);
    // A page that renders its own layout is a top-level record: its would-be parent has no record.
    const attached = ownLayout === undefined ? parent : undefined;
    push(
      withParent(
        {
          name,
          path,
          segment:
            catchAll || ownLayout !== undefined ? path : segmentOf(path, parent),
          kind: 'page',
          component: absolute,
          params,
          loaders: [
            ...loadersOf(
              relativeTo(input.projectDir, absolute),
              candidatesOf(absolute, 'page'),
              path,
              [...new Set([...directoryParams, ...params.map((param) => param.name)])],
            ),
            ...namedLoadersOf(
              relativeTo(input.projectDir, absolute),
              namedCandidatesOf(absolute, 'page'),
              path,
              [...new Set([...directoryParams, ...params.map((param) => param.name)])],
            ),
          ],
          children: [],
          indexRedirect: undefined,
          ...(ownLayout === undefined ? {} : { layout: ownLayout }),
        },
        attached,
      ),
    );
  }

  // Pass 3: wire the children, pages first and the nested layout last.
  for (const route of routes) {
    if (route.kind !== 'layout') {
      continue;
    }
    const dir = route.name === '+layout' ? '' : route.name.slice(0, -'.+layout'.length);
    const childNames: string[] = [];
    for (const inside of pageFiles.keys()) {
      if (splitPath(inside).dir !== dir) {
        continue;
      }
      const child = nameOfPage(dir === '' ? [] : dir.split('/'), splitPath(inside).file);
      if (byName.has(child)) {
        childNames.push(child);
      }
    }
    for (const childDir of layoutFiles.keys()) {
      if (childDir === dir || (dir !== '' && splitPath(childDir).dir !== dir)) {
        continue;
      }
      if (dir === '' && childDir === '') {
        continue;
      }
      const child = nameOfLayout(childDir === '' ? [] : childDir.split('/'));
      if (byName.has(child)) {
        childNames.push(child);
      }
    }
    (route as { children: readonly string[] }).children = [...new Set(childNames)].toSorted();
  }

  for (const route of routes) {
    for (const loader of route.loaders) {
      if (artifacts.size > 0 && !artifacts.has(loader.document)) {
        warnings.push({
          code: 'FLM3002',
          file: loader.source,
          message:
            `"${loader.source}" declares "${loader.document}" but the compiler emitted no such ` +
            'artifact; the route will have no loader for it.',
        });
      }
    }
  }

  const sorted = routes.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    routes: sorted,
    roots: sorted
      .filter((route) => route.parent === undefined)
      .map((route) => route.name),
    pagesDir: routing.pagesDir,
    projectDir: input.projectDir,
    runtimeDir: input.runtimeDir,
    documentFile: routing.documentFile,
    layoutDocumentFile: routing.layoutDocumentFile,
    warnings: warnings.toSorted((a, b) => {
      if (a.file !== b.file) {
        return a.file < b.file ? -1 : 1;
      }
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    }),
  };
}
