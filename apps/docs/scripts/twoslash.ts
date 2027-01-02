/**
 * Build-time Twoslash type annotation engine powered by `@pierre/highlights`
 * (`codeToTokens`) and the real TypeScript Language Service (`typescript-js`).
 *
 * Produces `<pre class="highlights">` HTML carrying dual light/dark Pierre
 * color tokens (`--hls-light` / `--hls-dark`), interactive hover spans
 * (`<span class="twoslash-hover" tabindex="0" data-twoslash-type="...">`), and
 * inline `// ^?` Twoslash query callouts with zero client-side TypeScript bundle.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { codeToTokens, pierreDark, pierreLight } from '@pierre/highlights';
import ts from 'typescript-js';

import {
  createSignatureRegistry,
  escapeHtml,
  highlightSignatureHtml,
  spliceVueFragmentGraphqlTokens,
  styleAttr,
  type SignatureLang,
  type SignatureRegistry,
} from '../src/fragment-tokens.ts';

/** A hover annotation anchored to a UTF-16 range `[start, end)` in the rendered code. */
export interface TwoslashHover {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly lang: SignatureLang;
  readonly docs?: string;
}

/** An explicit `// ^?` query callout attached to a 0-based rendered line index. */
export interface TwoslashQuery {
  readonly line: number;
  readonly column: number;
  readonly text: string;
  readonly docs?: string;
}

/** Supported Twoslash highlight languages. */
export type TwoslashLang = 'typescript' | 'tsx' | 'vue' | 'graphql';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

/** Concise prose descriptions for Flamme and standard GraphQL directives. */
const DIRECTIVE_DOCS = new Map<string, string>([
  [
    'list',
    'Registers a list field so mutations can insert, remove, or toggle items declaratively without manual cache rewrites.',
  ],
  [
    'paginate',
    'Enables cursor or offset pagination on a field and exposes loadNextPage / loadPreviousPage on the composable handle.',
  ],
  [
    'as',
    'Aliases a fragment spread reference under a distinct key so the same fragment can be spread multiple times with different arguments.',
  ],
  [
    'required',
    'Tightens a nullable GraphQL field or spread in the generated TypeScript type when guaranteed present.',
  ],
  [
    'loading',
    'Synthesizes a typed LoadingType skeleton frame so templates render stable loading layouts without null checks.',
  ],
  [
    'defer',
    'Streams deferred fragment fields incrementally and generates is<Label>Ready and has<Label> type guards.',
  ],
  ['stream', 'Streams list items incrementally after initialCount items arrive.'],
  [
    'cache',
    'Sets the cache policy (CacheOrNetwork, CacheAndNetwork, NetworkOnly, CacheOnly) on an operation.',
  ],
  [
    'partial',
    'Allows a query or fragment to read whatever fields are cached with deep-optional types, narrowed via isComplete(data).',
  ],
  [
    'dedupe',
    'Controls in-flight request deduplication and cancellation semantics for concurrent calls.',
  ],
  ['key', 'Declares cache identity key fields on an Object or Interface type in schema SDL.'],
  [
    'mask_enable',
    'Enables fragment masking on a spread even when defaultFragmentMasking is disabled.',
  ],
  [
    'mask_disable',
    'Disables fragment masking on a spread so its fields become visible on the parent selection.',
  ],
  ['prepend', 'Inserts a mutation item at the start of a registered @list.'],
  ['append', 'Inserts a mutation item at the end of a registered @list.'],
  [
    'listTarget',
    'Targets a specific named @list when a mutation returns a fragment spread matching multiple lists.',
  ],
  [
    'allLists',
    'Applies a list insert, remove, or toggle operation across every mounted instance of the named @list.',
  ],
  [
    'when',
    'Applies a @list mutation only to list instances whose bound arguments match the condition.',
  ],
  [
    'when_not',
    'Skips a @list mutation on list instances whose bound arguments match the condition.',
  ],
  ['listID', 'Targets the specific parent record ID for a @list mutation spread.'],
  [
    'includeListID',
    'Projects the synthetic __id field alongside list items for optimistic list updates.',
  ],
  [
    'optimisticKey',
    'Marks a field as a temporary optimistic cache key until the server response supplies the canonical ID.',
  ],
  [
    'refetchable',
    'Generates a refetch query for a fragment so useRefetchableFragment can re-query it independently.',
  ],
  [
    'include',
    'Includes the annotated field or fragment only when $if evaluates to true; makes the TypeScript property optional.',
  ],
  [
    'skip',
    'Skips the annotated field or fragment when $if evaluates to true; makes the TypeScript property optional.',
  ],
]);

