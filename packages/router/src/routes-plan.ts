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
 * A route's own document is its record's document, and a selection a component renders is a
 * fragment (`useFragment`) or, when the component genuinely owns a request, a standalone document
 * it reads with `useQuery(Document, variables)`. A **route group** is not a second document: it is
 * a directory whose name is wrapped in parentheses (`(marketing)`), which shares a layout without
 * adding a URL segment. A group declares a layout and the routes inside it:
 *
 * | file | role |
 * | --- | --- |
 * | `(name)/+layout.vue` | the layout every record under `(name)` renders, at any depth |
 * | `(name)/+layout.gql`, or a `+layout.ts` exporting `Page` | the layout's own document |
 *
 * The group contributes no URL segment, so its layout renders at the URL of the route the group
 * sits in and is planned as a **pathless layout record** (`segment: ''`) under the nearest ancestor
 * layout record, with the pages declared inside the group as its children. Sibling order is what
 * makes that work at runtime: a page that owns a URL sorts before the pathless layout that renders
 * at the same URL, so vue-router matches the page, and the layout is reached at the URLs only it
 * covers. A group whose layout has no ancestor record to nest under becomes a root record at the
 * elided URL, and the rules a root layout obeys apply to it: it is the record for `/` when it owns a
 * page there, it redirects `/` to the page in its subtree that can serve `/` otherwise, and with
 * neither it has no record at all and the records inside it render it themselves through
 * `meta.layout`.
 *
 * A **`+page.*` file directly inside a group directory** is the pathless page record this shape
 * replaced, and it is a compiler error (`FLM1050`): a group declares no page. The planner drops such
 * a file rather than planning a record the compiler refuses to compile. A file below a group's
 * directory is an ordinary route of the group (`(name)/about.vue` is `/about`), not a stray. The
 * retired `+page.<handle>.gql`/`+layout.<handle>.gql` spelling is `FLM3007` and never a loader.
 *
 * A file the convention names but a narrowed `routing.documentExtensions` does not accept
 * (`+page.graphql` in a project configured for `.gql`) is `FLM3016`: the name says it is a page's
 * document, the configuration says it is not, and nothing else in the build would mention it.
 *
 * Nothing is pruned: a declared document is always loaded, even when no component of the route
 * reads it, because the declaration is what a page's data needs are and a route that silently
 * dropped one would make the file's presence a lie.
 */

import {
  DEFAULT_DOCUMENT_EXTENSIONS,
  LAYOUT_MODULE_FILE,
  PAGE_MODULE_FILE,
  documentExtensionsOf,
  documentFileNames,
  resolvePageModule,
  toPosix,
  type RawDocument,
  type ResolvedConfig,
} from '@flamme/core';
import { Kind } from 'graphql';

import {
  CATCH_ALL_PARAM,
  DEFAULT_PAGES_DIR,
  LAYOUT_DOCUMENT_FILE,
  LAYOUT_FILE,
  PAGE_COMPONENT_FILE,
  PAGE_DOCUMENT_FILE,
  isGroupDirectory,
  isLayoutFile,
  isNotFoundFile,
  isPageFile,
  nameOfLayout,
  nameOfPage,
  nameOfRecord,
  parseSegment,
  pathOfPage,
  retiredDocumentHandle,
  segmentPattern,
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
  /**
   * The primary colocated document file name for a page (`+page.gql`).
   *
   * Messages name this one; {@link documentFiles} is what the planner matches, one name per
   * configured document extension.
   */
  readonly documentFile: string;
  /** The primary colocated document file name for a layout (`+layout.gql`). */
  readonly layoutDocumentFile: string;
  /** Every document file name a page may declare, one per configured extension. */
  readonly documentFiles: readonly string[];
  /** Every document file name a layout may declare, one per configured extension. */
  readonly layoutDocumentFiles: readonly string[];
  /** Every extension the compiler treats as a document (`routing.documentExtensions`). */
  readonly documentExtensions: readonly string[];
  /**
   * `route` composes each record's own query with its ancestors' into one request;
   * `document` keeps one loader per document. Default `route`
   * (`research/route-composition-design.md`).
   */
  readonly compose: 'route' | 'document';
  /**
   * `await` (the default) makes the navigation guard hold the navigation until each generated
   * loader's read has answered; `background` makes every generated loader **background**, so the
   * guard commits the navigation and the page renders its own pending state while the read is on
   * the wire (`QueryLoaderOptions.background`). Default `await`.
   *
   * The option is ignored on the server whatever it says: a server render cannot paint a pending
   * state, so vue-router's guard awaits a background loader there.
   */
  readonly loaders: 'await' | 'background';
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
   * The client the document belongs to (`spec/spec.md` §4.10). Absent for a single-schema project;
   * a multi-client run emits `$flamme/<client>/artifacts/<name>` for this loader.
   */
  readonly client?: string;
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
   * The URL `/` redirects to, for a pathless layout record that owns no page of its own.
   *
   * A layout at the pages root has no path segment of its own, so it cannot be the record for `/`
   * unless a page serves that URL (its own `index.vue`/`+page.vue`, which makes the layout that
   * record with no redirect). Otherwise it redirects `/` to the page in its subtree that can serve
   * `/`, at that page's default-filled URL (`[[id]].vue` with `$id: Int! = 1` is `/1`). A page whose
   * URL is static elsewhere (`/dex`) never serves `/` and is never the target.
   */
  readonly indexRedirect: string | undefined;
}

