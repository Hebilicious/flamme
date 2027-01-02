/**
 * Compiler-detected and source-scanned project runtime capability flags (`FLM-316`, `FLM-319`).
 *
 * Parses the `runtimeCapabilities` manifest emitted into `.flamme/runtime/index.ts`, merges
 * per-client manifests in multi-client projects, and scans project source files and `package.json`
 * for runtime-only capabilities so `@flamme-graphql/vite` and `flamme inspect --capabilities`
 * share one authoritative detection and attribution model.
 */
import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { parseSync, visitorKeys, type ParseResult } from 'oxc-parser';

import type { ResolvedConfig } from './config.js';
import { expandBraces, globToRegExp, walkFiles } from './glob.js';
import { toPosix } from './offsets.js';
import { analyzeVueSfc } from './sfc.js';

/** The 16 runtime capabilities detected statically from GraphQL documents and `flamme.config.ts`. */
export interface ProjectRuntimeCapabilities {
  readonly abstract: boolean;
  readonly defer: boolean;
  readonly directives: boolean;
  readonly embeddedMerge: boolean;
  readonly fragmentAliases: boolean;
  readonly fragments: boolean;
  readonly lists: boolean;
  readonly loading: boolean;
  readonly multiClient: boolean;
  readonly optimistic: boolean;
  readonly paginate: boolean;
  readonly refetch: boolean;
  readonly required: boolean;
  readonly scalars: boolean;
  readonly subscriptions: boolean;
  readonly uploads: boolean;
}

/** Complete set of 22 runtime capability flags foldable via `FLAMME_CAP_*` in browser builds. */
export interface BuildRuntimeCapabilities extends ProjectRuntimeCapabilities {
  /** SSR snapshot / hydration / streaming serialization (`serialize`, `hydrate`, `applyStreamDelta`). */
  readonly snapshot: boolean;
  /** Window focus / reconnect refetch capability (`refetchOnFocus`, `refetchOnWindowFocus`, `refetchOnReconnect`). */
  readonly windowRefetch: boolean;
  /** Query polling capability (`pollInterval` on `useQuery`). */
  readonly polling: boolean;
  /** Automatic Persisted Queries transport retry & GET query support (`persistedQueries`). */
  readonly apq: boolean;
  /** Local-first store hooks in `@flamme-graphql/vue` (`createFlamme({ local })`, `useMutation` local queue). */
  readonly local: boolean;
  /** Optimistic mutation overlay layers (`mutate({ optimistic })`, `cache.createLayer`, `@optimisticKey`, local-first). */
  readonly optimisticLayers: boolean;
}

/** First-cause attribution explaining why one runtime capability is enabled in a project. */
export interface CapabilityAttribution {
  /** Where the capability was detected (`compiler`, `config`, `source`, or `dependency`). */
  readonly source: 'compiler' | 'config' | 'source' | 'dependency';
  /** Project-relative file path that triggered the capability. */
  readonly file: string;
  /** GraphQL operation or fragment name when triggered by a compiled document. */
  readonly document?: string;
  /** Short human-readable trigger description (directive, option, or symbol). */
  readonly reason: string;
}

/** Baseline manifest with every optional compiler-detected capability disabled. */
export const EMPTY_PROJECT_RUNTIME_CAPABILITIES: ProjectRuntimeCapabilities = Object.freeze({
  abstract: false,
  defer: false,
  directives: false,
  embeddedMerge: false,
  fragmentAliases: false,
  fragments: false,
  lists: false,
  loading: false,
  multiClient: false,
  optimistic: false,
  paginate: false,
  refetch: false,
  required: false,
  scalars: false,
  subscriptions: false,
  uploads: false,
});

/** Ordered keys of {@link ProjectRuntimeCapabilities}, matching Rust emitter output. */
export const PROJECT_RUNTIME_CAPABILITY_KEYS: readonly (keyof ProjectRuntimeCapabilities)[] =
  Object.freeze([
    'abstract',
    'defer',
    'directives',
    'embeddedMerge',
    'fragmentAliases',
    'fragments',
    'lists',
    'loading',
    'multiClient',
    'optimistic',
    'paginate',
    'refetch',
    'required',
    'scalars',
    'subscriptions',
    'uploads',
  ]);

/** Canonical mapping from capability key to its `FLAMME_CAP_*` compile-time define name. */
export const RUNTIME_CAPABILITY_DEFINES: ReadonlyArray<
  readonly [keyof BuildRuntimeCapabilities, string]
> = Object.freeze([
  ['abstract', 'FLAMME_CAP_ABSTRACT'],
  ['apq', 'FLAMME_CAP_APQ'],
  ['defer', 'FLAMME_CAP_DEFER'],
  ['directives', 'FLAMME_CAP_DIRECTIVES'],
  ['embeddedMerge', 'FLAMME_CAP_EMBEDDED_MERGE'],
  ['fragmentAliases', 'FLAMME_CAP_FRAGMENT_ALIASES'],
  ['fragments', 'FLAMME_CAP_FRAGMENTS'],
  ['lists', 'FLAMME_CAP_LISTS'],
  ['loading', 'FLAMME_CAP_LOADING'],
  ['local', 'FLAMME_CAP_LOCAL'],
  ['multiClient', 'FLAMME_CAP_MULTI_CLIENT'],
  ['optimistic', 'FLAMME_CAP_OPTIMISTIC'],
  ['optimisticLayers', 'FLAMME_CAP_OPTIMISTIC_LAYERS'],
  ['paginate', 'FLAMME_CAP_PAGINATE'],
  ['polling', 'FLAMME_CAP_POLLING'],
  ['refetch', 'FLAMME_CAP_REFETCH'],
  ['required', 'FLAMME_CAP_REQUIRED'],
  ['scalars', 'FLAMME_CAP_SCALARS'],
  ['snapshot', 'FLAMME_CAP_SNAPSHOT'],
  ['subscriptions', 'FLAMME_CAP_SUBSCRIPTIONS'],
  ['uploads', 'FLAMME_CAP_UPLOADS'],
  ['windowRefetch', 'FLAMME_CAP_WINDOW_REFETCH'],
]);

const MANIFEST_RE = /export\s+const\s+runtimeCapabilities\s*=\s*\{([\s\S]*?)\}\s*as\s+const/u;

/**
 * Parses the `export const runtimeCapabilities = { ... } as const` manifest emitted by
 * `crates/flamme-core/src/emit.rs` into `runtime/index.ts`, or returns `undefined` if absent.
 */