/** Loads canonical directive declarations from `crates/flamme-core/src/schema.rs` plus standard `@include`/`@skip`. */
function buildDirectiveCatalog(): ReadonlyMap<
  string,
  { readonly sig: string; readonly docs: string }
> {
  const catalog = new Map<string, { readonly sig: string; readonly docs: string }>([
    [
      'include',
      {
        sig: 'directive @include(if: Boolean!) on FIELD | FRAGMENT_SPREAD | INLINE_FRAGMENT',
        docs: DIRECTIVE_DOCS.get('include') ?? '',
      },
    ],
    [
      'skip',
      {
        sig: 'directive @skip(if: Boolean!) on FIELD | FRAGMENT_SPREAD | INLINE_FRAGMENT',
        docs: DIRECTIVE_DOCS.get('skip') ?? '',
      },
    ],
  ]);

  const schemaRs = readFileSync(resolve(repoRoot, 'crates/flamme-core/src/schema.rs'), 'utf8');
  const blockMatch = /const SCHEMA_DIRECTIVE_DEFINITIONS:[\s\S]*?=\s*&\[([\s\S]*?)\];/u.exec(
    schemaRs,
  );
  const block = blockMatch?.[1] ?? '';
  for (const match of block.matchAll(/"(directive @([A-Za-z_][A-Za-z0-9_]*)[^"]*)"/gu)) {
    const sig = match[1];
    const name = match[2];
    if (sig === undefined || name === undefined) continue;
    catalog.set(name, {
      sig,
      docs: DIRECTIVE_DOCS.get(name) ?? `Flamme schema directive @${name}.`,
    });
  }
  return catalog;
}

const GRAPHQL_DIRECTIVES = buildDirectiveCatalog();

/** Looks up a documented Flamme or GraphQL directive by name without the leading `@`. */
export function lookupDirective(
  name: string,
): { readonly sig: string; readonly docs: string } | undefined {
  return GRAPHQL_DIRECTIVES.get(name);
}

const highlightedSignatureCache = new Map<string, string>();

/** Highlights a GraphQL or TypeScript tooltip signature with dual-theme Pierre tokens, cached across pages. */
function highlightSignature(signature: string, lang: SignatureLang): string {
  const key = `${lang}\u0000${signature}`;
  const cached = highlightedSignatureCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const html = highlightSignatureHtml(
    signature,
    lang,
    (code, targetLang) =>
      codeToTokens(code, {
        lang: targetLang,
        themes: { light: pierreLight, dark: pierreDark },
        defaultColor: false,
      }).tokens,
  );
  highlightedSignatureCache.set(key, html);
  return html;
}

/** Creates a page- or block-scoped signature registry using build-time Pierre highlighting. */
export function createDocsSignatureRegistry(): SignatureRegistry {
  return createSignatureRegistry(highlightSignature);
}
/** Fallback Flamme symbol signatures indexed once from built package declarations. */
interface SymbolInfo {
  readonly sig: string;
  readonly docs?: string;
}

const TS_KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