/** A generation-time finding about the route tree. */
export interface RouteWarning {
  /** A stable code, in the compiler's `FLM` namespace. */
  readonly code:
    | 'FLM3001'
    | 'FLM3002'
    | 'FLM3003'
    | 'FLM3004'
    | 'FLM3007'
    | 'FLM3010'
    | 'FLM3016';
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
  /** The primary colocated document file name for a page (`+page.gql`). */
  readonly documentFile: string;
  /** The primary colocated document file name for a layout (`+layout.gql`). */
  readonly layoutDocumentFile: string;
  /** Every document file name a page may declare, one per configured extension. */
  readonly documentFiles: readonly string[];
  /** Every document file name a layout may declare, one per configured extension. */
  readonly layoutDocumentFiles: readonly string[];
  /**
   * Whether the generated loaders are awaited (`'await'`) or background (`'background'`), from
   * `routing.loaders`. The emitter writes the option into every generated loader call.
   */
  readonly loaders: 'await' | 'background';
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
}

/** The last segment of a pages-relative directory (`''` for the pages root). */
function lastSegmentOf(dir: string): string {
  return dir === '' ? '' : dir.slice(dir.lastIndexOf('/') + 1);
}

/** One pages-relative directory name in URL spelling (`[id]` and `:id` are both `:id`). */
function urlSegment(segment: string): string {
  const parsed = parseSegment(segment);
  return parsed === undefined ? segment : segmentPattern(parsed);
}

/** The parent of a pages-relative directory (`''` for a top-level directory). */
function parentDirectoryOf(dir: string): string {
  const at = dir.lastIndexOf('/');
  return at === -1 ? '' : dir.slice(0, at);
}

/**
 * `true` for a file the compiler refuses directly inside a route group (`FLM1050`).
 *
 * A parenthesised directory declares a layout and the routes below it, never a page, so the page
 * document, the page module, the page component and the retired `+page.<handle>.<ext>` spelling are
 * all errors there. The planner drops such a file instead of planning a record the compiler
 * refuses; the compiler is what reports it, once, at the file.
 */
function isGroupPageFile(file: string, documentExtensions: readonly string[]): boolean {
  if (file === '+page.vue' || file === PAGE_MODULE_FILE) {
    return true;
  }
  return (
    file.startsWith('+page.') &&
    documentExtensions.some((extension) => file.toLowerCase().endsWith(extension))
  );
}

/** Joins path parts with single slashes, so a pages-root directory never yields `//`. */
function joinPath(...parts: readonly string[]): string {
  return parts
    .flatMap((part) => part.split('/'))
    .filter((segment) => segment !== '')
    .join('/');
}

/** Reads `config.routing`, filling in every default (`FlammeConfig.routing`). */
export function resolveRoutingConfig(config: ResolvedConfig): ResolvedRoutingConfig {
  const routing: unknown = config.routing;
  const record = typeof routing === 'object' && routing !== null ? routing : {};
  const configuredPage = stringOption(record, 'documentFile', PAGE_DOCUMENT_FILE);
  const configuredLayout = stringOption(record, 'layoutDocumentFile', LAYOUT_DOCUMENT_FILE);
  const documentFiles = documentFileNames(record, 'page');
  const layoutDocumentFiles = documentFileNames(record, 'layout');
  return {
    pagesDir: stringOption(record, 'pagesDir', DEFAULT_PAGES_DIR),
    // The primary name is the configured one when the project accepts it (its extension is among
    // `documentExtensions`), and the first accepted name otherwise: a message that named a file no
    // project accepts would send the reader to a path the planner never reads.
    documentFile: documentFiles.includes(configuredPage)
      ? configuredPage
      : (documentFiles[0] ?? PAGE_DOCUMENT_FILE),
    layoutDocumentFile: layoutDocumentFiles.includes(configuredLayout)
      ? configuredLayout
      : (layoutDocumentFiles[0] ?? LAYOUT_DOCUMENT_FILE),
    documentFiles,
    layoutDocumentFiles,
    documentExtensions: documentExtensionsOf(record),
    compose: composeOption(record),
    loaders: loadersOption(record),
    params: paramsOption(record),
  };
}

/**
 * The `routing.loaders` option, defaulting to `'await'`.
 *
 * The option is validated at config load (`assertRouting` accepts `'await'` and `'background'`), and
 * anything that is not exactly `'background'` keeps the awaited behavior: a hand-built config object
 * that reaches the planner without validation should get the product default, never a silently
 * background route.
 */
function loadersOption(record: object): 'await' | 'background' {
  return Reflect.get(record, 'loaders') === 'background' ? 'background' : 'await';
}

/**
 * The `routing.compose` option, defaulting to `'route'`.
 *
 * Anything that is not `'document'` composes: the compiler validates the option at config load
 * (`assertRouting`), and a hand-built config object that reaches the planner without validation
 * should get the product default rather than silently falling back to the per-document topology.
 */