export function parseRuntimeCapabilities(source: string): ProjectRuntimeCapabilities | undefined {
  const match = MANIFEST_RE.exec(source);
  if (match === null) {
    return undefined;
  }
  const body = match[1] ?? '';
  const values: Record<keyof ProjectRuntimeCapabilities, boolean> = {
    ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  };
  let found = 0;
  for (const key of PROJECT_RUNTIME_CAPABILITY_KEYS) {
    const fieldRe = new RegExp(`\\b${key}\\s*:\\s*(true|false)\\b`, 'u');
    const fieldMatch = fieldRe.exec(body);
    if (fieldMatch !== null) {
      values[key] = fieldMatch[1] === 'true';
      found += 1;
    }
  }
  return found === PROJECT_RUNTIME_CAPABILITY_KEYS.length ? Object.freeze(values) : undefined;
}

/** Merges compiler-detected and source-scanned capability flags into the effective Vite build set. */
export function resolveEffectiveBuildCapabilities(
  compilerCaps: ProjectRuntimeCapabilities,
  sourceCaps: ScannedSourceCapabilities,
): BuildRuntimeCapabilities {
  return {
    ...compilerCaps,
    fragments: compilerCaps.fragments || sourceCaps.fragments,
    multiClient: compilerCaps.multiClient || sourceCaps.multiClient,
    snapshot: sourceCaps.snapshot,
    windowRefetch: sourceCaps.windowRefetch,
    polling: sourceCaps.polling,
    apq: sourceCaps.apq,
    local: sourceCaps.local,
    optimisticLayers: compilerCaps.optimistic || sourceCaps.local || sourceCaps.optimisticLayers,
  };
}

/** Merges multiple client capability manifests with logical OR so every client's features survive. */
export function mergeProjectRuntimeCapabilities(
  manifests: readonly ProjectRuntimeCapabilities[],
): ProjectRuntimeCapabilities {
  if (manifests.length === 0) {
    return EMPTY_PROJECT_RUNTIME_CAPABILITIES;
  }
  if (manifests.length === 1) {
    return manifests[0]!;
  }
  const merged: Record<keyof ProjectRuntimeCapabilities, boolean> = {
    ...EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  };
  for (const manifest of manifests) {
    for (const key of PROJECT_RUNTIME_CAPABILITY_KEYS) {
      if (manifest[key]) {
        merged[key] = true;
      }
    }
  }
  return Object.freeze(merged);
}

const DECLARATION_FILE_RE = /\.d(?:\.[^/]+)?\.[cm]?ts$/u;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/gu;
const VUE_SCRIPT_TAG_RE = /<script\b/iu;
const VUE_SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/giu;
const SCRIPT_LANG_RE = /\blang\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/iu;

interface ScriptSlice {
  readonly filename: string;
  readonly content: string;
}

function extractScripts(relativePath: string, source: string): readonly ScriptSlice[] {
  if (!relativePath.endsWith('.vue')) {
    return [{ filename: relativePath, content: source }];
  }
  if (!VUE_SCRIPT_TAG_RE.test(source)) {
    return [];
  }
  try {
    const analysis = analyzeVueSfc(source, relativePath);
    return analysis.scripts.map((block) => ({
      filename: `${relativePath}.${block.lang}`,
      content: block.content,
    }));
  } catch {
    const withoutComments = source.replace(HTML_COMMENT_RE, '');
    const slices: ScriptSlice[] = [];
    for (const match of withoutComments.matchAll(VUE_SCRIPT_BLOCK_RE)) {
      const attrs = match[1] ?? '';
      const script = match[2] ?? '';
      const langMatch = SCRIPT_LANG_RE.exec(attrs);
      const lang = (langMatch?.[1] ?? langMatch?.[2] ?? langMatch?.[3] ?? 'js').toLowerCase();
      const ext = lang === 'ts' || lang === 'tsx' || lang === 'jsx' ? lang : 'js';
      slices.push({ filename: `${relativePath}.${ext}`, content: script });
    }
    return slices;
  }
}

function isStringLiteralSpecifier(raw: string, specifiers: ReadonlySet<string>): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    return false;
  }
  const quote = trimmed[0];
  if ((quote !== "'" && quote !== '"' && quote !== '`') || trimmed.at(-1) !== quote) {
    return false;
  }
  const inner = trimmed.slice(1, -1);
  if (inner.includes(quote) || inner.includes('\\') || (quote === '`' && inner.includes('${'))) {
    return false;
  }
  return specifiers.has(inner);
}

function hasRuntimeModuleImportInParsed(
  parsed: ParseResult,
  script: string,
  specifiers: ReadonlySet<string>,
): boolean {
  for (const imp of parsed.module.staticImports) {
    if (!specifiers.has(imp.moduleRequest.value)) {
      continue;
    }
    if (imp.entries.length === 0 || imp.entries.some((entry) => !entry.isType)) {
      return true;
    }
  }
  for (const exp of parsed.module.staticExports) {
    for (const entry of exp.entries) {
      const request = entry.moduleRequest?.value;
      if (request !== undefined && !entry.isType && specifiers.has(request)) {
        return true;
      }
    }
  }
  for (const dyn of parsed.module.dynamicImports) {
    const raw = script.slice(dyn.moduleRequest.start, dyn.moduleRequest.end);
    if (isStringLiteralSpecifier(raw, specifiers)) {
      return true;
    }
  }
  return false;
}