/** Ambient types for common Flamme docs examples so snippet imports resolve cleanly. */
const DOCS_AMBIENT_DTS = `
declare module '*.gql' {
  import type { Artifact, FragmentRef } from '@flamme-graphql/runtime';
  const doc: Artifact<'query', Record<string, unknown>, Record<string, unknown>, { readonly ' $fragments': Record<string, FragmentRef> }>;
  export default doc;
}
declare module '*.graphql' {
  import type { Artifact, FragmentRef } from '@flamme-graphql/runtime';
  const doc: Artifact<'query', Record<string, unknown>, Record<string, unknown>, { readonly ' $fragments': Record<string, FragmentRef> }>;
  export default doc;
}
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}
declare module 'virtual:flamme/runtime' {
  import type { KeyConfig, ScalarCodec } from '@flamme-graphql/runtime';
  export const cacheKeys: KeyConfig;
  export const defaultKeys: readonly string[];
  export const scalars: Readonly<Record<string, ScalarCodec>>;
  export const snapshotScope: string;
}
declare module 'virtual:flamme/routes' {
  import type { RouteRecordRaw } from 'vue-router';
  export const routes: readonly RouteRecordRaw[];
}
declare module 'virtual:flamme/manifest' {
  export const documents: readonly string[];
}
declare module '$flamme' {
  import type { Artifact, FragmentRef, KeyConfig } from '@flamme-graphql/runtime';
  export const cacheKeys: KeyConfig;
  export const cacheMerge: Readonly<Record<string, boolean>>;
  export const defaultKeys: readonly string[];
  export function graphql(
    source: string,
  ): Artifact<'query', Record<string, unknown>, Record<string, unknown>>;
  export interface SpeciesCard$key {
    readonly ' $fragments': { readonly SpeciesCard: FragmentRef };
  }
  export interface SpriteInfo$key {
    readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
  }
  export interface Info$result {
    readonly species: ({ readonly id: number; readonly name: string } & SpriteInfo$key) | null;
  }
  export const SpeciesDetail: Artifact<
    'query',
    { readonly species: { readonly id: number; readonly name: string } | null },
    { readonly id: number }
  >;
  export const SpeciesWithBio: Artifact<
    'query',
    { readonly species: { readonly id: number; readonly name: string; readonly bio?: string } | null },
    { readonly id?: number }
  >;
  export const SpeciesCard: Artifact<
    'fragment',
    {
      readonly id: number;
      readonly name: string;
      readonly sprites: { readonly front: string };
    },
    never,
    SpeciesCard$key
  >;
  export const OnMessage: Artifact<
    'subscription',
    { readonly messageAdded: { readonly id: string; readonly body: string } }
  >;
  export const Info: Artifact<'query', Info$result, { readonly id: number }>;
  export const SpriteInfo: Artifact<
    'fragment',
    { readonly id: number; readonly name: string; readonly sprites: { readonly front: string } },
    never,
    SpriteInfo$key
  >;
}
declare module '$flamme/routes' {
  import type { FlammeRoute } from '@flamme-graphql/router/auto';
  export const records: readonly FlammeRoute[];
  export const pages: Readonly<Record<string, unknown>>;
}
declare module '$flamme/clients' {
  export type ClientName = 'shop' | 'cms';
}
declare module '$flamme/vue' {
  export {
    FlammePlugin,
    createFlamme,
    useFlamme,
    useMutation,
    useQuery,
  } from '@flamme-graphql/vue';
}
declare module '$flamme/*' {
  import type { KeyConfig, ScalarCodec } from '@flamme-graphql/runtime';
  export const cacheKeys: KeyConfig;
  export const cacheMerge: Readonly<Record<string, boolean>>;
  export const defaultKeys: readonly string[];
  export const scalars: Readonly<Record<string, ScalarCodec>>;
}
declare module 'vue-router/experimental/vapor' {
  import type { DefineComponent } from 'vue';
  export const RouterLink: DefineComponent<{ readonly to: string | Record<string, unknown> }>;
  export const RouterView: DefineComponent<Record<string, never>>;
}
declare function defineProps<T>(): T;
declare function defineProps<T extends Record<string, unknown>>(props: T): { readonly [K in keyof T]: unknown };
declare function defineEmits<T>(): T;
`;

interface TwoslashHost {
  readonly service: ts.LanguageService;
  readonly setVirtualFile: (name: string, content: string) => void;
  readonly fallbackSymbols: ReadonlyMap<string, SymbolInfo>;
}

let cachedHost: TwoslashHost | undefined;

const PACKAGE_PATHS: Readonly<Record<string, readonly string[]>> = {
  '@flamme-graphql/runtime': ['packages/runtime/dist/public.d.ts'],
  '@flamme-graphql/runtime/core': ['packages/runtime/dist/core.d.ts'],
  '@flamme-graphql/runtime/testing': ['packages/runtime/dist/testing.public.d.ts'],
  '@flamme-graphql/vue': ['packages/vue/dist/index.d.ts'],
  '@flamme-graphql/vue/devtools': ['packages/vue/dist/devtools.d.ts'],
  '@flamme-graphql/vue/document': ['packages/vue/dist/document.d.ts'],
  '@flamme-graphql/vue/testing': ['packages/vue/dist/testing.d.ts'],
  '@flamme-graphql/core': ['packages/core/dist/index.d.ts'],
  '@flamme-graphql/core/persisted': ['packages/core/dist/persisted.d.ts'],
  '@flamme-graphql/router': ['packages/router/dist/index.d.ts'],
  '@flamme-graphql/router/auto': ['packages/router/dist/auto.d.ts'],
  '@flamme-graphql/vite': ['packages/vite/dist/index.d.ts'],
  '@flamme-graphql/cli': ['packages/cli/dist/index.d.ts'],
  '@flamme-graphql/local': ['packages/local/dist/index.d.ts'],
  '@flamme-graphql/local/vue': ['packages/local/dist/vue.d.ts'],
  '@flamme-graphql/local/server': ['packages/local/dist/server.d.ts'],
  '@flamme-graphql/effect': ['packages/effect/dist/index.d.ts'],
  '@flamme-graphql/effect/vue': ['packages/effect/dist/vue/index.d.ts'],
  '@flamme-graphql/pothos': ['packages/pothos/dist/index.d.ts'],
  '@flamme-graphql/pothos/vite': ['packages/pothos/dist/vite.d.ts'],
  '@flamme-graphql/nuxt': ['packages/nuxt/dist/module.d.ts'],
  '@flamme-graphql/content-mapper': ['packages/content-mapper/dist/index.d.ts'],
  '@flamme-graphql/content-mapper/vue-plugin': ['packages/content-mapper/dist/vue-plugin.d.ts'],
};

