/**
 * Filesystem routing conventions (`research/routing-report.md`, REQ-1).
 *
 * A directory of Vue files is the route table. This module owns the two halves of that contract that
 * are pure string work: which files are pages/layouts/documents, and what route path and params one
 * page file produces.
 *
 * ## File patterns
 *
 * | file                              | route path        | params        |
 * | --------------------------------- | ----------------- | ------------- |
 * | `index.vue`                       | the directory     | none          |
 * | `+page.vue`                       | the directory     | none          |
 * | `[id].vue` / `:id.vue`            | `/<dir>/:id`      | required `id` |
 * | `[[id]].vue` / `:id?.vue`         | `/<dir>/:id?`     | optional `id` |
 * | `404.vue` / `[...notFound].vue`   | `/:pathMatch(.*)*`| `pathMatch`   |
 * | `about.vue`                       | `/<dir>/about`    | none          |
 * | `+layout.vue`                     | wraps the directory's pages through a nested `router-view` |
 * | `+page.gql`                       | the colocated query document of the record of that directory |
 * | `+layout.gql`                     | the colocated query document of the layout beside it |
 * | `(name)/+layout.vue`              | a **route group**: its layout wraps the routes below `(name)` |
 *
 * `[param]` is the canonical spelling (the Remix/SvelteKit one); `:param` is accepted as an alias
 * because it is the vue-router spelling. A directory whose name is dynamic nests like any other:
 * `pokemon/[id].vue` is `/pokemon/:id`.
 *
 * ## The record of one directory
 *
 * A directory's record has a component from one of three spellings, in this order:
 *
 * 1. `+page.vue` in the directory, colocated with its `+page.gql`;
 * 2. `index.vue` in the directory;
 * 3. `<directory>.vue` beside it (`teams.vue` for `teams/`, `[id].vue` for `[id]/`).
 *
 * All three plan the same record (name and URL - the directory's), so a directory that declares two
 * of them is reported (`FLM3001`) and the earlier spelling wins. `+page.gql` and `+page.vue` are
 * independent: a record may declare either without the other.
 *
 * A directory whose name is wrapped in parentheses is a **route group**: it contributes no URL
 * segment, so the routes declared below it keep their URLs and the group's `+layout.vue` (and its
 * `+layout.gql`) wraps every one of them. A group declares no page: a `+page.*` file directly inside
 * one is a compiler error (`FLM1050`). See {@link groupNameOf} and {@link isGroupDirectory}.
 */

/** One dynamic path segment parsed from a file or directory name. */
export interface RouteSegment {
  /** The parameter name, without brackets or colons. */
  readonly name: string;
  /** `true` for `[[id]]` / `:id?`: the segment may be absent from the URL. */
  readonly optional: boolean;
  /** `true` for the `[...rest]` catch-all spelling. */
  readonly catchAll: boolean;
}

/** Every file extension a page or a layout may carry. */
export const PAGE_EXTENSIONS = ['.vue'] as const;

/** The layout file name; it wraps its directory's pages. */
export const LAYOUT_FILE = '+layout.vue';

/**
 * The page component file name: the record's component, colocated with its `+page.gql`.
 *
 * It is the preferred spelling for a directory's record; `index.vue` and `<directory>.vue` plan the
 * same record and are reported when a directory declares one beside it (`FLM3001`).
 */
export const PAGE_COMPONENT_FILE = '+page.vue';

/** The catch-all file names, in the order they are tried. */
export const NOT_FOUND_FILES = ['404.vue', '[...notFound].vue'] as const;

/** The default colocated document file name for a page. */
export const PAGE_DOCUMENT_FILE = '+page.gql';

/** The default colocated document file name for a layout. */
export const LAYOUT_DOCUMENT_FILE = '+layout.gql';

/** A route-group directory: `(name)`, with the name captured. */
const GROUP_DIRECTORY = /^\(([^()/]+)\)$/u;

/**
 * The name of a route-group directory (`(types)` is `types`), or `undefined` for any other name.
 *
 * A route group contributes **no URL segment**: the routes declared below it keep their URLs, and
 * its `+layout.vue`/`+layout.gql` wrap every one of them. It declares no page, so a `+page.*` file
 * directly inside one is a compiler error (`FLM1050`).
 */