function mightContainSpecifier(source: string, specifiers: ReadonlySet<string>): boolean {
  if (source.includes('\\')) {
    return true;
  }
  for (const specifier of specifiers) {
    if (source.includes(specifier)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks via `oxc-parser` whether a JS/TS/JSX/TSX/Vue source file contains a real runtime static
 * import, re-export, or literal dynamic `import(...)` targeting one of `specifiers` (ignoring
 * comments, strings, `.d.ts` / `.d.*.ts` files, `import type`, `export type`, `typeof import(...)`,
 * and concatenated dynamic import expressions).
 */
export function hasRuntimeModuleImport(
  relativePath: string,
  source: string,
  specifiers: ReadonlySet<string>,
): boolean {
  if (DECLARATION_FILE_RE.test(relativePath) || !mightContainSpecifier(source, specifiers)) {
    return false;
  }
  for (const slice of extractScripts(relativePath, source)) {
    if (!mightContainSpecifier(slice.content, specifiers)) {
      continue;
    }
    if (
      hasRuntimeModuleImportInParsed(
        parseSync(slice.filename, slice.content),
        slice.content,
        specifiers,
      )
    ) {
      return true;
    }
  }
  return false;
}

const SOURCE_SCAN_EXTENSIONS = '{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue}';
const SOURCE_SCAN_INCLUDE = [`**/*.${SOURCE_SCAN_EXTENSIONS}`] as const;
const SOURCE_SCAN_ROOT_FILES = `*.${SOURCE_SCAN_EXTENSIONS}`;
const SOURCE_SCAN_EXCLUDE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/.flamme/**',
  '**/dist/**',
  '**/coverage/**',
  '**/*.d.ts',
  '**/*.d.mts',
  '**/*.d.cts',
  '**/*.d.*.ts',
  '**/*.d.*.mts',
  '**/*.d.*.cts',
  '**/__test__/**',
  '**/__tests__/**',
  '**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue}',
  '**/*.{test,spec}-d.{ts,mts,cts}',
] as const;

const WORKSPACE_CONTAINER_DIRS = new Set([
  'packages',
  'apps',
  'libs',
  'services',
  'workspaces',
  'modules',
]);

const VIRTUAL_RUNTIME_SPECIFIERS = new Set([
  'virtual:flamme/runtime',
  '$flamme',
  '$flamme/runtime',
  '$flamme/vue',
]);

const SNAPSHOT_USAGE_RE =
  /\b(?:hydrate|hydrateJSON|hydrateMissing|serialize|serializeJSON|serializeChanges|hasSerializedChanges|applyStreamDelta|applyStreamPatch|createSsrStream|trackSsrStreamList|snapshotCapability|createSSRApp|createLocalStore|createLocalFirst|createLocal|FLAMME_STATE|__FLAMME_STATE__)\b|@flamme-graphql\/(?:local|nuxt)\b/u;
const WINDOW_REFETCH_USAGE_RE =
  /\b(?:refetchOnFocus|refetchOnWindowFocus|refetchOnReconnect|windowRefetchCapability)\b/u;
const POLLING_USAGE_RE = /\bpollInterval\b/u;
const APQ_USAGE_RE =
  /\b(?:persistedQueries|persistedQuery|preferGetForQueries|isPersistedQueryMiss)\b/u;
const LOCAL_USAGE_RE =
  /\b(?:createLocalFirst|createLocalStore|createLocal|LOCAL_KEY|localFirstKey)\b|@flamme-graphql\/local\b/u;
const FRAGMENT_USAGE_RE =
  /\b(?:readFragment|writeFragment|subscribeFragment|fragmentStatus|subscribeFragmentStatus|useFragment|useRefetchableFragment|usePaginatedFragment|useDeferredFragment)\b/u;
const MULTI_CLIENT_USAGE_RE =
  /\b(?:FLAMME_CLIENTS_KEY|createClientResolver)\b|\buseFlamme\s*\(\s*[^)\s]/u;
const OPTIMISTIC_LAYERS_USAGE_RE =
  /\b(?:optimistic|createLayer|clearLayer|resolveLayer|removeLayer)\b/u;
const FLAMME_CLIENT_CONTEXT_RE =
  /\b(?:createFlamme|FlammePlugin|createClient|createModularClient)\b|@flamme-graphql\/|virtual:flamme\/|\$flamme\b/u;
const CONTEXTUAL_OPTION_NAME_RE = /\b(?:local|clients)\b/u;
const FLAMME_CLIENT_SETUP_CALLEES = new Set([
  'createFlamme',
  'createClient',
  'createModularClient',
]);
const FLAMME_OPTION_SIBLING_KEYS = new Set([
  'fetch',
  'client',
  'defaultClient',
  'keys',
  'mergeTypes',
  'defaultKeys',
  'scope',
  'plugins',
  'scalars',
  'defaultCachePolicy',
]);
const SYNTHETIC_ROUTING_SUFFIX_RE =
  /\/\*\*\/(?:\+(?:page|layout)\.[a-z0-9]+|\*\.(?:page|layout)\.[a-z0-9]+)$/u;

function stripCommentsFallback(source: string): string {
  let out = '';
  let i = 0;
  let quote: "'" | '"' | undefined;
  const templateBraceDepths: number[] = [];

  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (quote !== undefined) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = undefined;
      }
      i += 1;
      continue;
    }

    const inTemplateText = templateBraceDepths.length > 0 && templateBraceDepths.at(-1) === 0;
    if (inTemplateText) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') {
        templateBraceDepths.pop();
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += next;
        templateBraceDepths[templateBraceDepths.length - 1] = 1;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      out += ' ';
      i += 2;
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += ' ';
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        i += 1;
      }
      i = Math.min(source.length, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '`') {
      templateBraceDepths.push(0);
      out += ch;
      i += 1;
      continue;
    }
    if (templateBraceDepths.length > 0) {
      const top = templateBraceDepths.at(-1)!;
      if (ch === '{') {
        templateBraceDepths[templateBraceDepths.length - 1] = top + 1;
      } else if (ch === '}') {
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
    }
    out += ch;
    i += 1;
  }

  return out;
}

function stripCommentsFromScript(content: string, getParsed: () => ParseResult): string {
  if (!content.includes('//') && !content.includes('/*')) {
    return content;
  }
  const parsed = getParsed();
  if (parsed.errors.length > 0) {
    return stripCommentsFallback(content);
  }
  if (parsed.comments.length === 0) {
    return content;
  }
  let out = '';
  let cursor = 0;
  for (const comment of parsed.comments) {
    if (comment.start < cursor) {
      continue;
    }
    out += content.slice(cursor, comment.start);
    out += ' ';
    cursor = comment.end;
  }
  out += content.slice(cursor);
  return out;
}

function isAstObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function astType(node: unknown): string | undefined {
  if (!isAstObject(node)) {
    return undefined;
  }
  const type = Reflect.get(node, 'type');
  return typeof type === 'string' ? type : undefined;
}

function unwrapExpression(node: unknown): unknown {
  let current = node;
  while (isAstObject(current)) {
    const type = astType(current);
    if (
      type === 'ParenthesizedExpression' ||
      type === 'TSAsExpression' ||
      type === 'TSSatisfiesExpression' ||
      type === 'TSTypeAssertion' ||
      type === 'TSNonNullExpression'
    ) {
      current = Reflect.get(current, 'expression');
      continue;
    }
    break;
  }
  return current;
}