/** Indexes top-level exported Flamme symbols from real workspace declarations as fallback hover info. */
function buildFallbackSymbols(service: ts.LanguageService): Map<string, SymbolInfo> {
  const symbols = new Map<string, SymbolInfo>();
  const program = service.getProgram();
  if (program === undefined) {
    return symbols;
  }
  const checker = program.getTypeChecker();
  for (const [pkg, paths] of Object.entries(PACKAGE_PATHS)) {
    const rel = paths[0];
    if (rel === undefined) continue;
    const abs = resolve(repoRoot, rel);
    const sf = program.getSourceFile(abs);
    if (sf === undefined) continue;
    const modSym = checker.getSymbolAtLocation(sf);
    if (modSym === undefined) continue;
    for (const exported of checker.getExportsOfModule(modSym)) {
      const name = exported.getName();
      if (symbols.has(name) || name.startsWith('_')) continue;
      const target =
        (exported.flags & ts.SymbolFlags.Alias) !== 0
          ? checker.getAliasedSymbol(exported)
          : exported;
      const decl = target.valueDeclaration ?? target.declarations?.[0];
      if (decl === undefined) continue;
      const type = checker.getTypeOfSymbolAtLocation(target, decl);
      const typeStr = checker.typeToString(
        type,
        undefined,
        ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
      );
      const kind =
        (target.flags & ts.SymbolFlags.Function) !== 0
          ? 'function'
          : (target.flags & ts.SymbolFlags.Interface) !== 0
            ? 'interface'
            : (target.flags & ts.SymbolFlags.TypeAlias) !== 0
              ? 'type'
              : (target.flags & ts.SymbolFlags.Class) !== 0
                ? 'class'
                : 'const';
      const sig =
        kind === 'function'
          ? `(from ${pkg}) ${name}${typeStr.startsWith('(') || typeStr.startsWith('<') ? typeStr : `: ${typeStr}`}`
          : `(from ${pkg}) ${kind} ${name}: ${typeStr}`;
      const docs = ts.displayPartsToString(target.getDocumentationComment(checker)).trim();
      symbols.set(name, {
        sig: truncateSignature(sig),
        ...(docs.length > 0 ? { docs: firstSentence(docs) } : {}),
      });
    }
  }
  return symbols;
}

/** Creates (and caches) a lightweight in-memory TypeScript Language Service over Flamme's real types. */
function getHost(): TwoslashHost {
  if (cachedHost !== undefined) {
    return cachedHost;
  }
  const virtualFiles = new Map<string, { content: string; version: number }>();
  const ambientPath = resolve(repoRoot, 'apps/docs/__twoslash_ambient__.d.ts');
  const snippetPath = resolve(repoRoot, 'apps/docs/__twoslash_snippet__.tsx');
  virtualFiles.set(ambientPath, { content: DOCS_AMBIENT_DTS, version: 1 });
  virtualFiles.set(snippetPath, { content: 'export {};\n', version: 1 });

  const pathMapping: Record<string, string[]> = {};
  const rootFiles: string[] = [ambientPath, snippetPath];
  for (const [pkg, relPaths] of Object.entries(PACKAGE_PATHS)) {
    const resolvedPaths = relPaths.map((p) => resolve(repoRoot, p)).filter((p) => existsSync(p));
    if (resolvedPaths.length > 0) {
      pathMapping[pkg] = resolvedPaths;
      rootFiles.push(...resolvedPaths);
    }
  }

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    baseUrl: repoRoot,
    paths: pathMapping,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
  };

  const fileCache = new Map<string, string | null>();
  const readDisk = (fileName: string): string | undefined => {
    if (fileCache.has(fileName)) {
      return fileCache.get(fileName) ?? undefined;
    }
    try {
      const text = readFileSync(fileName, 'utf8');
      fileCache.set(fileName, text);
      return text;
    } catch {
      fileCache.set(fileName, null);
      return undefined;
    }
  };

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [...new Set([...rootFiles, ...virtualFiles.keys()])],
    getScriptVersion: (fileName) => String(virtualFiles.get(fileName)?.version ?? 1),
    getScriptSnapshot: (fileName) => {
      const virt = virtualFiles.get(fileName);
      if (virt !== undefined) {
        return ts.ScriptSnapshot.fromString(virt.content);
      }
      const text = readDisk(fileName);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => resolve(repoRoot, 'apps/docs'),
    getCompilationSettings: () => compilerOptions,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (fileName) => virtualFiles.has(fileName) || ts.sys.fileExists(fileName),
    readFile: (fileName) => virtualFiles.get(fileName)?.content ?? readDisk(fileName),
    directoryExists: (dir) => ts.sys.directoryExists(dir),
    getDirectories: (dir) => ts.sys.getDirectories(dir),
    realpath: (path) => ts.sys.realpath?.(path) ?? path,
  };

  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  const fallbackSymbols = buildFallbackSymbols(service);

  cachedHost = {
    service,
    setVirtualFile: (name: string, content: string) => {
      const prev = virtualFiles.get(name);
      virtualFiles.set(name, { content, version: (prev?.version ?? 0) + 1 });
    },
    fallbackSymbols,
  };
  return cachedHost;
}