function composeOption(record: object): 'route' | 'document' {
  return Reflect.get(record, 'compose') === 'document' ? 'document' : 'route';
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
 * `true` for a layout record that renders at its parent's URL: a route group's layout.
 *
 * A group contributes no URL segment, so its layout owns no URL of its own: it is a pathless nested
 * record (`segment: ''`) under the route it sits in. It is a wrapper, and the URL it renders at
 * belongs to whatever page declares it.
 */
function isPathlessLayout(route: PlannedRoute): boolean {
  return route.kind === 'layout' && route.parent !== undefined && route.segment === '';
}

/**
 * Sibling order, which is vue-router's match order.
 *
 * A page that owns a URL comes before the pathless layout that renders at the same URL: vue-router
 * matches the first record that fits, and a wrapper matched first would render its slot around
 * nothing. The rank is a property of one record, not of a pair, so the order is a total one and the
 * sort is deterministic. Every other record keeps the name order the table has always had.
 */
function compareSiblings(a: PlannedRoute, b: PlannedRoute): number {
  const rank = (route: PlannedRoute): number => (isPathlessLayout(route) ? 1 : 0);
  if (rank(a) !== rank(b)) {
    return rank(a) - rank(b);
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * Page entries, with the preferred `+page.vue` spelling before the flat ones.
 *
 * Both spellings plan the same record, so the order decides which one wins when a directory declares
 * two of them: `+page.vue`, then `index.vue`, then `<directory>.vue`. The loser is reported.
 */
/**
 * `true` for a page path that can serve the URL `/` once its variables are resolved.
 *
 * `/` is one parameter segment and nothing else: `[[id]].vue` is `/:id?` and `[id].vue` is `/:id`, so
 * visiting `/` reaches them (with the parameter absent, or at its default). A path with a static
 * segment is a different URL (`/dex`, `/about`, `/admin/:id`) and `/` never reaches it.
 */
function servesRoot(path: string, params: readonly RouteSegment[]): boolean {
  const only = params[0];
  return params.length === 1 && only !== undefined && path === `/${segmentPattern(only)}`;
}

/** The rank of one page file spelling: `+page.vue` first, then `index.vue` and the flat names. */
function pageEntryRank(inside: string): number {
  return splitPath(inside).file === PAGE_COMPONENT_FILE ? 0 : 1;
}

function comparePageEntries(
  [a]: readonly [string, string],
  [b]: readonly [string, string],
): number {
  if (pageEntryRank(a) !== pageEntryRank(b)) {
    return pageEntryRank(a) - pageEntryRank(b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** {@link compareSiblings} over child names, resolved through the plan's record map. */
function compareChildNames(
  byName: ReadonlyMap<string, PlannedRoute>,
): (a: string, b: string) => number {
  return (a, b) => {
    const left = byName.get(a);
    const right = byName.get(b);
    if (left === undefined || right === undefined) {
      return a < b ? -1 : a > b ? 1 : 0;
    }
    return compareSiblings(left, right);
  };
}

/** The extensions the compiler accepts as documents when a project names none. */
const DEFAULT_EXTENSIONS: readonly string[] = DEFAULT_DOCUMENT_EXTENSIONS;

/** A convention document file that the configured `documentExtensions` refuses. */
interface IgnoredDocument {
  /** The extension the file carries (`.graphql`). */
  readonly extension: string;
  /** The role whose stem the file is named after. */
  readonly role: 'page' | 'layout';
  /** The document file name the project does accept for that role. */
  readonly accepted: string;
}

/**
 * The file the routing convention owns and the project no longer reads.
 *
 * `+page.graphql` is a page document for a project whose `documentExtensions` lists
 * `.graphql`, and neither a document nor an error for one that narrowed the list to
 * `.gql`: the name is the convention's, so it is silently ignored and the page it was
 * meant to declare reads nothing. Only the compiler's own default extensions are
 * considered, so a file that merely shares the stem (`+page.test.ts`, `+page.vue`) is
 * not reported.
 */
function ignoredDocument(
  file: string,
  routing: ResolvedRoutingConfig,
): IgnoredDocument | undefined {
  const roles: readonly (readonly ['page' | 'layout', string, string])[] = [
    ['page', routing.documentFile, routing.documentFiles[0] ?? routing.documentFile],
    [
      'layout',
      routing.layoutDocumentFile,
      routing.layoutDocumentFiles[0] ?? routing.layoutDocumentFile,
    ],
  ];
  for (const [role, name, accepted] of roles) {
    const at = name.lastIndexOf('.');
    const stem = at <= 0 ? name : name.slice(0, at);
    if (!file.startsWith(`${stem}.`)) {
      continue;
    }
    const extension = file.slice(stem.length);
    if (!DEFAULT_EXTENSIONS.includes(extension) || routing.documentExtensions.includes(extension)) {
      continue;
    }
    return { extension, role, accepted };
  }
  return undefined;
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
  const pageModules = new Map<string, string>();
  const layoutModules = new Map<string, string>();
  for (const absolute of Object.keys(input.files).toSorted()) {
    const relative = relativeTo(input.projectDir, absolute);
    if (!isInsidePages(relative)) {
      continue;
    }
    const inside = pagesPrefix === '' ? relative : relative.slice(pagesPrefix.length);
    const { dir, file } = splitPath(inside);
    // A `+page.*` file directly inside a route group is the pathless page record this shape
    // replaced: the compiler reports it (`FLM1050`) and it is not a document, a module or a
    // component of any record here, so it never reaches the plan.
    if (
      isGroupDirectory(lastSegmentOf(dir)) &&
      isGroupPageFile(file, routing.documentExtensions)
    ) {
      continue;
    }
    // The retired named-document spelling is reported wherever it sits and never becomes a loader.
    // A page and a layout document have different homes, so each gets its own message.
    const pageHandle = routing.documentFiles
      .map((name) => retiredDocumentHandle(file, name))
      .find((handle) => handle !== undefined);
    const layoutHandle = routing.layoutDocumentFiles
      .map((name) => retiredDocumentHandle(file, name))
      .find((handle) => handle !== undefined);
    const retired = pageHandle ?? layoutHandle;
    if (retired !== undefined) {
      warnings.push({
        code: 'FLM3007',
        file: relative,
        message:
          pageHandle === undefined
            ? `"${relative}" is a named layout document, which this version no longer supports; ` +
              'a layout declares one document. Move the query into ' +
              `"${joinPath(pagesPrefix, dir, routing.layoutDocumentFile)}" if the layout needs it, ` +
              'or declare a fragment in the component that renders the data.'
            : `"${relative}" is a named document, which this version no longer supports; a page ` +
              'declares one document, and a second selection is a fragment. Move it to ' +
              `"${joinPath(pagesPrefix, dir, routing.documentFile)}" if it is the page's own ` +
              'document, or declare a fragment beside the component that reads it and call ' +
              '`useFragment`; a component-owned query is a standalone document read with ' +
              '`useQuery(Document, variables)`.',
      });
      continue;
    }
    // A file the convention names but the project does not accept as a document is
    // reported rather than ignored: `+page.graphql` beside `+page.gql` in a project
    // whose `documentExtensions` is `.gql` reads nothing, and nothing else says so.
    const ignored = ignoredDocument(file, routing);
    if (ignored !== undefined) {
      const configured =
        routing.documentExtensions.map((extension) => `"${extension}"`).join(', ') || 'empty';
      warnings.push({
        code: 'FLM3016',
        file: relative,
        message:
          `"${relative}" is a ${ignored.role} document by convention, but the project's ` +
          `"routing.documentExtensions" is ${configured}, so "${ignored.extension}" is not ` +
          `accepted and the file is ignored. Add "${ignored.extension}" to the list, or rename ` +
          `the file to "${joinPath(pagesPrefix, dir, ignored.accepted)}".`,
      });
      continue;
    }
    if (isLayoutFile(file)) {
      layoutFiles.set(dir, absolute);
    } else if (routing.documentFiles.includes(file)) {
      documentFiles.set(dir, absolute);
    } else if (routing.layoutDocumentFiles.includes(file)) {
      layoutDocuments.set(dir, absolute);
    } else if (file === PAGE_MODULE_FILE) {
      pageModules.set(dir, absolute);
    } else if (file === LAYOUT_MODULE_FILE) {
      layoutModules.set(dir, absolute);
    } else if (isPageFile(file)) {
      pageFiles.set(inside, absolute);
    }
  }

  /**
   * The file that declares the record of one pages-relative directory, or `undefined`.
   *
   * A directory's record has a component from `+page.vue` (the preferred spelling), `index.vue`, or
   * `<directory>.vue` beside it. The first two are *in* the directory and plan its own URL; the
   * third is a sibling and is found by name, so this answers for the first two only.
   */
  const recordFileOf = (dir: string): string | undefined => {
    const prefix = dir === '' ? '' : `${dir}/`;
    if (pageFiles.has(`${prefix}${PAGE_COMPONENT_FILE}`)) {
      return `${prefix}${PAGE_COMPONENT_FILE}`;
    }
    return pageFiles.has(`${prefix}index.vue`) ? `${prefix}index.vue` : undefined;
  };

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
   * `true` when a root-level page exists beside the layout being built.
   *
   * A pathless layout renders `/` itself, so a page that plans a one-segment URL (its `index`, its
   * `[id]`) is never reachable: the layout is nested under its own parent and its children are
   * dropped. Such a page is reported instead. Both component spellings count, and so does the record
   * of a one-segment directory below the layout (`[[id]]/+page.vue` plans `/:id?` exactly as
   * `[[id]].vue` does).
   */
  const siblingExists = (layoutAbsolute: string): boolean => {
    const directory = layoutAbsolute.slice(0, layoutAbsolute.lastIndexOf('/'));
    return Object.keys(input.files).some((path) => {
      if (path === layoutAbsolute || !path.startsWith(`${directory}/`)) {
        return false;
      }
      const { dir, file } = splitPath(path.slice(directory.length + 1));
      if (!isPageFile(file)) {
        return false;
      }
      // a file in the layout's own directory, or the record of a one-segment directory below it
      return (
        dir === '' ||
        (segmentsOf(dir).length === 1 && (file === 'index.vue' || file === PAGE_COMPONENT_FILE))
      );
    });
  };

  /** The loader one query candidate produces, with its variable warnings; `undefined` for a non-query. */
  const loaderOf = (
    candidate: Candidate,
    relativePath: string,
    pathPattern: string,
    params: readonly string[],
    report: boolean,
  ): PlannedLoader | undefined => {
    if (
      candidate.document.kind !== 'query' ||
      queryOperationName(candidate.document) === undefined
    ) {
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
      ...(document.client === undefined ? {} : { client: document.client }),
    };
  };

  /**
   * The loaders one file's **primary** query documents produce, with the surface choice applied.
   *
   * The first query wins, and more than one query on the surface is FLM3004. A second document is
   * declared by nesting a route group, so it is a loader of *its own record* and never competes for
   * this one.
   */
  const loadersOf = (
    relativePath: string,
    candidates: readonly Candidate[],
    pathPattern: string,
    params: readonly string[],
    report = true,
  ): readonly PlannedLoader[] => {
    const queries = candidates.filter(
      (candidate) =>
        candidate.document.kind === 'query' && queryOperationName(candidate.document) !== undefined,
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
      : [
          ...inline,
          { document, surface: 'page-module', module: relativeTo(input.projectDir, module) },
        ];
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

  /** The directory of the nearest layout of `dir`, `dir` itself included, or `undefined`. */
  const layoutDirectoryOf = (dir: string): string | undefined => {
    let current = dir;
    for (;;) {
      if (layoutFiles.has(current)) {
        return current;
      }
      if (current === '') {
        return undefined;
      }
      current = splitPath(current).dir;
    }
  };

  /**
   * The name of the nearest ancestor layout **record** of `dir`, or `undefined`.
   *
   * A layout that plans no record of its own (a root layout with no page it owns, a group layout
   * with no ancestor layout record) is skipped, so the records below it nest under the next record
   * up the tree rather than under a name no record declares.
   */
  const nearestLayoutRecord = (dir: string): string | undefined => {
    let current = dir;
    for (;;) {
      const name = layoutFiles.has(current) ? nameOfLayout(segmentsOf(current)) : undefined;
      if (name !== undefined && byName.has(name)) {
        return name;
      }
      if (current === '') {
        return undefined;
      }
      current = splitPath(current).dir;
    }
  };

  /**
   * The directory of the layout one page renders: the nearest ancestor, or `dir`'s own layout for
   * the record of `dir`.
   *
   * `index.vue` and `+page.vue` are the record *of* their directory, so `teams/+layout.vue` wraps the
   * pages below `teams/` and not `teams/index.vue` or `teams/+page.vue` itself. A **route group** is
   * the exception: it adds no URL segment, so `(name)/index.vue` is a page inside the group like any
   * other and the group's layout wraps it.
   */
  const layoutDirectoryFor = (dir: string, file: string): string | undefined => {
    const ownRecord =
      (file === 'index.vue' || file === PAGE_COMPONENT_FILE) &&
      !isGroupDirectory(lastSegmentOf(dir));
    return layoutDirectoryOf(ownRecord ? splitPath(dir).dir : dir);
  };

  /**
   * The record a catch-all in `dir` nests under, the path it keeps and the segment that places it.
   *
   * A catch-all matches every path below its directory, so it hangs off the deepest record whose URL
   * is a prefix of the directory's: the record that renders the directory's own URL
   * (`admin/+layout.vue` at `/admin`), and the record above it otherwise (`admin/nested/404.vue`
   * with no record for `admin/nested` spells the directory out under the record that owns `/admin`).
   * The child path is never empty - a pathless catch-all matches only its parent's own URL, which is
   * the one URL a not-found page must not answer - and it never repeats the host's segments.
   *
   * `undefined` means no record covers the directory's URL at all: nothing there declares a page, an
   * index page or a layout. The catch-all then has nowhere to live, because the only alternatives are
   * a record at the directory's absolute path (which matches every path in the app) or a silent drop,
   * so the caller reports `FLM3010` instead of planning one.
   */
  const catchAllAnchor = (
    dir: string,
  ):
    | { readonly parent: string | undefined; readonly path: string; readonly segment: string }
    | undefined => {
    // The directory chain in URL spelling (`[id]` -> `:id`), which is the absolute path a record
    // anchored at the directory renders, and what its own catch-all has to cover.
    const url = pathOfPage(segmentsOf(dir).map(urlSegment), 'index.vue').path;
    // Every record whose URL could host this catch-all, deepest first: the directory's layout, its
    // `index.vue` (a pathless child of the record above it, so it renders the URL without owning a
    // path of its own), the page whose file or document owns the directory (`[id].vue` and
    // `[id]/+page.gql` both plan `[id]`), then the same three for each directory above. A record
    // whose path *is* the URL hosts the plain `:pathMatch(.*)*`; one that renders a prefix of it
    // hosts the directories in between in front of the same tail.
    const hosts: { readonly record: string; readonly path: string }[] = [];
    let current = dir;
    for (;;) {
      const candidates = [
        ...(layoutFiles.has(current) ? [nameOfLayout(segmentsOf(current))] : []),
        ...(recordFileOf(current) === undefined ? [] : [nameOfRecord(segmentsOf(current))]),
        // The page that owns the directory: `[id].vue` beside it, or the document directory that
        // plans the same record (`[id]/+page.gql` is `[id]` with no file of that name). The
        // spelling is the same either way, and a candidate no record declares is dropped below.
        // `recordOfDirectory` also answers with it, which is why the catch-all walk asks here.
        nameOfPage(segmentsOf(dir).slice(0, depthOf(current)), `index.vue`),
        nameOfPage(segmentsOf(parentDirectoryOf(current)), `${lastSegmentOf(current)}.vue`),
      ];
      for (const candidate of candidates) {
        const path = byName.get(candidate)?.path;
        if (path !== undefined && path !== '') {
          hosts.push({ record: candidate, path });
        }
      }
      if (current === '') {
        break;
      }
      current = parentDirectoryOf(current);
    }
    const isPrefixOf = (host: { readonly path: string }): boolean =>
      host.path !== '/' && url.startsWith(`${host.path}/`);
    // A proper prefix keeps the catch-all inside its own subtree; a host that renders the URL itself
    // is the next best thing (its own path is the host of the child). A record at `/` hosts nothing
    // below the pages root: it is a different URL, and nesting there would catch the whole app.
    const owner = hosts.find(isPrefixOf) ?? hosts.find((host) => host.path === url);
    if (owner === undefined) {
      return undefined;
    }
    // `between` is what the host does not already cover: nothing when the host renders the URL
    // itself, and the directories below it otherwise.
    const between =
      owner.path === url
        ? ''
        : owner.path === '/'
          ? url.slice(1)
          : url.slice(owner.path.length + 1);
    return {
      parent: owner.record,
      // the URL of the directory the catch-all catches, in param spelling (`[id]/404.vue` is
      // `/:id`, the URL its directory renders, not the literal `/[id]` the file name would give)
      path: url,
      segment: [
        ...(between === '' ? [] : between.split('/')).map(urlSegment),
        `:${CATCH_ALL_PARAM}(.*)*`,
      ].join('/'),
    };
  };

  /**
   * The `FLM3010` message for a catch-all whose directory no record covers.
   *
   * The file is not planned at all: a catch-all has to nest under the record that renders its
   * subtree, and without one the only alternatives are a record at the directory's absolute path
   * (which matches every path in the app) or a silent drop. The message names both files that would
   * give the directory a record, so the fix is one file away.
   */
  const catchAllOrphanMessage = (dir: string): string => {
    const dirPath = joinPath(pagesPrefix, dir);
    return (
      `"${joinPath(dirPath, '404.vue')}" (or "${joinPath(dirPath, '[...notFound].vue')}") sits in a ` +
      `directory no route record covers; add "${joinPath(dirPath, 'index.vue')}" (or ` +
      `"${joinPath(dirPath, '+page.vue')}") or ` +
      `"${joinPath(dirPath, LAYOUT_FILE)}" so the catch-all has a record to nest under, or move it ` +
      'into the directory of the route it belongs to. The catch-all plans no record, because a ' +
      'top-level one would match the whole app rather than this subtree.'
    );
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
   * Its own record (`index.vue`/`+page.vue` in the pages root) makes the layout the record for `/`
   * itself, with no redirect, and that case never reaches this function. Otherwise the target is the
   * page in the layout's subtree that can **serve** `/`: a page whose path is one parameter segment
   * and whose variables all have defaults, which is what makes `/` resolvable at the page's
   * default-filled URL (`[[id]].vue` with `$id: Int! = 1` is `/1`). A page that cannot serve `/` is
   * never a candidate, whatever its spelling or its depth: a static sibling (`/about`, `/dex`) is a
   * different URL, and redirecting to it would pick an arbitrary one of them. A dynamic page whose
   * variables have no defaults is no target either: `/` cannot resolve it.
   *
   * Candidates are tried in tree order (a file in the pages root before a directory's own record,
   * each in path order), and the first one that resolves decides the target. With no such page, a
   * top-level sibling layout's own URL (`/teams`, which owns `teams/index.vue`) is the last resort.
   */
  const staticAnchor = (): string | undefined => {
    if (recordFileOf('') !== undefined) {
      return undefined;
    }
    const anchors = [...pageFiles.entries()]
      .flatMap(([inside, absolute]) => {
        const { dir, file } = splitPath(inside);
        if (isNotFoundFile(file)) {
          return [];
        }
        const { path, params } = pathOfPage(segmentsOf(dir), file);
        return servesRoot(path, params) ? [{ inside, absolute, params, nested: dir !== '' }] : [];
      })
      .toSorted((a, b) => {
        if (a.nested !== b.nested) {
          return a.nested ? 1 : -1;
        }
        return a.inside < b.inside ? -1 : a.inside > b.inside ? 1 : 0;
      });
    for (const anchor of anchors) {
      const defaults = defaultPath(anchor.absolute, anchor.inside, anchor.params);
      if (defaults !== undefined) {
        return defaults;
      }
    }
    for (const dir of [...layoutFiles.keys()].toSorted(byDepthThenName)) {
      if (dir === '' || splitPath(dir).dir !== '') {
        continue;
      }
      // A route group adds no URL segment, so a top-level group's layout renders at `/` itself: it
      // is not a *different* URL a pathless layout could redirect to.
      const target = pathOfPage(dir.split('/'), 'index.vue').path;
      if (target !== '/') {
        return target;
      }
    }
    return undefined;
  };

  /**
   * The path of a dynamic root page at its own defaults (`/:id?` with `$id = 1` is `/1`), or
   * `undefined` when its query declares no default for a param (the page has no static spelling).
   *
   * The page is read with the segments of its own directory, so a record declared by
   * `[[id]]/+page.vue` resolves its variables against `/:id?` exactly as `[[id]].vue` does.
   */
  const defaultPath = (
    absolute: string,
    inside: string,
    params: readonly RouteSegment[],
  ): string | undefined => {
    const { dir, file } = splitPath(inside);
    const loaders = loadersOf(
      relativeTo(input.projectDir, absolute),
      candidatesOf(absolute, 'page'),
      pathOfPage(segmentsOf(dir), file).path,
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

  // A root layout that owns no page of its own is a record only through its `/` redirect to a page
  // that can serve `/`. Without one it renders nothing: every root page keeps its own record
  // and renders the layout itself (`meta.layout`), so `+layout.vue` beside `[id].vue` still wraps
  // the page. It is a warning, not a silent drop, because the layout's own query would then never
  // run. A route group's layout is reported by the layout pass instead: its record is anchored below
  // an ancestor layout record, so the fix is a root layout, not an `index.vue` of its own.
  for (const dir of [...layoutFiles.keys()].toSorted(byDepthThenName)) {
    const absolute = layoutFiles.get(dir);
    if (
      absolute === undefined ||
      isGroupDirectory(lastSegmentOf(dir)) ||
      pathOfPage(segmentsOf(dir), 'index.vue').path !== '/'
    ) {
      continue;
    }
    if (
      recordFileOf('') !== undefined ||
      staticAnchor() !== undefined ||
      !siblingExists(absolute)
    ) {
      continue;
    }
    warnings.push({
      code: 'FLM3001',
      file: relativeTo(input.projectDir, absolute),
      message:
        `"${relativeTo(input.projectDir, absolute)}" has no index page, so it is not a route ` +
        'record of its own; every root-level page renders it through `meta.layout`. Add an ' +
        '`index.vue` (or a `+page.vue`) to make it the record for `/`, or move the layout to the ' +
        'directory it wraps.',
    });
  }

  // Pass 1: a record per layout, shallowest first.
  for (const dir of [...dirs].toSorted(byDepthThenName)) {
    const absolute = layoutFiles.get(dir);
    if (absolute === undefined) {
      continue;
    }
    const segments = segmentsOf(dir);
    // A parenthesised directory adds no URL segment, so its layout renders at the URL of the route
    // the group sits in and nests, pathless, under the nearest ancestor layout **record**. A group
    // whose ancestor chain declares no layout record becomes a root record at its elided URL, and
    // the root-layout rules below decide whether it is a record at all.
    const parent = dir === '' ? undefined : nearestLayoutRecord(splitPath(dir).dir);
    const { path, params } = pathOfPage(segments, 'index.vue');
    const indexPage = recordFileOf(dir);
    // A pathless layout is the record for `/` when it owns a page there (`index.vue`/`+page.vue` in
    // its own directory): that child takes the empty segment, which vue-router matches together with
    // the parent. Without one it renders `/` through a redirect to the page in its subtree that can
    // serve `/` at its default-filled URL, and when there is none the layout has no record at all:
    // its pages render it themselves (`meta.layout`). A group layout nested under an ancestor record
    // owns no URL of its own, so it always gets its record; the redirect still applies there,
    // because `/` is the URL it renders at and a page that owns it must not be redirected away.
    const indexPath = path !== '/' || indexPage !== undefined ? undefined : staticAnchor();
    if (path === '/' && parent === undefined && indexPage === undefined && indexPath === undefined) {
      // A group layout with no record and no page of its own still wraps its routes through
      // `meta.layout`, but a document it declares has no loader: the declaration is what a page's
      // data needs, so the loss is reported rather than silent. A layout with no document loses
      // nothing and stays quiet, and a plain root layout is already reported by the loop above.
      const declaresDocument =
        isGroupDirectory(lastSegmentOf(dir)) &&
        (layoutDocuments.has(dir) ||
          (layoutModules.has(dir) &&
            candidatesOf(absolute, 'layout').some(
              (candidate) =>
                candidate.document.kind === 'query' &&
                queryOperationName(candidate.document) !== undefined,
            )));
      if (declaresDocument) {
        warnings.push({
          code: 'FLM3001',
          file: relativeTo(input.projectDir, absolute),
          message:
            `"${relativeTo(input.projectDir, absolute)}" is a route group's layout, and it plans ` +
            'no record of its own, so its document has no loader; it still wraps the routes inside ' +
            'the group through `meta.layout`. Add a `+layout.vue` (with an `index.vue`) above it so ' +
            'it has a record to nest under, or move the group into the directory of the route it ' +
            'belongs to.',
        });
      }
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
          loaders: loadersOf(
            relativeTo(input.projectDir, absolute),
            candidatesOf(absolute, 'layout'),
            path,
            params.map((param) => param.name),
          ),
          children: [],
          indexRedirect: indexPath,
        },
        parent,
      ),
    );
  }

  // Pass 2: a record per page. The catch-all files are planned last, after every page and index page
  // has a record: a catch-all nests under the record that renders its directory's URL, and that
  // record is what the rest of this pass adds.
  // `+page.vue` is the preferred spelling for a directory's record, so it is planned before the flat
  // spellings that would claim the same route name: the collision below then reports the loser.
  const pageEntries = [...pageFiles.entries()].toSorted(comparePageEntries);
  for (const catchAllPass of [false, true]) {
    for (const [inside, absolute] of pageEntries) {
      const { dir, file } = splitPath(inside);
      if (isNotFoundFile(file) !== catchAllPass) {
        continue;
      }
      const segments = segmentsOf(dir);
      const { path, params } = pathOfPage(segments, file);
      const name = nameOfPage(segments, file);
      if (byName.has(name)) {
        const winner = byName.get(name);
        const winnerPath =
          winner === undefined ? 'another file' : relativeTo(input.projectDir, winner.component);
        warnings.push({
          code: 'FLM3001',
          file: relativeTo(input.projectDir, absolute),
          message:
            `"${relativeTo(input.projectDir, absolute)}" plans the same route name "${name}" as ` +
            `"${winnerPath}"; "${winnerPath}" wins. Delete one of them, or give this one a route ` +
            'of its own.',
        });
        continue;
      }
      const catchAll = isNotFoundFile(file);
      // A catch-all is the 404 of its own subtree: vue-router matches a `:pathMatch(.*)*` child, so
      // the record nests under the record that renders its directory's URL, or under the nearest
      // record above it with the directories in between spelled out. Nothing is flattened to the top
      // level, which would make every `404.vue` in the tree match the whole app. The pages root is
      // the one directory with no record above it, so the root catch-all stays top-level when no
      // root layout hosts it.
      const anchored = catchAll ? catchAllAnchor(dir) : undefined;
      if (catchAll && anchored === undefined && dir !== '') {
        warnings.push({
          code: 'FLM3010',
          file: relativeTo(input.projectDir, absolute),
          message: catchAllOrphanMessage(dir),
        });
        continue;
      }
      // The pages root has no record above it, so a root catch-all that no layout hosts is the
      // top-level record it always was: `/:pathMatch(.*)*`, whose absolute path is the route itself.
      const anchoredSegment = catchAll
        ? (anchored?.segment ?? `:${CATCH_ALL_PARAM}(.*)*`)
        : undefined;
      // The layout that wraps this page, whether or not it plans a record of its own. A layout with
      // a record is the page's parent; a layout without one (a root layout that owns no page, a
      // group layout whose ancestor chain declares no layout record) is composed around the page
      // through `meta.layout`, and the page nests under the nearest layout record above it so the
      // rest of the chain stays intact.
      const layoutDir = catchAll ? undefined : layoutDirectoryFor(dir, file);
      const layoutName = layoutDir === undefined ? undefined : nameOfLayout(segmentsOf(layoutDir));
      const layoutRecord =
        layoutName !== undefined && byName.has(layoutName) ? layoutName : undefined;
      // A catch-all nests under its anchor, never under a layout of its own, and a page whose layout
      // has a record nests under that record: only a record-less layout is composed around the page.
      const ownLayout =
        catchAll || layoutRecord !== undefined || layoutDir === undefined
          ? undefined
          : layoutFiles.get(layoutDir);
      const parent = catchAll ? anchored?.parent : (layoutRecord ?? nearestLayoutRecord(dir));

      const directoryParams = segments.flatMap((segment) => {
        const parsed = parseSegment(segment);
        return parsed === undefined ? [] : [parsed.name];
      });
      // A page that renders its own layout sits at the top level: `meta.layout` composes the layout
      // around the page's component, so there is no record for it to nest under.
      const attached = ownLayout === undefined ? parent : undefined;
      push(
        withParent(
          {
            name,
            // a catch-all's URL is its directory's, which the anchor spelled in param form
            path: catchAll ? (anchored?.path ?? path) : path,
            segment:
              ownLayout !== undefined
                ? path
                : catchAll
                  ? (anchoredSegment ?? path)
                  : segmentOf(path, parent),
            kind: 'page',
            component: absolute,
            params,
            loaders: loadersOf(
              relativeTo(input.projectDir, absolute),
              candidatesOf(absolute, 'page'),
              path,
              // The catch-all param is added even though no variable is named after it: it is what
              // the record's `params` list reports, and a directory param stays available on the
              // catch-all record so `[id]/404.vue` can read `$id` from the URL it caught.
              [...new Set([...directoryParams, ...params.map((param) => param.name)])],
            ),
            children: [],
            indexRedirect: undefined,
            ...(ownLayout === undefined ? {} : { layout: ownLayout }),
          },
          attached,
        ),
      );
    }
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
    (route as { children: readonly string[] }).children = [...new Set(childNames)].toSorted(
      compareChildNames(byName),
    );
  }

  // A nested record is a child of the record it nests under: a route group's layout (pathless, under
  // the record that renders its URL) and a catch-all (under the record that owns its directory's URL,
  // `admin`, or the nearest record above it, `admin.nested`).
  for (const route of routes) {
    if (route.parent === undefined) {
      continue;
    }
    const host = byName.get(route.parent);
    if (host === undefined) {
      continue;
    }
    (host as { children: readonly string[] }).children = [...host.children, route.name];
  }
  for (const route of routes) {
    (route as { children: readonly string[] }).children = [...new Set(route.children)].toSorted(
      compareChildNames(byName),
    );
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

  const sorted = routes.toSorted(compareSiblings);
  return {
    routes: sorted,
    roots: sorted.filter((route) => route.parent === undefined).map((route) => route.name),
    pagesDir: routing.pagesDir,
    projectDir: input.projectDir,
    runtimeDir: input.runtimeDir,
    documentFile: routing.documentFile,
    layoutDocumentFile: routing.layoutDocumentFile,
    documentFiles: routing.documentFiles,
    layoutDocumentFiles: routing.layoutDocumentFiles,
    loaders: routing.loaders,
    warnings: warnings.toSorted((a, b) => {
      if (a.file !== b.file) {
        return a.file < b.file ? -1 : 1;
      }
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    }),
  };
}