function staticPropertyName(prop: Record<string, unknown>): string | undefined {
  if (Reflect.get(prop, 'computed') === true) {
    return undefined;
  }
  const key = Reflect.get(prop, 'key');
  const keyType = astType(key);
  if (keyType === 'Identifier' && isAstObject(key)) {
    const name = Reflect.get(key, 'name');
    return typeof name === 'string' ? name : undefined;
  }
  if (keyType === 'Literal' && isAstObject(key)) {
    const value = Reflect.get(key, 'value');
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

function isTrivialLiteralOrUndefined(node: unknown): boolean {
  const unwrapped = unwrapExpression(node);
  const type = astType(unwrapped);
  if (type === 'Literal' && isAstObject(unwrapped)) {
    const value = Reflect.get(unwrapped, 'value');
    return (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
    );
  }
  if (type === 'Identifier' && isAstObject(unwrapped)) {
    return Reflect.get(unwrapped, 'name') === 'undefined';
  }
  return false;
}

function isNonTrivialLocalValue(node: unknown): boolean {
  return !isTrivialLiteralOrUndefined(node);
}

function isNonTrivialClientsValue(node: unknown): boolean {
  if (isTrivialLiteralOrUndefined(node)) {
    return false;
  }
  const unwrapped = unwrapExpression(node);
  const type = astType(unwrapped);
  if (type === 'ArrayExpression') {
    return false;
  }
  if (type === 'ObjectExpression' && isAstObject(unwrapped)) {
    const props = Reflect.get(unwrapped, 'properties');
    return Array.isArray(props) && props.length > 0;
  }
  return true;
}

function isFlammeSetupCall(callNode: Record<string, unknown>): boolean {
  const callee = unwrapExpression(Reflect.get(callNode, 'callee'));
  const calleeType = astType(callee);
  if (calleeType === 'Identifier' && isAstObject(callee)) {
    const name = Reflect.get(callee, 'name');
    if (typeof name === 'string' && FLAMME_CLIENT_SETUP_CALLEES.has(name)) {
      return true;
    }
  } else if (calleeType === 'MemberExpression' && isAstObject(callee)) {
    const prop = Reflect.get(callee, 'property');
    if (astType(prop) === 'Identifier' && isAstObject(prop)) {
      const name = Reflect.get(prop, 'name');
      if (typeof name === 'string' && FLAMME_CLIENT_SETUP_CALLEES.has(name)) {
        return true;
      }
    }
  }
  const args = Reflect.get(callNode, 'arguments');
  if (Array.isArray(args) && args.length > 0) {
    const first = unwrapExpression(args[0]);
    if (astType(first) === 'Identifier' && isAstObject(first)) {
      return Reflect.get(first, 'name') === 'FlammePlugin';
    }
  }
  return false;
}

function walkAstChildren(node: Record<string, unknown>, fn: (child: unknown) => void): void {
  const type = astType(node);
  if (type === undefined) {
    return;
  }
  const childKeys = visitorKeys[type];
  if (childKeys === undefined) {
    return;
  }
  for (const key of childKeys) {
    const child = Reflect.get(node, key);
    if (Array.isArray(child)) {
      for (const item of child) {
        fn(item);
      }
    } else if (isAstObject(child)) {
      fn(child);
    }
  }
}

const FUNCTION_NODE_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);

const OBJECT_IDENTITY_WRAPPERS = new Set(['freeze', 'seal', 'preventExtensions', 'assign']);

function isObjectIdentityWrapperCall(callNode: Record<string, unknown>): boolean {
  const callee = unwrapExpression(Reflect.get(callNode, 'callee'));
  if (astType(callee) !== 'MemberExpression' || !isAstObject(callee)) {
    return false;
  }
  const obj = unwrapExpression(Reflect.get(callee, 'object'));
  const prop = Reflect.get(callee, 'property');
  if (
    astType(obj) !== 'Identifier' ||
    !isAstObject(obj) ||
    Reflect.get(obj, 'name') !== 'Object' ||
    astType(prop) !== 'Identifier' ||
    !isAstObject(prop)
  ) {
    return false;
  }
  const propName = Reflect.get(prop, 'name');
  return typeof propName === 'string' && OBJECT_IDENTITY_WRAPPERS.has(propName);
}

const CLIENTS_MAP_PASSTHROUGH_TYPES = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'TSNonNullExpression',
  'ConditionalExpression',
  'LogicalExpression',
  'SequenceExpression',
  'ReturnStatement',
]);

interface LexicalScope {
  readonly parent: LexicalScope | undefined;
  readonly bindings: Map<string, unknown[]>;
}

function addScopeBinding(bindings: Map<string, unknown[]>, name: string, init: unknown): void {
  const list = bindings.get(name);
  if (list === undefined) {
    bindings.set(name, init === undefined ? [] : [init]);
  } else if (init !== undefined) {
    list.push(init);
  }
}

function recordPatternNames(pattern: unknown, bindings: Map<string, unknown[]>): void {
  if (!isAstObject(pattern)) {
    return;
  }
  const type = astType(pattern);
  if (type === 'Identifier') {
    const name = Reflect.get(pattern, 'name');
    if (typeof name === 'string') {
      addScopeBinding(bindings, name, undefined);
    }
    return;
  }
  if (type === 'AssignmentPattern') {
    recordPatternNames(Reflect.get(pattern, 'left'), bindings);
    return;
  }
  if (type === 'RestElement') {
    recordPatternNames(Reflect.get(pattern, 'argument'), bindings);
    return;
  }
  if (type === 'ArrayPattern') {
    const elements = Reflect.get(pattern, 'elements');
    if (Array.isArray(elements)) {
      for (const el of elements) {
        recordPatternNames(el, bindings);
      }
    }
    return;
  }
  if (type === 'ObjectPattern') {
    const props = Reflect.get(pattern, 'properties');
    if (Array.isArray(props)) {
      for (const prop of props) {
        if (!isAstObject(prop)) {
          continue;
        }
        const propType = astType(prop);
        if (propType === 'RestElement') {
          recordPatternNames(Reflect.get(prop, 'argument'), bindings);
        } else if (propType === 'Property') {
          recordPatternNames(Reflect.get(prop, 'value'), bindings);
        }
      }
    }
  }
}