/** Keeps hover signatures compact and readable inside a floating popover. */
function truncateSignature(sig: string): string {
  const normalized = sig.replaceAll(/\s+/gu, ' ').trim();
  return normalized.length > 260 ? `${normalized.slice(0, 257)}...` : normalized;
}

/** Extracts the leading prose sentence of a JSDoc comment for concise hover display. */
function firstSentence(docs: string): string {
  const compact = docs.replaceAll(/\s+/gu, ' ').trim();
  return compact.length > 200 ? `${compact.slice(0, 197)}...` : compact;
}

/** Parses and strips `// ^?` query lines from a source string, returning clean code and query sites. */
export function extractTwoslashQueries(code: string): {
  readonly code: string;
  readonly querySites: readonly { readonly line: number; readonly column: number }[];
} {
  const rawLines = code.split('\n');
  const outLines: string[] = [];
  const querySites: { readonly line: number; readonly column: number }[] = [];
  for (const line of rawLines) {
    const match = /^([ \t]*)\/\/([ \t]*)\^\?[ \t]*$/u.exec(line);
    if (match !== null && outLines.length > 0) {
      const caretCol = line.indexOf('^');
      querySites.push({ line: outLines.length - 1, column: caretCol });
    } else {
      outLines.push(line);
    }
  }
  return { code: outLines.join('\n'), querySites };
}

/** Converts 0-based `(line, column)` to a UTF-16 offset in `text`. */
function offsetAt(text: string, line: number, column: number): number {
  let currentLine = 0;
  let offset = 0;
  while (currentLine < line && offset < text.length) {
    const nl = text.indexOf('\n', offset);
    if (nl === -1) return text.length;
    offset = nl + 1;
    currentLine += 1;
  }
  return Math.min(offset + column, text.length);
}

/** Checks whether a TypeScript QuickInfo string is meaningful (not bare unresolved `any` / `error`). */
function isUsefulQuickInfo(display: string): boolean {
  const trimmed = display.trim();
  if (trimmed.length === 0) return false;
  if (
    /^(?:any|unknown|\(local var\) \w+: any|const \w+: any|let \w+: any|var \w+: any)$/u.test(
      trimmed,
    )
  ) {
    return false;
  }
  if (/^module "[^"]+"$/u.test(trimmed)) return false;
  return true;
}