export function groupNameOf(directory: string): string | undefined {
  return GROUP_DIRECTORY.exec(directory)?.[1];
}

/** `true` for a `(name)` route-group directory. */
export function isGroupDirectory(directory: string): boolean {
  return groupNameOf(directory) !== undefined;
}

/**
 * The directory chain with its parenthesised route-group segments removed.
 *
 * A group adds no URL segment, so `(marketing)/about.vue` is `/about` and
 * `x/(a)/(b)/index.vue` is `/x`. Route *names* keep the directory (`nameOfPage`), because the name
 * is the file path, not the URL.
 */
export function urlSegments(segments: readonly string[]): readonly string[] {
  return segments.filter((segment) => groupNameOf(segment) === undefined);
}

/**
 * The handle of a **retired** named-document file (`+page.<handle>.gql`), or `undefined`.
 *
 * `+page.<handle>.gql` and `+layout.<handle>.gql` were removed: a page declares one document, and a
 * second selection is a fragment a component renders (`useFragment`) or a standalone document a
 * component owns (`useQuery`). The pattern is still recognised so the planner can report `FLM3007`;
 * it never produces a loader.
 */
export function retiredDocumentHandle(file: string, documentFile: string): string | undefined {
  if (file === documentFile) {
    return undefined;
  }
  const at = documentFile.lastIndexOf('.');
  const stem = at <= 0 ? documentFile : documentFile.slice(0, at);
  const extension = at <= 0 ? '' : documentFile.slice(at);
  const prefix = `${stem}.`;
  if (!file.startsWith(prefix) || !file.endsWith(extension)) {
    return undefined;
  }
  const end = extension.length === 0 ? file.length : file.length - extension.length;
  const handle = file.slice(prefix.length, end);
  return /^[A-Za-z0-9_]+$/u.test(handle) ? handle : undefined;
}

/** The default pages directory, relative to the project root. */
export const DEFAULT_PAGES_DIR = 'src/pages';

/** The route name the catch-all record gets. */
export const NOT_FOUND_ROUTE_NAME = 'not-found';

/** The parameter a catch-all record declares. */
export const CATCH_ALL_PARAM = 'pathMatch';

/** The route name of the record of one directory: the directory's own name (`index` at the root). */
export function nameOfRecord(segments: readonly string[]): string {
  return segments.length === 0 ? 'index' : segments.join('.');
}

/** Splits a posix path into its directory and file name. */
function splitPath(path: string): { readonly dir: string; readonly file: string } {
  const at = path.lastIndexOf('/');
  return at === -1 ? { dir: '', file: path } : { dir: path.slice(0, at), file: path.slice(at + 1) };
}

/** `true` for the catch-all file names (`404.vue`, `[...notFound].vue`). */
export function isNotFoundFile(file: string): boolean {
  return (NOT_FOUND_FILES as readonly string[]).includes(file);
}

/** `true` for a `+layout.vue` at any depth. */
export function isLayoutFile(file: string): boolean {
  return file === LAYOUT_FILE;
}

/**
 * Parses one file or directory name into its route segment, or returns `undefined` for a static
 * name. Both spellings are recognised: `[id]`/`[[id]]`/`[...rest]` and `:id`/`:id?`/`:rest(.*)`.
 */
export function parseSegment(name: string): RouteSegment | undefined {
  const bracket = /^\[(\[)?(\.\.\.)?([^\][]+?)\]\]?$/.exec(name);
  if (bracket !== null) {
    const optional = bracket[1] === '[' && name.endsWith(']]');
    const catchAll = bracket[2] === '...';
    const param = bracket[3];
    if (param === undefined || param.length === 0) {
      return undefined;
    }
    return { name: param, optional: optional && !catchAll, catchAll };
  }
  const colon = /^:(.+?)(\(\*\)|\*)?(\?)?$/.exec(name);
  if (colon !== null) {
    const param = colon[1];
    if (param === undefined || param.length === 0) {
      return undefined;
    }
    return { name: param, optional: colon[3] === '?', catchAll: colon[2] !== undefined };
  }
  return undefined;
}