function recordVariableDeclaration(
  decl: Record<string, unknown>,
  bindings: Map<string, unknown[]>,
): void {
  const declarations = Reflect.get(decl, 'declarations');
  if (!Array.isArray(declarations)) {
    return;
  }
  for (const item of declarations) {
    if (!isAstObject(item) || astType(item) !== 'VariableDeclarator') {
      continue;
    }
    const id = Reflect.get(item, 'id');
    const init = Reflect.get(item, 'init');
    if (astType(id) === 'Identifier' && isAstObject(id)) {
      const name = Reflect.get(id, 'name');
      if (typeof name === 'string') {
        addScopeBinding(bindings, name, init === null ? undefined : init);
      }
    } else {
      recordPatternNames(id, bindings);
    }
  }
}

function recordHoistedVars(node: unknown, bindings: Map<string, unknown[]>): void {
  if (!isAstObject(node)) {
    return;
  }
  const type = astType(node);
  if (type === undefined || FUNCTION_NODE_TYPES.has(type)) {
    return;
  }
  if (type === 'VariableDeclaration' && Reflect.get(node, 'kind') === 'var') {
    recordVariableDeclaration(node, bindings);
    return;
  }
  walkAstChildren(node, (child) => recordHoistedVars(child, bindings));
}

function createScopeForStatements(
  statements: readonly unknown[],
  parent: LexicalScope | undefined,
  hoistVars: boolean,
): LexicalScope {
  const bindings = new Map<string, unknown[]>();
  for (const stmt of statements) {
    if (!isAstObject(stmt)) {
      continue;
    }
    const type = astType(stmt);
    const decl = type === 'ExportNamedDeclaration' ? Reflect.get(stmt, 'declaration') : stmt;
    if (isAstObject(decl) && astType(decl) === 'VariableDeclaration') {
      if (hoistVars || Reflect.get(decl, 'kind') !== 'var') {
        recordVariableDeclaration(decl, bindings);
      }
    } else if (hoistVars) {
      recordHoistedVars(stmt, bindings);
    }
  }
  return { parent, bindings };
}

function lookupScopeBinding(
  scope: LexicalScope | undefined,
  name: string,
): readonly unknown[] | undefined {
  let current = scope;
  while (current !== undefined) {
    const found = current.bindings.get(name);
    if (found !== undefined) {
      return found;
    }
    current = current.parent;
  }
  return undefined;
}

function detectContextualFlammeOptions(
  code: string,
  getParsed: () => ParseResult,
  needLocal: boolean,
  needMultiClient: boolean,
): { readonly local: boolean; readonly multiClient: boolean } {
  if ((!needLocal && !needMultiClient) || !FLAMME_CLIENT_CONTEXT_RE.test(code)) {
    return { local: false, multiClient: false };
  }
  if (!CONTEXTUAL_OPTION_NAME_RE.test(code)) {
    return { local: false, multiClient: false };
  }
  const parsed = getParsed();
  if (parsed.errors.length > 0) {
    return { local: false, multiClient: false };
  }
  let foundLocal = false;
  let foundClients = false;
  const visitedFlammeInits = new Set<unknown>();

  const visit = (
    node: unknown,
    inFlammeCall: boolean,
    scope: LexicalScope | undefined,
    inClientsMap: boolean = false,
  ): void => {
    if ((foundLocal || !needLocal) && (foundClients || !needMultiClient)) {
      return;
    }
    if (!isAstObject(node)) {
      return;
    }
    const type = astType(node);
    if (type === undefined) {
      return;
    }
    if (type === 'Program') {
      const body = Reflect.get(node, 'body');
      const statements = Array.isArray(body) ? body : [];
      const nextScope = createScopeForStatements(statements, scope, true);
      for (const stmt of statements) {
        visit(stmt, inFlammeCall, nextScope);
      }
      return;
    }
    if (FUNCTION_NODE_TYPES.has(type)) {
      const rawParams = Reflect.get(node, 'params');
      const params = Array.isArray(rawParams) ? rawParams : [];
      const paramScope: LexicalScope = { parent: scope, bindings: new Map() };
      for (const param of params) {
        recordPatternNames(param, paramScope.bindings);
      }
      for (const param of params) {
        visit(param, false, paramScope);
      }
      const body = Reflect.get(node, 'body');
      const isBlockBody = isAstObject(body) && astType(body) === 'BlockStatement';
      const rawBody = isBlockBody ? Reflect.get(body, 'body') : undefined;
      const bodyStmts = Array.isArray(rawBody) ? rawBody : [];
      const bodyScope = createScopeForStatements(bodyStmts, paramScope, true);
      if (isBlockBody) {
        for (const stmt of bodyStmts) {
          visit(stmt, inFlammeCall, bodyScope, inClientsMap);
        }
      } else {
        visit(body, inFlammeCall, bodyScope, inClientsMap);
      }
      return;
    }
    if (type === 'BlockStatement') {
      const body = Reflect.get(node, 'body');
      const statements = Array.isArray(body) ? body : [];
      const nextScope = createScopeForStatements(statements, scope, false);
      for (const stmt of statements) {
        visit(stmt, inFlammeCall, nextScope, inClientsMap);
      }
      return;
    }
    if (type === 'CallExpression') {
      const isSetup = isFlammeSetupCall(node);
      const callIsFlamme = inFlammeCall || isSetup;
      const callee = Reflect.get(node, 'callee');
      const calleeType = astType(unwrapExpression(callee));
      const calleeIsFn = calleeType !== undefined && FUNCTION_NODE_TYPES.has(calleeType);
      visit(callee, inFlammeCall, scope, inClientsMap && calleeIsFn);
      const argsInClientsMap = inClientsMap && isObjectIdentityWrapperCall(node);
      const args = Reflect.get(node, 'arguments');
      if (Array.isArray(args)) {
        for (const arg of args) {
          visit(arg, callIsFlamme, scope, argsInClientsMap);
          if (isSetup) {
            const unwrapped = unwrapExpression(arg);
            if (astType(unwrapped) === 'Identifier' && isAstObject(unwrapped)) {
              const name = Reflect.get(unwrapped, 'name');
              if (typeof name === 'string' && name !== 'FlammePlugin') {
                const inits = lookupScopeBinding(scope, name);
                if (inits !== undefined) {
                  for (const init of inits) {
                    if (!visitedFlammeInits.has(init)) {
                      visitedFlammeInits.add(init);
                      visit(init, true, scope);
                    }
                  }
                }
              }
            }
          }
        }
      }
      return;
    }
    if (type === 'ObjectExpression') {
      const props = Reflect.get(node, 'properties');
      if (Array.isArray(props)) {
        let hasSiblingKey = false;
        if (!inClientsMap) {
          for (const entry of props) {
            if (
              isAstObject(entry) &&
              astType(entry) === 'Property' &&
              Reflect.get(entry, 'kind') === 'init'
            ) {
              const name = staticPropertyName(entry);
              if (name !== undefined && FLAMME_OPTION_SIBLING_KEYS.has(name)) {
                hasSiblingKey = true;
                break;
              }
            }
          }
        }
        const allowObject = !inClientsMap && (inFlammeCall || hasSiblingKey);
        for (const entry of props) {
          if (!isAstObject(entry)) {
            continue;
          }
          const entryType = astType(entry);
          if (entryType === 'SpreadElement') {
            visit(Reflect.get(entry, 'argument'), inFlammeCall, scope, inClientsMap);
            continue;
          }
          if (entryType !== 'Property' || Reflect.get(entry, 'kind') !== 'init') {
            visit(entry, false, scope);
            continue;
          }
          const name = staticPropertyName(entry);
          const value = Reflect.get(entry, 'value');
          if (allowObject) {
            if (needLocal && !foundLocal && name === 'local' && isNonTrivialLocalValue(value)) {
              foundLocal = true;
            }
            if (
              needMultiClient &&
              !foundClients &&
              name === 'clients' &&
              isNonTrivialClientsValue(value)
            ) {
              foundClients = true;
            }
          }
          const valueType = astType(unwrapExpression(value));
          const isCallbackValue = valueType !== undefined && FUNCTION_NODE_TYPES.has(valueType);
          if (inClientsMap) {
            visit(value, !isCallbackValue, scope);
          } else if (allowObject && name === 'clients') {
            visit(value, true, scope, true);
          } else {
            visit(value, isCallbackValue ? false : inFlammeCall, scope);
          }
        }
      }
      return;
    }
    const nextInClientsMap = inClientsMap && CLIENTS_MAP_PASSTHROUGH_TYPES.has(type);
    walkAstChildren(node, (child) => visit(child, inFlammeCall, scope, nextInClientsMap));
  };

  visit(parsed.program, false, undefined);
  return { local: foundLocal, multiClient: foundClients };
}