/** Collects hover annotations and `^?` query answers for a TypeScript segment at `baseOffset`. */
function analyzeTypeScriptSegment(
  tsCode: string,
  baseOffset: number,
  isTsx: boolean,
  queryOffsets: readonly {
    readonly line: number;
    readonly column: number;
    readonly offset: number;
  }[],
): { readonly hovers: TwoslashHover[]; readonly queries: TwoslashQuery[] } {
  const host = getHost();
  const virtualFile = resolve(
    repoRoot,
    isTsx ? 'apps/docs/__twoslash_snippet__.tsx' : 'apps/docs/__twoslash_snippet__.ts',
  );
  host.setVirtualFile(virtualFile, tsCode);

  const hovers: TwoslashHover[] = [];
  const queries: TwoslashQuery[] = [];
  const sf = ts.createSourceFile(
    virtualFile,
    tsCode,
    ts.ScriptTarget.ES2023,
    true,
    isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const seen = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      const text = node.text;
      if (end > start && text.length >= 2 && !TS_KEYWORDS.has(text) && !seen.has(start)) {
        seen.add(start);
        const info = host.service.getQuickInfoAtPosition(virtualFile, start);
        const display = info === undefined ? '' : ts.displayPartsToString(info.displayParts).trim();
        if (info !== undefined && isUsefulQuickInfo(display)) {
          const docs = ts.displayPartsToString(info.documentation).trim();
          hovers.push({
            start: baseOffset + start,
            end: baseOffset + end,
            text: truncateSignature(display),
            lang: 'typescript',
            ...(docs.length > 0 ? { docs: firstSentence(docs) } : {}),
          });
        } else {
          const fallback = host.fallbackSymbols.get(text);
          if (fallback !== undefined) {
            hovers.push({
              start: baseOffset + start,
              end: baseOffset + end,
              text: fallback.sig,
              lang: 'typescript',
              ...(fallback.docs === undefined ? {} : { docs: fallback.docs }),
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  for (const q of queryOffsets) {
    const localOffset = q.offset - baseOffset;
    if (localOffset < 0 || localOffset >= tsCode.length) continue;
    const info = host.service.getQuickInfoAtPosition(virtualFile, localOffset);
    const display = info === undefined ? '' : ts.displayPartsToString(info.displayParts).trim();
    if (info !== undefined && isUsefulQuickInfo(display)) {
      const docs = ts.displayPartsToString(info.documentation).trim();
      queries.push({
        line: q.line,
        column: q.column,
        text: truncateSignature(display),
        ...(docs.length > 0 ? { docs: firstSentence(docs) } : {}),
      });
    } else {
      const wordMatch = /^[A-Za-z_$][\w$]*/u.exec(tsCode.slice(localOffset));
      const fallback =
        wordMatch?.[0] === undefined ? undefined : host.fallbackSymbols.get(wordMatch[0]);
      if (fallback !== undefined) {
        queries.push({
          line: q.line,
          column: q.column,
          text: fallback.sig,
          ...(fallback.docs === undefined ? {} : { docs: fallback.docs }),
        });
      }
    }
  }

  return { hovers, queries };
}

/** Collects hover annotations for GraphQL directives, operations, fragments, and spreads. */
function analyzeGraphqlSegment(gqlCode: string, baseOffset: number): TwoslashHover[] {
  const hovers: TwoslashHover[] = [];
  const directivePattern = /@([A-Za-z_][A-Za-z0-9_]*)/gu;
  for (const match of gqlCode.matchAll(directivePattern)) {
    const name = match[1];
    if (name === undefined || match.index === undefined) continue;
    const entry = GRAPHQL_DIRECTIVES.get(name);
    if (entry === undefined) continue;
    hovers.push({
      start: baseOffset + match.index,
      end: baseOffset + match.index + match[0].length,
      text: entry.sig,
      lang: 'graphql',
      docs: entry.docs,
    });
  }

  const fragmentDefPattern =
    /\bfragment\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)\s*)?on\s+([A-Za-z_][A-Za-z0-9_]*)/gu;
  for (const match of gqlCode.matchAll(fragmentDefPattern)) {
    const name = match[1];
    const owner = match[2];
    if (name === undefined || owner === undefined || match.index === undefined) continue;
    const nameOffset = match[0].indexOf(name);
    hovers.push({
      start: baseOffset + match.index + nameOffset,
      end: baseOffset + match.index + nameOffset + name.length,
      text: `fragment ${name} on ${owner} -> Artifact<'fragment', ${name}$data, never, ${name}$key>`,
      lang: 'graphql',
      docs: `Masked fragment contract owned by its component on GraphQL type ${owner}.`,
    });
  }

  const spreadPattern = /\.\.\.([A-Za-z_][A-Za-z0-9_]*)/gu;
  for (const match of gqlCode.matchAll(spreadPattern)) {
    const name = match[1];
    if (name === undefined || name === 'on' || match.index === undefined) continue;
    const start = match.index + 3;
    hovers.push({
      start: baseOffset + start,
      end: baseOffset + start + name.length,
      text: `spread ...${name} -> " $fragments": { readonly ${name}: FragmentRef }`,
      lang: 'graphql',
      docs: `Masked fragment spread; child fields are fetched in the parent request and hidden behind ${name}$key.`,
    });
  }

  const opPattern = /\b(query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/gu;
  for (const match of gqlCode.matchAll(opPattern)) {
    const kind = match[1];
    const name = match[2];
    if (kind === undefined || name === undefined || match.index === undefined) continue;
    const nameOffset = match[0].indexOf(name);
    hovers.push({
      start: baseOffset + match.index + nameOffset,
      end: baseOffset + match.index + nameOffset + name.length,
      text: `${kind} ${name} -> Artifact<'${kind}', ${name}$result, ${name}$input, never>`,
      lang: 'graphql',
      docs: `Compiled GraphQL ${kind} artifact typed directly by @flamme-graphql/content-mapper.`,
    });
  }

  return hovers;
}

/** Collects Twoslash hover ranges and inline `^?` query callouts for a TS, Vue, or GraphQL block. */
export function analyzeTwoslash(
  rawCode: string,
  lang: TwoslashLang,
): {
  readonly code: string;
  readonly hovers: readonly TwoslashHover[];
  readonly queries: readonly TwoslashQuery[];
} {
  const { code, querySites } = extractTwoslashQueries(rawCode);
  const queryOffsets = querySites.map((q) => ({
    line: q.line,
    column: q.column,
    offset: offsetAt(code, q.line, q.column),
  }));

  if (lang === 'typescript' || lang === 'tsx') {
    const { hovers, queries } = analyzeTypeScriptSegment(code, 0, lang === 'tsx', queryOffsets);
    return { code, hovers: dedupeHovers(hovers), queries };
  }

  if (lang === 'graphql') {
    return { code, hovers: dedupeHovers(analyzeGraphqlSegment(code, 0)), queries: [] };
  }

  const hovers: TwoslashHover[] = [];
  const queries: TwoslashQuery[] = [];

  const fragmentPreamble: string[] = [];
  const fragBlockPattern = /<fragment\b[^>]*>([\s\S]*?)<\/fragment>/gu;
  for (const match of code.matchAll(fragBlockPattern)) {
    const inner = match[1];
    if (inner === undefined || match.index === undefined) continue;
    const innerStart = match.index + match[0].indexOf('>') + 1;
    hovers.push(...analyzeGraphqlSegment(inner, innerStart));
    const fragDef =
      /\bfragment\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)\s*)?on\s+([A-Za-z_][A-Za-z0-9_]*)/u.exec(
        inner,
      );
    if (fragDef?.[1] !== undefined) {
      const fragName = fragDef[1];
      fragmentPreamble.push(
        `type ${fragName}$data = Record<string, unknown>;`,
        `type ${fragName}$key = { readonly ' $fragments': { readonly ${fragName}: import('@flamme-graphql/runtime').FragmentRef } };`,
        `declare const ${fragName}: import('@flamme-graphql/runtime').Artifact<'fragment', ${fragName}$data, never, ${fragName}$key>;`,
      );
    }
  }

  const scriptBlockPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gu;
  for (const match of code.matchAll(scriptBlockPattern)) {
    const attrs = match[1] ?? '';
    const inner = match[2];
    if (inner === undefined || match.index === undefined) continue;
    const innerStart = match.index + match[0].indexOf('>') + 1;
    const prefix = fragmentPreamble.length > 0 ? `${fragmentPreamble.join('\n')}\n` : '';
    const paddedQueries = queryOffsets
      .filter((q) => q.offset >= innerStart && q.offset < innerStart + inner.length)
      .map((q) => ({
        line: q.line,
        column: q.column,
        offset: q.offset - innerStart + prefix.length,
      }));
    const res = analyzeTypeScriptSegment(
      `${prefix}${inner}`,
      0,
      /\blang=["']tsx["']/u.test(attrs),
      paddedQueries,
    );
    for (const h of res.hovers) {
      if (h.start >= prefix.length) {
        hovers.push({
          ...h,
          start: innerStart + (h.start - prefix.length),
          end: innerStart + (h.end - prefix.length),
        });
      }
    }
    queries.push(...res.queries);
  }

  return { code, hovers: dedupeHovers(hovers), queries };
}

/** Sorts hovers by start offset and drops overlapping duplicates. */
function dedupeHovers(hovers: readonly TwoslashHover[]): TwoslashHover[] {
  const sorted = [...hovers].toSorted((a, b) => a.start - b.start || b.end - a.end);
  const out: TwoslashHover[] = [];
  let lastEnd = -1;
  for (const h of sorted) {
    if (h.start < lastEnd || h.end <= h.start) continue;
    out.push(h);
    lastEnd = h.end;
  }
  return out;
}

/**
 * Renders a code block with `@pierre/highlights` (`codeToTokens`) spliced with
 * Twoslash hover annotations and inline `// ^?` query callout boxes.
 */
export function renderTwoslashHtml(
  rawCode: string,
  lang: TwoslashLang,
  signatures?: SignatureRegistry,
): string {
  const ownSignatures = signatures === undefined;
  const registry = signatures ?? createDocsSignatureRegistry();
  const { code, hovers, queries } = analyzeTwoslash(rawCode, lang);
  const tokenized = codeToTokens(code, {
    lang,
    themes: { light: pierreLight, dark: pierreDark },
    defaultColor: false,
  });
  const tokenLines =
    lang === 'vue' && code.includes('<fragment')
      ? spliceVueFragmentGraphqlTokens(
          code,
          tokenized.tokens,
          (inner) =>
            codeToTokens(inner, {
              lang: 'graphql',
              themes: { light: pierreLight, dark: pierreDark },
              defaultColor: false,
            }).tokens,
        )
      : tokenized.tokens;

  const queriesByLine = new Map<number, TwoslashQuery[]>();
  for (const q of queries) {
    const list = queriesByLine.get(q.line) ?? [];
    list.push(q);
    queriesByLine.set(q.line, list);
  }

  let hoverIdx = 0;
  const renderedLines: string[] = [];

  for (let lineIdx = 0; lineIdx < tokenLines.length; lineIdx += 1) {
    const lineTokens = tokenLines[lineIdx] ?? [];
    let lineHtml = '';
    for (const token of lineTokens) {
      const tokStart = token.offset;
      const tokEnd = tokStart + token.content.length;
      const style = styleAttr(token.htmlStyle);

      while (hoverIdx < hovers.length && (hovers[hoverIdx]?.end ?? 0) <= tokStart) {
        hoverIdx += 1;
      }

      let cursor = tokStart;
      let scan = hoverIdx;
      while (cursor < tokEnd) {
        const hover = hovers[scan];
        if (hover === undefined || hover.start >= tokEnd) {
          const slice = token.content.slice(cursor - tokStart);
          lineHtml +=
            style.length > 0 ? `<span${style}>${escapeHtml(slice)}</span>` : escapeHtml(slice);
          break;
        }
        if (hover.start > cursor) {
          const before = token.content.slice(cursor - tokStart, hover.start - tokStart);
          lineHtml +=
            style.length > 0 ? `<span${style}>${escapeHtml(before)}</span>` : escapeHtml(before);
          cursor = hover.start;
        }
        const sliceEnd = Math.min(tokEnd, hover.end);
        const inside = token.content.slice(cursor - tokStart, sliceEnd - tokStart);
        const inner =
          style.length > 0 ? `<span${style}>${escapeHtml(inside)}</span>` : escapeHtml(inside);
        const sigId = registry.register(hover.text, hover.lang);
        const docsAttr =
          hover.docs === undefined ? '' : ` data-twoslash-docs="${escapeHtml(hover.docs)}"`;
        lineHtml += `<span class="twoslash-hover" tabindex="0" data-twoslash-type="${escapeHtml(hover.text)}" data-twoslash-sig="${sigId}"${docsAttr}>${inner}</span>`;
        cursor = sliceEnd;
        if (cursor >= hover.end) {
          scan += 1;
        }
      }
    }

    const lineQueries = queriesByLine.get(lineIdx);
    if (lineQueries !== undefined && lineQueries.length > 0) {
      let callouts = '';
      for (const q of lineQueries) {
        const pad = ' '.repeat(Math.max(0, q.column));
        const docsHtml =
          q.docs === undefined
            ? ''
            : `<span class="twoslash-query-docs">${escapeHtml(q.docs)}</span>`;
        callouts += `\n<span class="twoslash-query-line" aria-label="Inferred type"><span class="twoslash-query-pad" aria-hidden="true">${pad}</span><span class="twoslash-query-box"><span class="twoslash-query-arrow" aria-hidden="true"></span><span class="twoslash-query-type">${highlightSignature(q.text, 'typescript')}</span>${docsHtml}</span></span>`;
      }
      renderedLines.push(`${lineHtml}${callouts}`);
    } else {
      renderedLines.push(lineHtml);
    }
  }

  const rootStyle = tokenized.rootStyle ? ` style="${escapeHtml(tokenized.rootStyle)}"` : '';
  const hasTwoslash = hovers.length > 0 || queries.length > 0;
  const cls = hasTwoslash ? 'highlights pierre-twoslash' : 'highlights';
  const sigTemplate = ownSignatures ? registry.renderTemplate() : '';
  return `<pre class="${cls}"${rootStyle} tabindex="0"><code>${renderedLines.join('\n')}</code></pre>${sigTemplate}`;
}

/** True when `lang` is supported by the build-time Twoslash engine. */
export function isTwoslashLang(lang: string | null): lang is TwoslashLang {
  return lang === 'typescript' || lang === 'tsx' || lang === 'vue' || lang === 'graphql';
}