/** The `:name`, `:name?` or `:name(.*)*` spelling of one segment. */
export function segmentPattern(segment: RouteSegment): string {
  if (segment.catchAll) {
    return `:${segment.name}(.*)*`;
  }
  return segment.optional ? `:${segment.name}?` : `:${segment.name}`;
}

/** The route path one directory's segments produce, with a leading slash and no trailing one. */
export function pathOfSegments(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }
  return `/${segments.join('/')}`;
}

/**
 * The route path and params of one page file, given its directory segments inside the pages tree.
 * `index.vue` and `+page.vue` have no segment of their own (they *are* their directory's record),
 * the catch-all names have none either, and a route group (`(name)`) adds no segment, so the URL of
 * `(marketing)/about.vue` is `/about`.
 */
export function pathOfPage(
  segments: readonly string[],
  file: string,
): { readonly path: string; readonly params: readonly RouteSegment[] } {
  const url = urlSegments(segments);
  if (isNotFoundFile(file)) {
    return {
      path: pathOfSegments(url),
      params: [...dynamicSegments(url), { name: CATCH_ALL_PARAM, optional: false, catchAll: true }],
    };
  }
  const base = file.replace(/\.vue$/, '');
  const parts = pathSegments(url);
  if (base === 'index' || file === PAGE_COMPONENT_FILE) {
    return { path: pathOfSegments(parts), params: dynamicSegments(url) };
  }
  const self = parseSegment(base);
  const all = self === undefined ? [...parts, base] : [...parts, segmentPattern(self)];
  const params = [...dynamicSegments(url), ...(self === undefined ? [] : [self])];
  return { path: pathOfSegments(all), params };
}

/** The directory chain with its dynamic segments in the `:name` spelling. */
function pathSegments(segments: readonly string[]): readonly string[] {
  return segments.map((segment) => {
    const parsed = parseSegment(segment);
    return parsed === undefined ? segment : segmentPattern(parsed);
  });
}

/** The dynamic segments of a directory chain, in order. */
function dynamicSegments(segments: readonly string[]): readonly RouteSegment[] {
  const found: RouteSegment[] = [];
  for (const segment of segments) {
    const parsed = parseSegment(segment);
    if (parsed !== undefined) {
      found.push(parsed);
    }
  }
  return found;
}

/**
 * The route name of one page: its path segments joined with `.`, with `index` for the pages root's
 * own `index.vue`, the directory for a nested `index.vue`, and the canonical bracketed spelling for
 * a dynamic segment. Names are the primary key of the generated route table, so they are derived
 * from the file path and never from the route path.
 */
export function nameOfPage(segments: readonly string[], file: string): string {
  const base = file.replace(/\.vue$/, '');
  if (isNotFoundFile(file)) {
    return [...segments, NOT_FOUND_ROUTE_NAME].join('.');
  }
  // `index.vue` and `+page.vue` are the record of their directory, so the name is the directory's.
  if (base === 'index' || file === PAGE_COMPONENT_FILE) {
    return nameOfRecord(segments);
  }
  return [...segments, canonicalName(base)].join('.');
}

/** The canonical (bracketed) spelling of one file or directory name. */
export function canonicalName(name: string): string {
  const parsed = parseSegment(name);
  if (parsed === undefined) {
    return name;
  }
  if (parsed.catchAll) {
    return `[...${parsed.name}]`;
  }
  return parsed.optional ? `[[${parsed.name}]]` : `[${parsed.name}]`;
}

/** The route name of the layout that wraps one directory chain (`''` for the pages root). */
export function nameOfLayout(segments: readonly string[]): string {
  return [...segments, '+layout'].join('.');
}

/**
 * `true` when the file is a page component: `+page.vue`, or a `.vue` file that is neither a layout
 * nor a document.
 */
export function isPageFile(file: string): boolean {
  if (file === PAGE_COMPONENT_FILE) {
    return true;
  }
  if (file.startsWith('+')) {
    return false;
  }
  return PAGE_EXTENSIONS.some((extension) => file.endsWith(extension));
}

/** Splits a pages-relative posix path; exported for the planner and the tests. */
export { splitPath };