function isAncestorOrSame(candidate: string, target: string): boolean {
  const rel = toPosix(relative(candidate, target));
  return rel === '' || (!rel.startsWith('../') && rel !== '..' && !isAbsolute(rel));
}

function expandWildcardDirectoryPatterns(
  resolvedRoot: string,
  normalizedPattern: string,
): readonly string[] {
  const rawSegments = normalizedPattern.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  const firstWildcardIdx = rawSegments.findIndex((seg) => seg.includes('*') || seg.includes('?'));
  if (firstWildcardIdx === -1) {
    return [normalizedPattern];
  }
  const wildcardSeg = rawSegments[firstWildcardIdx]!;
  if (wildcardSeg.includes('**') || firstWildcardIdx >= rawSegments.length - 1) {
    return [normalizedPattern];
  }
  const parentSegs = rawSegments.slice(0, firstWildcardIdx);
  const parentDir = resolve(resolvedRoot, ...parentSegs);
  let entries: readonly Dirent[];
  try {
    entries = readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const segRe = globToRegExp(wildcardSeg);
  const tail = rawSegments.slice(firstWildcardIdx + 1);
  const expanded: string[] = [];
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name === 'node_modules' ||
      entry.name.startsWith('.') ||
      !segRe.test(entry.name)
    ) {
      continue;
    }
    const candidate = [...parentSegs, entry.name, ...tail].join('/');
    expanded.push(candidate);
  }
  return expanded.toSorted();
}

function extractStaticDirSegments(normalizedPattern: string): readonly string[] {
  const rawSegments = normalizedPattern.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  const staticSegments: string[] = [];
  let hitWildcard = false;
  for (const segment of rawSegments) {
    if (segment.includes('*') || segment.includes('?')) {
      hitWildcard = true;
      break;
    }
    staticSegments.push(segment);
  }
  if (!hitWildcard && staticSegments.length > 0) {
    const last = staticSegments.at(-1)!;
    if (last !== '..' && /\.[A-Za-z0-9]+$/u.test(last)) {
      staticSegments.pop();
    }
  }
  return staticSegments;
}

function deriveExternalScanRoot(
  resolvedRoot: string,
  staticSegs: readonly string[],
): string | undefined {
  const staticDir = resolve(resolvedRoot, ...staticSegs);
  if (isAncestorOrSame(staticDir, resolvedRoot)) {
    return undefined;
  }
  let current = staticDir;
  let srcDir: string | undefined;
  while (!isAncestorOrSame(current, resolvedRoot)) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    if (srcDir === undefined && basename(current) === 'src') {
      srcDir = current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  if (srcDir !== undefined) {
    const parentOfSrc = dirname(srcDir);
    return !isAncestorOrSame(parentOfSrc, resolvedRoot) ? parentOfSrc : srcDir;
  }
  if (staticSegs.length >= 2 && staticSegs[0] === '..' && staticSegs[1] !== '..') {
    const sibling = resolve(resolvedRoot, '..', staticSegs[1]!);
    if (!isAncestorOrSame(sibling, resolvedRoot)) {
      return sibling;
    }
  }
  return staticDir;
}

function deriveInProjectScanRoot(
  resolvedRoot: string,
  staticSegs: readonly string[],
): string | undefined {
  const staticDir = resolve(resolvedRoot, ...staticSegs);
  let current = staticDir;
  while (current !== resolvedRoot && isAncestorOrSame(resolvedRoot, current)) {
    if (existsSync(join(current, 'package.json'))) {
      return toPosix(relative(resolvedRoot, current));
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  const srcIdx = staticSegs.indexOf('src');
  if (srcIdx > 0) {
    return staticSegs.slice(0, srcIdx).join('/');
  }
  if (staticSegs.length >= 2 && WORKSPACE_CONTAINER_DIRS.has(staticSegs[0]!)) {
    return staticSegs.slice(0, 2).join('/');
  }
  return undefined;
}

function isDeadSyntheticRoutingPattern(
  normalizedPattern: string,
  resolvedRoot: string,
  routingDirs: readonly string[],
): boolean {
  if (!SYNTHETIC_ROUTING_SUFFIX_RE.test(normalizedPattern)) {
    return false;
  }
  for (const dir of routingDirs) {
    if (normalizedPattern.startsWith(`${dir}/**/`) && !existsSync(resolve(resolvedRoot, dir))) {
      return true;
    }
  }
  return false;
}

interface SourceScanPlan {
  readonly include: readonly string[];
  readonly dependencyManifests: readonly { readonly dir: string; readonly file: string }[];
}

function resolveSourceScanPlan(config: ResolvedConfig): SourceScanPlan {
  const resolvedRoot = resolve(config.projectDir);
  const routingDirs: string[] = [];
  for (const candidate of [config.routing?.pagesDir ?? 'src/pages', config.routing?.layoutsDir]) {
    if (typeof candidate !== 'string') {
      continue;
    }
    const normalized = toPosix(candidate.trim()).replace(/^\.\//u, '').replace(/\/+$/u, '');
    if (normalized.length > 0 && !normalized.startsWith('/') && !normalized.startsWith('..')) {
      routingDirs.push(normalized);
    }
  }

  const rawPatterns = config.include
    .filter((pattern) => !pattern.startsWith('!'))
    .flatMap((pattern) => expandBraces(pattern))
    .map((pattern) => toPosix(pattern).replace(/^\.\//u, ''))
    .filter((pattern) => pattern.length > 0);

  const nonSyntheticRaw = rawPatterns.filter(
    (pattern) => !isDeadSyntheticRoutingPattern(pattern, resolvedRoot, routingDirs),
  );
  const activeRaw = nonSyntheticRaw.length > 0 ? nonSyntheticRaw : rawPatterns;

  const hadExplicitWorkspacePattern = activeRaw.some((pattern) => {
    if (pattern === '..' || pattern.startsWith('../')) {
      return false;
    }
    const first = pattern.split('/')[0];
    return first !== undefined && WORKSPACE_CONTAINER_DIRS.has(first);
  });

  const activePatterns = activeRaw.flatMap((pattern) =>
    expandWildcardDirectoryPatterns(resolvedRoot, pattern),
  );

  const externalRoots = new Set<string>();
  const scopedInProjectRoots = new Set<string>();
  let hasBroadInProject = false;
  let hasSrcOnlyInProject = false;
  let hasAnyInProject = false;

  for (const pattern of activePatterns) {
    const isExternal = pattern === '..' || pattern.startsWith('../');
    const staticSegs = extractStaticDirSegments(pattern);
    if (isExternal) {
      const sibling = deriveExternalScanRoot(resolvedRoot, staticSegs);
      if (sibling !== undefined) {
        externalRoots.add(sibling);
      }
      continue;
    }
    hasAnyInProject = true;
    if (staticSegs.length === 0) {
      hasBroadInProject = true;
      continue;
    }
    const scoped = deriveInProjectScanRoot(resolvedRoot, staticSegs);
    if (scoped === undefined) {
      if (staticSegs[0] === 'src') {
        hasSrcOnlyInProject = true;
      } else {
        hasBroadInProject = true;
      }
    } else {
      scopedInProjectRoots.add(scoped);
    }
  }

  if (hasSrcOnlyInProject) {
    if (scopedInProjectRoots.size > 0 || hadExplicitWorkspacePattern) {
      scopedInProjectRoots.add('src');
    } else {
      hasBroadInProject = true;
    }
  }

  const include: string[] = [];
  if (
    hasBroadInProject ||
    (!hasAnyInProject && !hadExplicitWorkspacePattern) ||
    (scopedInProjectRoots.size === 0 && !hadExplicitWorkspacePattern)
  ) {
    include.push(...SOURCE_SCAN_INCLUDE);
  } else {
    include.push(SOURCE_SCAN_ROOT_FILES);
    for (const root of [...scopedInProjectRoots].toSorted()) {
      include.push(`${root}/**/*.${SOURCE_SCAN_EXTENSIONS}`);
    }
  }

  const dependencyManifests: { readonly dir: string; readonly file: string }[] = [
    { dir: resolvedRoot, file: 'package.json' },
  ];
  const seenDepDirs = new Set<string>([resolvedRoot]);

  for (const root of [...scopedInProjectRoots].toSorted()) {
    const dir = resolve(resolvedRoot, root);
    if (!seenDepDirs.has(dir) && existsSync(join(dir, 'package.json'))) {
      seenDepDirs.add(dir);
      dependencyManifests.push({ dir, file: `${root}/package.json` });
    }
  }

  for (const siblingDir of [...externalRoots].toSorted()) {
    const rel = toPosix(relative(resolvedRoot, siblingDir));
    if (rel.length === 0 || rel === '.') {
      continue;
    }
    include.push(`${rel}/**/*.${SOURCE_SCAN_EXTENSIONS}`);
    if (!seenDepDirs.has(siblingDir) && existsSync(join(siblingDir, 'package.json'))) {
      seenDepDirs.add(siblingDir);
      dependencyManifests.push({ dir: siblingDir, file: `${rel}/package.json` });
    }
  }

  return { include, dependencyManifests };
}

/** Source- and dependency-scanned runtime capability flags plus first-cause attributions. */
export interface ScannedSourceCapabilities {
  readonly usesVirtualRuntime: boolean;
  readonly virtualRuntimeFile?: string;
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly polling: boolean;
  readonly apq: boolean;
  readonly local: boolean;
  readonly fragments: boolean;
  readonly multiClient: boolean;
  readonly optimisticLayers: boolean;
  readonly causes: Readonly<Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>>;
}

async function detectPackageDependencies(projectDir: string): Promise<{
  readonly hasNuxt: boolean;
  readonly hasLocal: boolean;
}> {
  const raw = await readFile(join(projectDir, 'package.json'), 'utf8').catch(() => undefined);
  if (raw === undefined) {
    return { hasNuxt: false, hasLocal: false };
  }
  let hasNuxt = false;
  let hasLocal = false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { hasNuxt: false, hasLocal: false };
    }
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const bag: unknown = Reflect.get(parsed, field);
      if (typeof bag === 'object' && bag !== null) {
        if ('@flamme-graphql/nuxt' in bag) {
          hasNuxt = true;
        }
        if ('@flamme-graphql/local' in bag) {
          hasLocal = true;
        }
      }
    }
  } catch {
    return { hasNuxt: false, hasLocal: false };
  }
  return { hasNuxt, hasLocal };
}

/**
 * Scans project source files (including sibling `../` workspace roots referenced by `config.include`
 * and excluding declarations and test files) and `package.json` manifests for runtime-only
 * capabilities (`snapshot`, `windowRefetch`, `polling`, `apq`, `local`, `optimisticLayers`),
 * source-level fallbacks (`fragments`, `multiClient`), and `virtual:flamme/runtime` / `$flamme`
 * imports with first-cause attribution.
 */
export async function scanProjectRuntimeCapabilities(
  config: ResolvedConfig,
): Promise<ScannedSourceCapabilities> {
  const scanPlan = resolveSourceScanPlan(config);
  const depResults = await Promise.all(
    scanPlan.dependencyManifests.map(async (manifest) => ({
      file: manifest.file,
      deps: await detectPackageDependencies(manifest.dir),
    })),
  );
  const causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>> = {};

  let usesVirtualRuntime = false;
  let virtualRuntimeFile: string | undefined;
  let snapshot = false;
  let windowRefetch = false;
  let polling = false;
  let apq = false;
  let local = false;
  let fragments = false;
  let multiClient = false;
  let optimisticLayers = false;

  for (const { file, deps } of depResults) {
    if (deps.hasLocal) {
      if (!local) {
        local = true;
        causes.local = {
          source: 'dependency',
          file,
          reason: '@flamme-graphql/local dependency',
        };
      }
      if (!optimisticLayers) {
        optimisticLayers = true;
        causes.optimisticLayers = {
          source: 'dependency',
          file,
          reason: '@flamme-graphql/local dependency',
        };
      }
      if (!snapshot) {
        snapshot = true;
        causes.snapshot = {
          source: 'dependency',
          file,
          reason: '@flamme-graphql/local dependency',
        };
      }
    }
    if (deps.hasNuxt && !snapshot) {
      snapshot = true;
      causes.snapshot = {
        source: 'dependency',
        file,
        reason: '@flamme-graphql/nuxt dependency',
      };
    }
  }

  const exclude = [...config.exclude, ...SOURCE_SCAN_EXCLUDE];
  const files = await walkFiles(
    config.projectDir,
    scanPlan.include,
    exclude,
    [],
    'flamme.config.ts',
  );
  const contents = await Promise.all(
    files.map((entry) =>
      readFile(entry.absolute, 'utf8')
        .then((text) => ({ relative: entry.relative, text }))
        .catch(() => undefined),
    ),
  );

  for (const item of contents) {
    if (item === undefined) {
      continue;
    }
    if (
      usesVirtualRuntime &&
      snapshot &&
      windowRefetch &&
      polling &&
      apq &&
      local &&
      fragments &&
      multiClient &&
      optimisticLayers
    ) {
      break;
    }

    for (const slice of extractScripts(item.relative, item.text)) {
      let cachedParsed: ParseResult | undefined;
      const getParsed = (): ParseResult => {
        cachedParsed ??= parseSync(slice.filename, slice.content);
        return cachedParsed;
      };

      if (
        !usesVirtualRuntime &&
        mightContainSpecifier(slice.content, VIRTUAL_RUNTIME_SPECIFIERS) &&
        hasRuntimeModuleImportInParsed(getParsed(), slice.content, VIRTUAL_RUNTIME_SPECIFIERS)
      ) {
        usesVirtualRuntime = true;
        virtualRuntimeFile = item.relative;
      }

      const code = stripCommentsFromScript(slice.content, getParsed);

      if (!snapshot) {
        const match = SNAPSHOT_USAGE_RE.exec(code);
        if (match !== null) {
          snapshot = true;
          causes.snapshot = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!windowRefetch) {
        const match = WINDOW_REFETCH_USAGE_RE.exec(code);
        if (match !== null) {
          windowRefetch = true;
          causes.windowRefetch = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!polling) {
        const match = POLLING_USAGE_RE.exec(code);
        if (match !== null) {
          polling = true;
          causes.polling = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!apq) {
        const match = APQ_USAGE_RE.exec(code);
        if (match !== null) {
          apq = true;
          causes.apq = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!local) {
        const match = LOCAL_USAGE_RE.exec(code);
        if (match !== null) {
          local = true;
          causes.local = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
          if (!optimisticLayers) {
            optimisticLayers = true;
            causes.optimisticLayers = {
              source: 'source',
              file: item.relative,
              reason: `local-first store (${match[0].trim()})`,
            };
          }
          if (!snapshot) {
            snapshot = true;
            causes.snapshot = {
              source: 'source',
              file: item.relative,
              reason: `local-first store (${match[0].trim()})`,
            };
          }
        }
      }
      if (!optimisticLayers) {
        const match = OPTIMISTIC_LAYERS_USAGE_RE.exec(code);
        if (match !== null) {
          optimisticLayers = true;
          causes.optimisticLayers = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!fragments) {
        const match = FRAGMENT_USAGE_RE.exec(code);
        if (match !== null) {
          fragments = true;
          causes.fragments = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }
      if (!multiClient) {
        const match = MULTI_CLIENT_USAGE_RE.exec(code);
        if (match !== null) {
          multiClient = true;
          causes.multiClient = {
            source: 'source',
            file: item.relative,
            reason: `matched ${match[0].trim()}`,
          };
        }
      }

      if (!local || !multiClient) {
        const contextual = detectContextualFlammeOptions(code, getParsed, !local, !multiClient);
        if (contextual.local && !local) {
          local = true;
          causes.local = {
            source: 'source',
            file: item.relative,
            reason: 'matched local:',
          };
          if (!optimisticLayers) {
            optimisticLayers = true;
            causes.optimisticLayers = {
              source: 'source',
              file: item.relative,
              reason: 'local-first store (local:)',
            };
          }
          if (!snapshot) {
            snapshot = true;
            causes.snapshot = {
              source: 'source',
              file: item.relative,
              reason: 'local-first store (local:)',
            };
          }
        }
        if (contextual.multiClient && !multiClient) {
          multiClient = true;
          causes.multiClient = {
            source: 'source',
            file: item.relative,
            reason: 'matched clients:',
          };
        }
      }
    }
  }

  return {
    usesVirtualRuntime,
    ...(virtualRuntimeFile === undefined ? {} : { virtualRuntimeFile }),
    snapshot,
    windowRefetch,
    polling,
    apq,
    local,
    fragments,
    multiClient,
    optimisticLayers,
    causes,
  };
}
