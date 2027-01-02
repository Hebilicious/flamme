#!/usr/bin/env node
/**
 * Generates `apps/docs/content/api-reference.md` (the package index hub) and
 * `apps/docs/content/api-reference/<pkg>.md` (one page per package) from the public entry points.
 *
 * Each declared entry point is the source of truth: the set of names it exports *is* the public
 * API of that package or subpath. For each name this walks the re-export graph until it reaches
 * the declaring module, parses it with TypeScript's own compiler API, and emits a complete,
 * untruncated signature with zero leaked constructor bodies or private `#fields`.
 *
 * Ownership is keyed by declaration identity (`file::localName` or `external::specifier::name`)
 * rather than bare symbol name, so distinct declarations sharing a name across packages (such as
 * `@flamme-graphql/runtime`'s `ClientConfig` and `@flamme-graphql/core`'s `ClientConfig`) are both
 * documented cleanly under their owning packages without colliding.
 *
 * Usage:  node --experimental-strip-types apps/docs/scripts/api-rows.ts [--check | --write] [--root <dir>]
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, type FormatOptions } from 'oxfmt';
import ts from 'typescript-js';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
const appDir = resolve(here, '..');
/** `apps/docs/content/api-reference.md`, the hub page this script owns. */
export const pagePath = resolve(appDir, 'content/api-reference.md');
/** `apps/docs/content/api-reference`, the per-package directory this script owns. */
export const apiDir = resolve(appDir, 'content/api-reference');

const pageIn = (root: string): string => resolve(root, 'apps/docs/content/api-reference.md');
const apiDirIn = (root: string): string => resolve(root, 'apps/docs/content/api-reference');
const computedRepoRoot = resolve(here, '../../..');

/** Static metadata for one published package root or subpath entry point. */
export interface SectionDefinition {
  readonly key: string;
  readonly pkg: string;
  readonly title: string;
  readonly entry: string;
  readonly blurb: string;
}

/** A resolved declaration produced by walking the re-export graph. */
interface Resolution {
  readonly kind?: string;
  readonly text?: string;
  readonly file?: string;
  readonly local?: string;
  readonly external?: string;
  readonly distance: number;
}

/** One documented export row rendered under its owning section. */
export interface ApiRow {
  readonly id: string;
  readonly name: string;
  readonly section: string;
  readonly kind: string;
  readonly text: string;
  readonly file: string;
  qualified: boolean;
}

/** Re-export cross-reference group pointing back to an owning section. */
export interface CrossReferenceGroup {
  readonly owner: SurfaceSection;
  readonly kind: 'shared' | 'foreign';
  readonly names: { readonly name: string }[];
  sentence: string;
}

/** One resolved entry-point section in the computed API surface. */
export interface SurfaceSection {
  readonly key: string;
  readonly pkg: string;
  readonly title: string;
  readonly entry: string;
  readonly blurb: string;
  readonly names: readonly string[];
  readonly resolved: ReadonlyMap<string, Resolution>;
  readonly rows: ApiRow[];
  readonly elsewhere: CrossReferenceGroup[];
}

/** Aggregated package view grouping root and subpath sections. */
export interface PackageSurface {
  readonly slug: string;
  readonly packageName: string;
  readonly summary: string;
  readonly subpaths: readonly string[];
  readonly sections: readonly SurfaceSection[];
  readonly exports: number;
  readonly rows: number;
}

/** Export and row counts for one entry-point section. */
export interface SectionCount {
  readonly title: string;
  readonly rows: number;
  readonly total: number;
}

/** Full computed API surface across all published packages. */
export interface ApiSurface {
  readonly sections: readonly SurfaceSection[];
  readonly packages: readonly PackageSurface[];
  readonly counts: readonly SectionCount[];
  readonly total: number;
  readonly rows: number;
  readonly unresolved: readonly string[];
}

/** Result of comparing the on-disk API reference pages against freshly generated output. */
export interface ApiReferenceCheck {
  /** `true` when the hub and every per-package page match the packages and nothing is unresolved. */
  readonly current: boolean;
  /** Number of declarations rendered across all package pages. */
  readonly rows: number;
  /** Number of per-package pages rendered. */
  readonly packages: number;
  /** Export names that resolved to no declaration in the workspace or an external package. */
  readonly unresolved: readonly string[];
  /** First differing line between the on-disk pages and the generated output, or `null` when equal. */
  readonly difference: string | null;
}

/** Options accepted by `buildSurface` and `checkPage`. */
export interface ApiSurfaceOptions {
  readonly repoRoot?: string;
}

/**
 * The nine packages and their subpath entry points, in the order the reference documents them.
 */
export const SECTIONS: readonly SectionDefinition[] = [
  {
    key: 'core',
    pkg: 'core',
    title: '@flamme-graphql/core',
    entry: 'packages/core/src/index.ts',
    blurb:
      'The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, ' +
      'inspection, and the generated tree. Node only.',
  },
  {
    key: 'core/sfc',
    pkg: 'core',
    title: '@flamme-graphql/core/sfc',
    entry: 'packages/core/src/sfc.ts',
    blurb:
      '**Node only.** The SFC analyzer seam: the Vize and `@vue/compiler-sfc` backends behind one ' +
      'interface.',
  },
  {
    key: 'core/persisted',
    pkg: 'core',
    title: '@flamme-graphql/core/persisted',
    entry: 'packages/core/src/persisted.ts',
    blurb:
      'Server-side loader, SHA-256 validator, and GraphQL Yoga / Envelop / APQ adapter for ' +
      '`.flamme/persisted.json` manifests.',
  },
  {
    key: 'runtime',
    pkg: 'runtime',
    title: '@flamme-graphql/runtime',
    entry: 'packages/runtime/src/index.ts',
    blurb:
      'The client, document store, plugin pipeline, and normalized cache. Framework-agnostic and ' +
      'free of workspace dependencies.',
  },
  {
    key: 'runtime/core',
    pkg: 'runtime',
    title: '@flamme-graphql/runtime/core',
    entry: 'packages/runtime/src/core.ts',
    blurb:
      'One-shot queries and mutations with masked fragment reads, cache subscriptions and optional SSR snapshots.',
  },
  {
    key: 'runtime/testing',
    pkg: 'runtime',
    title: '@flamme-graphql/runtime/testing',
    entry: 'packages/runtime/src/testing.ts',
    blurb:
      'Server-free deterministic mock client (`createMockClient`), strict fragment seeder (`mockFragment`), and causal request logger (`requestLog`). Zero bytes in production bundles.',
  },
  {
    key: 'vue',
    pkg: 'vue',
    title: '@flamme-graphql/vue',
    entry: 'packages/vue/src/index.ts',
    blurb: 'The app plugin and the composables, plus the runtime bindings a template needs.',
  },
  {
    key: 'vue/devtools',
    pkg: 'vue',
    title: '@flamme-graphql/vue/devtools',
    entry: 'packages/vue/src/devtools.ts',
    blurb:
      'Vue DevTools and Nuxt DevTools inspector and operations timeline plugin. Tree-shaken to 0 ' +
      'bytes in production builds.',
  },
  {
    key: 'vue/document',
    pkg: 'vue',
    title: '@flamme-graphql/vue/document',
    entry: 'packages/vue/src/document.ts',
    blurb:
      "Thin document-cache Vue 3 engine wired automatically into `$flamme/vue` when `cacheMode: 'document'` " +
      'is set in `flamme.config.ts` (`<= 15 kB gz`, zero normalized-cache bytes).',
  },
  {
    key: 'vue/ssr',
    pkg: 'vue',
    title: '@flamme-graphql/vue/ssr',
    entry: 'packages/vue/src/ssr.ts',
    blurb:
      'Streaming SSR `@defer` HTML chunk transforms, CSP nonce-aware script serialization, and ' +
      'post-hydration client patch buffer helpers.',
  },
  {
    key: 'vue/testing',
    pkg: 'vue',
    title: '@flamme-graphql/vue/testing',
    entry: 'packages/vue/src/testing.ts',
    blurb:
      'Thin Vue component testing helpers (`mountWithFlamme`, `createFlammeTestingPlugin`) backed by `@flamme-graphql/runtime/testing`. Zero bytes in production bundles.',
  },
  {
    key: 'vue/volar',
    pkg: 'vue',
    title: '@flamme-graphql/vue/volar',
    entry: 'packages/vue/src/volar.ts',
    blurb:
      'Zero-extra-dependency Volar `version: 2.1` `VueLanguagePlugin` for `<fragment>`, `<fragment lang="graphql">`, and `<fragment lang="gql">` SFC blocks under `vue-tsc` (v2 & v3) on TypeScript 5.x/6.x.',
  },
  {
    key: 'vite',
    pkg: 'vite',
    title: '@flamme-graphql/vite',
    entry: 'packages/vite/src/index.ts',
    blurb:
      'One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, plus ' +
      '`flammeRoutesPlugin()` for CLI route generation.',
  },
  {
    key: 'vite/client',
    pkg: 'vite',
    title: '@flamme-graphql/vite/client',
    entry: 'packages/vite/client.d.ts',
    blurb:
      'Ambient TypeScript module declarations for `virtual:flamme/runtime`, ' +
      '`virtual:flamme/routes`, and `virtual:flamme/manifest`.',
  },
  {
    key: 'cli',
    pkg: 'cli',
    title: '@flamme-graphql/cli',
    entry: 'packages/cli/src/index.ts',
    blurb:
      'The AcidCat-powered `flamme` CLI and MCP stdio server: generate, check, explain, refs, ' +
      'init, lsp, and mcp.',
  },
  {
    key: 'router',
    pkg: 'router',
    title: '@flamme-graphql/router',
    entry: 'packages/router/src/index.ts',
    blurb: 'The vue-router data-loader adapter and the loader-backed query handle.',
  },
  {
    key: 'router/auto',
    pkg: 'router',
    title: '@flamme-graphql/router/auto',
    entry: 'packages/router/src/auto.ts',
    blurb:
      '**The entry an app imports.** Filesystem routing with automatic loaders: ' +
      "`createFlammeRouter`, `usePageQuery`, the route table types, and the generator's runtime " +
      'contract.',
  },
  {
    key: 'router/codegen',
    pkg: 'router',
    title: '@flamme-graphql/router/codegen',
    entry: 'packages/router/src/codegen.ts',
    blurb:
      '**Node only.** The filesystem route generator: the planner, the document composition ' +
      'planner, and the emitters `@flamme-graphql/vite` calls.',
  },
  {
    key: 'effect',
    pkg: 'effect',
    title: '@flamme-graphql/effect',
    entry: 'packages/effect/src/index.ts',
    blurb:
      'The Effect-native client: a `Context.Service` over a Flamme client, the layers that build ' +
      'it, and queries, mutations, and subscriptions as `Effect`s and `Stream`s. `effect` is a ' +
      'peer dependency.',
  },
  {
    key: 'effect/vue',
    pkg: 'effect',
    title: '@flamme-graphql/effect/vue',
    entry: 'packages/effect/src/vue/index.ts',
    blurb:
      'The atoms half of the Effect seam: atoms over the same client, the plugin that installs ' +
      'them, the accessor a component reads, and the atom types per document kind.',
  },
  {
    key: 'pothos',
    pkg: 'pothos',
    title: '@flamme-graphql/pothos',
    entry: 'packages/pothos/src/index.ts',
    blurb:
      'Pothos GraphQL plugin (`FlammePlugin`) for declaring cache keys, embedded `merge`, ' +
      '`resolveQuery`, and scalar TS types alongside schema builders, plus deterministic ' +
      '`@key`-preserving SDL printing and hash-gated writes.',
  },
  {
    key: 'pothos/vite',
    pkg: 'pothos',
    title: '@flamme-graphql/pothos/vite',
    entry: 'packages/pothos/src/vite.ts',
    blurb:
      '**Node only.** Vite dev/build plugin (`flammePothosSchema`) that syncs a Pothos schema ' +
      'to `schema.graphql` atomically only when the SDL changes.',
  },
  {
    key: 'local',
    pkg: 'local',
    title: '@flamme-graphql/local',
    entry: 'packages/local/src/index.ts',
    blurb:
      'The local-first store: a durable normalized cache, queued local mutations with replay, the ' +
      'adapters it persists through, and the sync status a UI renders.',
  },
  {
    key: 'local/vue',
    pkg: 'local',
    title: '@flamme-graphql/local/vue',
    entry: 'packages/local/src/vue.ts',
    blurb:
      'The Vue binding of the local-first store: the plugin, the sync handle, and the per-call ' +
      'mutation handle. `vue` is a peer dependency of this entry point only.',
  },
  {
    key: 'local/server',
    pkg: 'local',
    title: '@flamme-graphql/local/server',
    entry: 'packages/local/src/server.ts',
    blurb:
      '**Server only.** The receipt contract of the local-first queue, framework-agnostic: read ' +
      'the idempotency extensions, run a mutation at most once per user and key inside your own ' +
      'database transaction, and answer each refusal with its status.',
  },
  {
    key: 'local/envelop',
    pkg: 'local',
    title: '@flamme-graphql/local/envelop',
    entry: 'packages/local/src/envelop.ts',
    blurb:
      '**Server only.** The receipt contract as an envelop plugin for GraphQL Yoga. ' +
      '`@envelop/core` and `graphql` are optional peer dependencies used by this entry point only.',
  },
  {
    key: 'nuxt',
    pkg: 'nuxt',
    title: '@flamme-graphql/nuxt',
    entry: 'packages/nuxt/src/module.ts',
    blurb:
      "**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it " +
      "is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it " +
      'stamps on each page record.',
  },
  {
    key: 'nuxt/runtime/nitro-middleware',
    pkg: 'nuxt',
    title: '@flamme-graphql/nuxt/runtime/nitro-middleware',
    entry: 'packages/nuxt/src/runtime/nitro-middleware.ts',
    blurb:
      'H3 v2 / Nitro 3 server middleware registered by `@flamme-graphql/nuxt` to stream CSP ' +
      'nonce-aware `@defer` `<script>` patch chunks before `</body>`.',
  },
  {
    key: 'nuxt/runtime/plugin',
    pkg: 'nuxt',
    title: '@flamme-graphql/nuxt/runtime/plugin',
    entry: 'packages/nuxt/src/runtime/plugin.ts',
    blurb:
      'The Nuxt runtime plugin registered automatically by `@flamme-graphql/nuxt`: installs one ' +
      'Flamme client per SSR request, serializes and hydrates the cache payload, and warms links.',
  },
  {
    key: 'nuxt/runtime/transport',
    pkg: 'nuxt',
    title: '@flamme-graphql/nuxt/runtime/transport',
    entry: 'packages/nuxt/src/runtime/transport.ts',
    blurb:
      "The POST transport over Nuxt's `$fetch.raw` supporting relative Nitro endpoints and " +
      'incremental `multipart/mixed` responses.',
  },
  {
    key: 'content-mapper',
    pkg: 'content-mapper',
    title: '@flamme-graphql/content-mapper',
    entry: 'packages/content-mapper/src/index.ts',
    blurb:
      '**Node only.** TypeScript 7.1 Content Mapper and Node ESM loader for `.gql` and `.graphql` ' +
      'documents and schemas.',
  },
  {
    key: 'content-mapper/node-loader',
    pkg: 'content-mapper',
    title: '@flamme-graphql/content-mapper/node-loader',
    entry: 'packages/content-mapper/src/node-loader.ts',
    blurb:
      '**Node only.** Synchronous `module.registerHooks` loader for importing `.gql` and `.graphql` ' +
      'files directly in Node without writing `.flamme/` to disk.',
  },
  {
    key: 'content-mapper/register',
    pkg: 'content-mapper',
    title: '@flamme-graphql/content-mapper/register',
    entry: 'packages/content-mapper/register.d.ts',
    blurb:
      '**Node only.** CLI preload entry point (`node --import @flamme-graphql/content-mapper/register`) ' +
      'that compiles the project in memory and installs the `.gql`/`.graphql` ESM hooks.',
  },
  {
    key: 'content-mapper/vue-plugin',
    pkg: 'content-mapper',
    title: '@flamme-graphql/content-mapper/vue-plugin',
    entry: 'packages/content-mapper/src/vue-plugin.ts',
    blurb:
      '**Node only.** `@vue/content-mapper` codegen plugin that resolves `flamme.config.ts` and ' +
      'types `<fragment lang="graphql">` and `<fragment lang="gql">` Vue SFC blocks against the project schema.',
  },
];

const PACKAGE_ORDER = [
  'core',
  'content-mapper',
  'runtime',
  'vue',
  'vite',
  'cli',
  'router',
  'effect',
  'pothos',
  'local',
  'nuxt',
] as const;

const ENTRIES = new Map<string, string>(SECTIONS.map((section) => [section.title, section.entry]));

let repoRoot = computedRepoRoot;
const sourceCache = new Map<string, { readonly text: string; readonly sf: ts.SourceFile }>();

function readSourceFile(filePath: string): { readonly text: string; readonly sf: ts.SourceFile } {
  const cached = sourceCache.get(filePath);
  if (cached !== undefined) return cached;
  const text = readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const entry = { text, sf };
  sourceCache.set(filePath, entry);
  return entry;
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function printNode(node: ts.Node, sf: ts.SourceFile): string {
  return printer.printNode(ts.EmitHint.Unspecified, node, sf).trim();
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return mods?.some((mod) => mod.kind === kind) ?? false;
}

function stripExportModifiers(
  modifiers: ts.NodeArray<ts.ModifierLike> | undefined,
): readonly ts.ModifierLike[] | undefined {
  if (!modifiers) return undefined;
  const kept = modifiers.filter(
    (mod) =>
      mod.kind !== ts.SyntaxKind.ExportKeyword &&
      mod.kind !== ts.SyntaxKind.DefaultKeyword &&
      mod.kind !== ts.SyntaxKind.DeclareKeyword,
  );
  return kept.length > 0 ? kept : undefined;
}

function formatTypeParams(
  typeParams: ts.NodeArray<ts.TypeParameterDeclaration> | undefined,
  sf: ts.SourceFile,
): string {
  if (!typeParams || typeParams.length === 0) return '';
  return `<${typeParams.map((tp) => printNode(tp, sf)).join(', ')}>`;
}

function formatParams(params: ts.NodeArray<ts.ParameterDeclaration>, sf: ts.SourceFile): string {
  return params
    .map((param) => {
      if (param.initializer === undefined) {
        return printNode(param, sf);
      }
      const optional = ts.factory.updateParameterDeclaration(
        param,
        param.modifiers,
        param.dotDotDotToken,
        param.name,
        param.questionToken ?? ts.factory.createToken(ts.SyntaxKind.QuestionToken),
        param.type,
        undefined,
      );
      return printNode(optional, sf);
    })
    .join(', ');
}

function formatReturnType(typeNode: ts.TypeNode | undefined, sf: ts.SourceFile): string {
  return typeNode ? `: ${printNode(typeNode, sf)}` : '';
}

function inferInitializerType(init: ts.Expression, isReadonly: boolean, sf: ts.SourceFile): string {
  if (ts.isParenthesizedExpression(init)) {
    return inferInitializerType(init.expression, isReadonly, sf);
  }
  if (ts.isAsExpression(init)) {
    if (ts.isTypeReferenceNode(init.type) && init.type.typeName.getText(sf) === 'const') {
      return inferInitializerType(init.expression, true, sf);
    }
    return printNode(init.type, sf);
  }
  if (ts.isSatisfiesExpression(init)) {
    return inferInitializerType(init.expression, isReadonly, sf);
  }
  if (ts.isNewExpression(init)) {
    return init.expression.getText(sf);
  }
  if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
    return isReadonly ? JSON.stringify(init.text) : 'string';
  }
  if (ts.isNumericLiteral(init)) {
    return isReadonly ? init.text : 'number';
  }
  if (init.kind === ts.SyntaxKind.TrueKeyword || init.kind === ts.SyntaxKind.FalseKeyword) {
    if (!isReadonly) return 'boolean';
    return init.kind === ts.SyntaxKind.TrueKeyword ? 'true' : 'false';
  }
  return 'unknown';
}

function renderFunctionSignature(
  node: ts.FunctionDeclaration,
  sf: ts.SourceFile,
  exportedName?: string,
): string {
  const asyncPrefix = hasModifier(node, ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
  const star = node.asteriskToken ? '*' : '';
  const name = exportedName ?? (node.name ? node.name.getText(sf) : '');
  const typeParams = formatTypeParams(node.typeParameters, sf);
  const params = formatParams(node.parameters, sf);
  const ret = formatReturnType(node.type, sf);
  return `${asyncPrefix}function${star} ${name}${typeParams}(${params})${ret};`;
}

function resolveInternalBaseClass(
  filePath: string,
  baseName: string,
): { readonly node: ts.ClassDeclaration; readonly sf: ts.SourceFile } | null {
  if (!baseName.startsWith('Core')) {
    return null;
  }
  const { importsList } = moduleStructure(filePath);
  const imp = importsList.find((entry) => entry.local === baseName && entry.from.startsWith('.'));
  if (imp === undefined) {
    return null;
  }
  const targetFile = resolveSpecifier(filePath, imp.from);
  if (!existsSync(targetFile)) {
    return null;
  }
  const { sf } = readSourceFile(targetFile);
  for (const stmt of sf.statements) {
    if (ts.isClassDeclaration(stmt) && stmt.name?.text === imp.imported) {
      return { node: stmt, sf };
    }
  }
  return null;
}

function collectClassMemberLines(
  node: ts.ClassDeclaration,
  sf: ts.SourceFile,
  options?: { readonly skipConstructor?: boolean; readonly skipHasInstance?: boolean },
): string[] {
  const overloadedMethodNames = new Set<string>();
  for (const member of node.members) {
    if (
      ts.isMethodDeclaration(member) &&
      member.body === undefined &&
      !ts.isPrivateIdentifier(member.name)
    ) {
      overloadedMethodNames.add(member.name.getText(sf));
    }
  }
  const hasConstructorOverloads = node.members.some(
    (member) => ts.isConstructorDeclaration(member) && member.body === undefined,
  );

  const memberLines: string[] = [];
  for (const member of node.members) {
    if (ts.isClassStaticBlockDeclaration(member) || ts.isSemicolonClassElement(member)) {
      continue;
    }
    if (
      hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
      hasModifier(member, ts.SyntaxKind.ProtectedKeyword)
    ) {
      if (
        !options?.skipConstructor &&
        ts.isConstructorDeclaration(member) &&
        hasModifier(member, ts.SyntaxKind.PrivateKeyword)
      ) {
        memberLines.push('  private constructor();');
      }
      continue;
    }
    if (member.name && ts.isPrivateIdentifier(member.name)) {
      continue;
    }

    if (ts.isConstructorDeclaration(member)) {
      if (options?.skipConstructor || (hasConstructorOverloads && member.body !== undefined)) {
        continue;
      }
      const params = formatParams(member.parameters, sf);
      memberLines.push(`  constructor(${params});`);
      continue;
    }

    if (ts.isPropertyDeclaration(member)) {
      const staticPrefix = hasModifier(member, ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const isReadonly = hasModifier(member, ts.SyntaxKind.ReadonlyKeyword);
      const readonlyPrefix = isReadonly ? 'readonly ' : '';
      const propName = member.name.getText(sf);
      const q = member.questionToken ? '?' : '';
      if (
        hasModifier(member, ts.SyntaxKind.DeclareKeyword) &&
        member.type &&
        ts.isFunctionTypeNode(member.type)
      ) {
        const tp = formatTypeParams(member.type.typeParameters, sf);
        const params = formatParams(member.type.parameters, sf);
        const ret = formatReturnType(member.type.type, sf);
        memberLines.push(`  ${staticPrefix}${propName}${q}${tp}(${params})${ret};`);
        continue;
      }
      let typeText = member.type ? printNode(member.type, sf) : '';
      if (!typeText && member.initializer) {
        typeText = inferInitializerType(member.initializer, isReadonly, sf);
      }
      memberLines.push(
        `  ${staticPrefix}${readonlyPrefix}${propName}${q}${typeText ? `: ${typeText}` : ''};`,
      );
      continue;
    }

    if (ts.isGetAccessorDeclaration(member)) {
      const staticPrefix = hasModifier(member, ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const propName = member.name.getText(sf);
      const ret = formatReturnType(member.type, sf);
      memberLines.push(`  ${staticPrefix}get ${propName}()${ret};`);
      continue;
    }

    if (ts.isSetAccessorDeclaration(member)) {
      const staticPrefix = hasModifier(member, ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const propName = member.name.getText(sf);
      const params = formatParams(member.parameters, sf);
      memberLines.push(`  ${staticPrefix}set ${propName}(${params});`);
      continue;
    }

    if (ts.isMethodDeclaration(member)) {
      const methodName = member.name.getText(sf);
      if (options?.skipHasInstance && methodName === '[Symbol.hasInstance]') {
        continue;
      }
      if (overloadedMethodNames.has(methodName) && member.body !== undefined) continue;
      const staticPrefix = hasModifier(member, ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const asyncPrefix = hasModifier(member, ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
      const star = member.asteriskToken ? '*' : '';
      const q = member.questionToken ? '?' : '';
      const tp = formatTypeParams(member.typeParameters, sf);
      const params = formatParams(member.parameters, sf);
      const ret = formatReturnType(member.type, sf);
      memberLines.push(
        `  ${staticPrefix}${asyncPrefix}${star}${methodName}${q}${tp}(${params})${ret};`,
      );
    }
  }
  return memberLines;
}

function renderClassSignature(
  node: ts.ClassDeclaration,
  sf: ts.SourceFile,
  exportedName?: string,
  filePath?: string,
): string {
  const abstractPrefix = hasModifier(node, ts.SyntaxKind.AbstractKeyword) ? 'abstract ' : '';
  const name = exportedName ?? (node.name ? node.name.getText(sf) : '');
  const typeParams = formatTypeParams(node.typeParameters, sf);

  let internalBase: { readonly node: ts.ClassDeclaration; readonly sf: ts.SourceFile } | null =
    null;
  const keptHeritage: string[] = [];
  for (const clause of node.heritageClauses ?? []) {
    if (
      filePath !== undefined &&
      clause.token === ts.SyntaxKind.ExtendsKeyword &&
      clause.types.length === 1 &&
      ts.isIdentifier(clause.types[0]!.expression)
    ) {
      const resolved = resolveInternalBaseClass(filePath, clause.types[0]!.expression.text);
      if (resolved !== null) {
        internalBase = resolved;
        continue;
      }
    }
    keptHeritage.push(printNode(clause, sf));
  }
  const heritage = keptHeritage.length > 0 ? ` ${keptHeritage.join(' ')}` : '';

  const hasOwnConstructor = node.members.some((member) => ts.isConstructorDeclaration(member));
  const ownLines = collectClassMemberLines(node, sf, {
    skipHasInstance: internalBase !== null,
  });
  const baseLines =
    internalBase === null
      ? []
      : collectClassMemberLines(internalBase.node, internalBase.sf, {
          skipConstructor: hasOwnConstructor,
        });
  const memberLines = internalBase === null ? ownLines : [...ownLines, ...baseLines];

  if (memberLines.length === 0) {
    return `${abstractPrefix}class ${name}${typeParams}${heritage} {}`;
  }
  return `${abstractPrefix}class ${name}${typeParams}${heritage} {\n${memberLines.join('\n')}\n}`;
}

function renderVariableSignature(
  decl: ts.VariableDeclaration,
  sf: ts.SourceFile,
  exportedName?: string,
): string {
  const name = exportedName ?? decl.name.getText(sf);
  if (decl.type) {
    return `const ${name}: ${printNode(decl.type, sf)};`;
  }
  const init = decl.initializer;
  if (!init) {
    return `const ${name};`;
  }
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
    const asyncPrefix = hasModifier(init, ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
    const tp = formatTypeParams(init.typeParameters, sf);
    const params = formatParams(init.parameters, sf);
    const ret = formatReturnType(init.type, sf);
    return `const ${name}: ${asyncPrefix}${tp}(${params}) => ${ret ? ret.slice(2) : 'unknown'};`;
  }
  if (ts.isAsExpression(init)) {
    if (ts.isTypeReferenceNode(init.type) && init.type.typeName.getText(sf) === 'const') {
      const inferred = inferInitializerType(init.expression, true, sf);
      if (inferred !== 'unknown') {
        return `const ${name}: ${inferred};`;
      }
    } else if (ts.isTypeReferenceNode(init.type)) {
      return `const ${name}: ${printNode(init.type, sf)};`;
    }
  }
  const printed = printNode(init, sf);
  if (printed.length <= 240 && !printed.includes('=>')) {
    return `const ${name} = ${printed};`;
  }
  if (ts.isCallExpression(init)) {
    const callee = init.expression.getText(sf);
    if (callee === 'defineComponent') {
      return `const ${name}: DefineComponent;`;
    }
  }
  return `const ${name}: unknown;`;
}

function renderDefaultExport(node: ts.ExportAssignment, sf: ts.SourceFile): string {
  const expr = node.expression;
  if (ts.isCallExpression(expr)) {
    const callee = expr.expression.getText(sf);
    const typeArgs =
      expr.typeArguments && expr.typeArguments.length > 0
        ? `<${expr.typeArguments.map((ta) => printNode(ta, sf)).join(', ')}>`
        : '';
    return `declare const _default: ReturnType<typeof ${callee}${typeArgs}>;\nexport default _default;`;
  }
  if (ts.isIdentifier(expr)) {
    return `export default ${expr.text};`;
  }
  return 'declare const _default: unknown;\nexport default _default;';
}

function stripExportFromDeclaration(
  node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration,
  sf: ts.SourceFile,
  exportedName?: string,
): string {
  const id = exportedName ? ts.factory.createIdentifier(exportedName) : node.name;
  if (ts.isInterfaceDeclaration(node)) {
    const clone = ts.factory.updateInterfaceDeclaration(
      node,
      stripExportModifiers(node.modifiers),
      id,
      node.typeParameters,
      node.heritageClauses,
      node.members,
    );
    return printNode(clone, sf);
  }
  if (ts.isTypeAliasDeclaration(node)) {
    const clone = ts.factory.updateTypeAliasDeclaration(
      node,
      stripExportModifiers(node.modifiers),
      id,
      node.typeParameters,
      node.type,
    );
    return printNode(clone, sf);
  }
  const clone = ts.factory.updateEnumDeclaration(
    node,
    stripExportModifiers(node.modifiers),
    id,
    node.members,
  );
  return printNode(clone, sf);
}

/** Finds the declaration of `name` in `filePath` using the TypeScript AST. */
function declaration(
  filePath: string,
  localName: string,
  exportedName: string = localName,
): { readonly kind: string; readonly text: string } | null {
  const { sf } = readSourceFile(filePath);
  const funcOverloads: ts.FunctionDeclaration[] = [];
  let funcImpl: ts.FunctionDeclaration | null = null;

  for (const stmt of sf.statements) {
    if (localName === 'default') {
      if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
        return { kind: 'default', text: renderDefaultExport(stmt, sf) };
      }
      if (hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)) {
        if (ts.isFunctionDeclaration(stmt)) {
          return { kind: 'function', text: renderFunctionSignature(stmt, sf, 'default') };
        }
        if (ts.isClassDeclaration(stmt)) {
          return { kind: 'class', text: renderClassSignature(stmt, sf, 'default', filePath) };
        }
      }
      continue;
    }

    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === localName) {
      if (stmt.body === undefined) {
        funcOverloads.push(stmt);
      } else {
        funcImpl = stmt;
      }
      continue;
    }
    if (ts.isClassDeclaration(stmt) && stmt.name?.text === localName) {
      return { kind: 'class', text: renderClassSignature(stmt, sf, exportedName, filePath) };
    }
    if (ts.isInterfaceDeclaration(stmt) && stmt.name.text === localName) {
      return { kind: 'interface', text: stripExportFromDeclaration(stmt, sf, exportedName) };
    }
    if (ts.isTypeAliasDeclaration(stmt) && stmt.name.text === localName) {
      return { kind: 'type', text: stripExportFromDeclaration(stmt, sf, exportedName) };
    }
    if (ts.isEnumDeclaration(stmt) && stmt.name.text === localName) {
      return { kind: 'enum', text: stripExportFromDeclaration(stmt, sf, exportedName) };
    }
    if (
      ts.isModuleDeclaration(stmt) &&
      ts.isStringLiteral(stmt.name) &&
      stmt.name.text === localName
    ) {
      return { kind: 'module', text: stmt.getText(sf).trim() };
    }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === localName) {
          return { kind: 'const', text: renderVariableSignature(decl, sf, exportedName) };
        }
      }
    }
  }

  if (funcOverloads.length > 0) {
    return {
      kind: 'function',
      text: funcOverloads.map((fn) => renderFunctionSignature(fn, sf, exportedName)).join('\n'),
    };
  }
  if (funcImpl !== null) {
    return { kind: 'function', text: renderFunctionSignature(funcImpl, sf, exportedName) };
  }
  return null;
}

interface ExportClauseInfo {
  readonly name: string;
  readonly local: string;
  readonly from: string;
}

interface ImportClauseInfo {
  readonly imported: string;
  readonly local: string;
  readonly from: string;
}

/** Reads every top-level exported declaration and re-export clause of a file via the TS AST. */
function moduleStructure(filePath: string): {
  readonly exportedDecls: readonly string[];
  readonly exportsList: readonly ExportClauseInfo[];
  readonly importsList: readonly ImportClauseInfo[];
} {
  const { sf } = readSourceFile(filePath);
  const exportedDecls: string[] = [];
  const exportsList: ExportClauseInfo[] = [];
  const importsList: ImportClauseInfo[] = [];

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const from = stmt.moduleSpecifier.text;
      const bindings = stmt.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          importsList.push({
            imported: (el.propertyName ?? el.name).text,
            local: el.name.text,
            from,
          });
        }
      }
      continue;
    }

    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      exportedDecls.push('default');
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      const from =
        stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)
          ? stmt.moduleSpecifier.text
          : '.';
      if (!stmt.exportClause) {
        exportsList.push({ name: '*', local: '*', from });
      } else if (ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          exportsList.push({
            name: el.name.text,
            local: (el.propertyName ?? el.name).text,
            from,
          });
        }
      }
      continue;
    }

    if (hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) {
      if (hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)) {
        exportedDecls.push('default');
      } else if (
        (ts.isFunctionDeclaration(stmt) ||
          ts.isClassDeclaration(stmt) ||
          ts.isInterfaceDeclaration(stmt) ||
          ts.isTypeAliasDeclaration(stmt) ||
          ts.isEnumDeclaration(stmt)) &&
        stmt.name
      ) {
        exportedDecls.push(stmt.name.text);
      } else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            exportedDecls.push(decl.name.text);
          }
        }
      }
    } else if (ts.isModuleDeclaration(stmt) && ts.isStringLiteral(stmt.name)) {
      exportedDecls.push(stmt.name.text);
    }
  }

  return { exportedDecls, exportsList, importsList };
}

function resolveSpecifier(file: string, specifier: string): string {
  const direct = join(dirname(file), specifier.replace(/\.js$/, '.ts'));
  if (existsSync(direct)) return direct;
  const idx = join(dirname(file), specifier, 'index.ts');
  if (existsSync(idx)) return idx;
  return direct;
}

type ModuleTarget =
  | { readonly kind: 'file'; readonly file: string }
  | { readonly kind: 'entry'; readonly file: string; readonly title: string }
  | { readonly kind: 'external'; readonly specifier: string };

function targetOf(file: string, specifier: string): ModuleTarget {
  if (specifier === '.') return { kind: 'file', file };
  if (specifier.startsWith('.')) {
    return { kind: 'file', file: resolveSpecifier(file, specifier) };
  }
  const entry = ENTRIES.get(specifier);
  if (entry !== undefined) {
    return { kind: 'entry', file: resolve(repoRoot, entry), title: specifier };
  }
  return { kind: 'external', specifier };
}

function moduleExportNames(target: ModuleTarget, seen: Set<string> = new Set()): string[] {
  if (target.kind === 'external') {
    throw new Error(
      `api-rows: \`export * from '${target.specifier}'\` cannot be expanded: ` +
        'the module is outside this workspace, so its names cannot be listed',
    );
  }
  if (seen.has(target.file)) return [];
  seen.add(target.file);
  const { exportedDecls, exportsList } = moduleStructure(target.file);
  const names: string[] = [];
  const push = (name: string): void => {
    if (!names.includes(name)) names.push(name);
  };
  for (const name of exportedDecls) push(name);
  for (const clause of exportsList) {
    if (clause.name === '*') {
      for (const name of moduleExportNames(targetOf(target.file, clause.from), seen)) push(name);
      continue;
    }
    push(clause.name);
  }
  return names;
}

function publicNames(entryFile: string): string[] {
  return moduleExportNames({ kind: 'file', file: entryFile });
}

function resolveName(entryFile: string, exportedName: string): Resolution {
  const queue: { readonly file: string; readonly local: string; readonly distance: number }[] = [
    { file: entryFile, local: exportedName, distance: 0 },
  ];
  const visited = new Set<string>();
  let external: Resolution | null = null;
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    if (external !== null && current.distance > external.distance) return external;
    const key = `${current.file}::${current.local}`;
    if (visited.has(key)) continue;
    visited.add(key);
    if (!existsSync(current.file)) continue;
    const found = declaration(current.file, current.local, exportedName);
    if (found !== null) {
      return { ...found, file: current.file, local: current.local, distance: current.distance };
    }
    const { exportsList, importsList } = moduleStructure(current.file);
    const edges: { readonly specifier: string; readonly local: string }[] = [];
    for (const clause of importsList) {
      if (clause.local === current.local) {
        edges.push({ specifier: clause.from, local: clause.imported });
      }
    }
    for (const clause of exportsList) {
      if (clause.name === '*') {
        edges.push({ specifier: clause.from, local: current.local });
      } else if (clause.name === current.local) {
        edges.push({ specifier: clause.from, local: clause.local });
      }
    }
    for (const edge of edges) {
      const target = targetOf(current.file, edge.specifier);
      const distance = current.distance + 1;
      if (target.kind === 'external') {
        if (external === null || distance < external.distance) {
          external = { external: target.specifier, local: edge.local, distance };
        }
        continue;
      }
      queue.push({ file: target.file, local: edge.local, distance });
    }
  }
  return external ?? { distance: Number.POSITIVE_INFINITY };
}

const packageOf = (title: string): string => title.split('/').slice(0, 2).join('/');

function fileCell(file: string): string {
  const path = relative(repoRoot, file).replaceAll('\\', '/');
  return path.replace(/^packages\/[^/]+\//, '');
}

/** Stable identity of a declaration so distinct symbols sharing a name never collide. */
function declarationIdentity(name: string, resolution: Resolution): string {
  if (resolution.file !== undefined) {
    return `file::${resolution.file}::${resolution.local ?? name}`;
  }
  if (resolution.external !== undefined) {
    return `external::${resolution.external}::${resolution.local ?? name}`;
  }
  return `unresolved::${name}`;
}

function anchorId(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replaceAll('_', '-')
    .replaceAll(/\s+/g, '-')
    .replaceAll(/[^\w-]/g, '');
  return /^\d/.test(slug) ? `_${slug}` : slug;
}

/**
 * Reads every entry point and decides which section documents each declaration.
 *
 * Ownership is keyed by declaration identity (`file::local` or `external::specifier::local`), so
 * two packages that each declare their own `ClientConfig` (e.g. `@flamme-graphql/core` and
 * `@flamme-graphql/runtime`) both document their own declaration in full, while genuine re-exports
 * point back to their owning package.
 */
export function buildSurface(options: ApiSurfaceOptions = {}): ApiSurface {
  sourceCache.clear();
  repoRoot = options.repoRoot === undefined ? computedRepoRoot : resolve(options.repoRoot);
  const sections: SurfaceSection[] = [];
  for (const definition of SECTIONS) {
    const entryFile = resolve(repoRoot, definition.entry);
    if (!existsSync(entryFile)) {
      throw new Error(`api-rows: ${definition.title} has no entry point at ${definition.entry}`);
    }
    const names = publicNames(entryFile);
    const resolved = new Map<string, Resolution>(
      names.map((name) => [name, resolveName(entryFile, name)]),
    );
    sections.push({
      key: definition.key,
      pkg: definition.pkg,
      title: definition.title,
      entry: definition.entry,
      blurb: definition.blurb,
      names,
      resolved,
      rows: [],
      elsewhere: [],
    });
  }

  const unresolved: string[] = [];

  const owners = new Map<
    string,
    { readonly section: SurfaceSection; readonly resolution: Resolution }
  >();
  for (const section of sections) {
    for (const name of section.names) {
      const resolution = section.resolved.get(name) ?? { distance: Number.POSITIVE_INFINITY };
      const id = declarationIdentity(name, resolution);
      const candidate = { section, resolution };
      const current = owners.get(id);
      const better =
        current === undefined ||
        candidate.resolution.distance < current.resolution.distance ||
        (candidate.resolution.distance === current.resolution.distance &&
          sections.indexOf(candidate.section) < sections.indexOf(current.section));
      if (better) owners.set(id, candidate);
    }
  }

  for (const section of sections) {
    const groups = new Map<string, CrossReferenceGroup>();
    for (const name of section.names) {
      const resolution = section.resolved.get(name) ?? { distance: Number.POSITIVE_INFINITY };
      const id = declarationIdentity(name, resolution);
      const owner = owners.get(id);
      if (owner === undefined || owner.section === section) {
        section.rows.push(rowOf(id, name, resolution, section.title));
        if (resolution.file === undefined && resolution.external === undefined) {
          unresolved.push(`${section.title}: ${name}`);
        }
        continue;
      }
      const kind: 'shared' | 'foreign' =
        packageOf(owner.section.title) === packageOf(section.title) ? 'shared' : 'foreign';
      const key = `${owner.section.title}::${kind}`;
      const group: CrossReferenceGroup = groups.get(key) ?? {
        owner: owner.section,
        kind,
        names: [],
        sentence: '',
      };
      group.names.push({ name });
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      section.elsewhere.push(group);
    }
  }

  const nameOwners = new Map<string, string[]>();
  for (const section of sections) {
    for (const row of section.rows) {
      const ownersList = nameOwners.get(row.name) ?? [];
      ownersList.push(section.title);
      nameOwners.set(row.name, ownersList);
    }
  }
  const duplicateNames = new Set(
    [...nameOwners.entries()]
      .filter(([, ownersList]) => ownersList.length > 1)
      .map(([name]) => name),
  );
  for (const section of sections) {
    for (const row of section.rows) {
      row.qualified = duplicateNames.has(row.name);
    }
  }
  for (const section of sections) {
    for (const group of section.elsewhere) {
      group.sentence = crossReference(group, duplicateNames);
    }
  }

  const packages: PackageSurface[] = PACKAGE_ORDER.map((slug) => {
    const pkgSections = sections.filter((section) => section.pkg === slug);
    const rootSection = pkgSections[0];
    if (rootSection === undefined) {
      throw new Error(`api-rows: missing root section for package "${slug}"`);
    }
    return {
      slug,
      packageName: rootSection.title,
      summary: rootSection.blurb,
      subpaths: pkgSections.slice(1).map((section) => section.title),
      sections: pkgSections,
      exports: pkgSections.reduce((sum, section) => sum + section.names.length, 0),
      rows: pkgSections.reduce((sum, section) => sum + section.rows.length, 0),
    };
  });

  const counts: SectionCount[] = sections.map((section) => ({
    title: section.title,
    rows: section.rows.length,
    total: section.names.length,
  }));

  return {
    sections,
    packages,
    counts,
    total: counts.reduce((sum, entry) => sum + entry.total, 0),
    rows: counts.reduce((sum, entry) => sum + entry.rows, 0),
    unresolved,
  };
}

function rowOf(id: string, name: string, resolution: Resolution, sectionTitle: string): ApiRow {
  if (resolution.external !== undefined) {
    return {
      id,
      name,
      section: sectionTitle,
      kind: 'external',
      text: `export { ${name} } from '${resolution.external}';`,
      file: resolution.external,
      qualified: false,
    };
  }
  if (resolution.file === undefined) {
    return {
      id,
      name,
      section: sectionTitle,
      kind: 'unresolved',
      text: `// no declaration found for ${name}`,
      file: 'not found',
      qualified: false,
    };
  }
  return {
    id,
    name,
    section: sectionTitle,
    kind: resolution.kind ?? 'unknown',
    text: resolution.text ?? '',
    file: fileCell(resolution.file),
    qualified: false,
  };
}

function crossReference(group: CrossReferenceGroup, duplicateNames: ReadonlySet<string>): string {
  const ownerPkg = group.owner.pkg;
  const names = group.names
    .map((entry) => {
      const heading = duplicateNames.has(entry.name)
        ? `${entry.name} (${group.owner.title})`
        : entry.name;
      return `[\`${entry.name}\`](/api-reference/${ownerPkg}#${anchorId(heading)})`;
    })
    .join(', ');
  if (group.kind === 'foreign') {
    return `Re-exported from [\`${group.owner.title}\`](/api-reference/${ownerPkg}): ${names}.`;
  }
  return `Also exported from \`${group.owner.title}\`: ${names}.`;
}

const PREAMBLE = [
  'Complete public 0.1.0 API reference for every `@flamme-graphql/*` package and subpath entry,',
  'generated directly from the TypeScript source declarations so every signature stays in sync with',
  'the shipped packages.',
];

const NOTES = [
  '- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax`, import them with',
  '  `import type { ... }`.',
  '- Each declaration is documented in full under the package that declares it. Re-exporting',
  '  packages link to the declaring package rather than duplicating the signature.',
  '- When two packages declare distinct types with the same name (such as',
  '  `@flamme-graphql/runtime` `ClientConfig` and `@flamme-graphql/core` `ClientConfig`), each',
  '  package page documents its own declaration in full.',
  '- Only the package roots and subpath entries listed here are part of the public 0.1.0 API.',
  '  Direct imports into internal files or `dist/` paths are unsupported.',
  '- Fetch `/api-reference/<package>.md` directly for plain Markdown (for example',
  '  `/api-reference/runtime.md`).',
];

const RELATED = [
  '- [Getting started](/getting-started) for installation and first query setup.',
  '- [Routing and route loaders](/routing) for `@flamme-graphql/router/auto` file conventions.',
  '- [Errors](/errors) for compiler diagnostic codes and runtime error classes.',
  '- [Limitations](/limitations) for current constraints and unsupported patterns.',
];

function countsLine(surface: ApiSurface): string {
  const parts = surface.packages.map((pkg) => `\`${pkg.packageName}\` ${String(pkg.exports)}`);
  return `Export counts: ${parts.join(', ')}. Total ${String(surface.total)}.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function loadOxfmtOptions(root: string, ext: string): FormatOptions {
  const configPath = resolve(root, '.oxfmtrc.json');
  if (!existsSync(configPath)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!isRecord(parsed)) return {};
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === '$schema' || key === 'ignorePatterns' || key === 'overrides') continue;
    merged[key] = value;
  }
  const overrides = Array.isArray(parsed['overrides']) ? parsed['overrides'] : [];
  for (const override of overrides) {
    if (!isRecord(override)) continue;
    const files = override['files'];
    const options = override['options'];
    if (
      Array.isArray(files) &&
      files.some((pattern) => typeof pattern === 'string' && pattern.endsWith(ext)) &&
      isRecord(options)
    ) {
      Object.assign(merged, options);
    }
  }
  return merged;
}

async function formatSignature(text: string, tsConfig: FormatOptions): Promise<string> {
  const result = await format('signature.ts', text, tsConfig);
  if (result.errors.length > 0) {
    return text.trim();
  }
  return result.code.trim();
}

async function renderHub(surface: ApiSurface, mdConfig: FormatOptions): Promise<string> {
  const lines = [
    '---',
    'title: "API reference"',
    'group: "Operating"',
    'order: 5',
    'slug: "api-reference"',
    '---',
    '',
    '# API reference',
    '',
    ...PREAMBLE,
    '',
    '::: api-index',
    '',
    '## Reading this reference',
    '',
    ...NOTES,
    '',
    countsLine(surface),
    '',
    '## Related pages',
    '',
    ...RELATED,
    '',
  ];
  const target = pageIn(repoRoot);
  const result = await format(target, lines.join('\n'), mdConfig);
  if (result.errors.length > 0) {
    throw new Error(
      `oxfmt failed on ${target}: ${result.errors.map((err) => err.message).join('; ')}`,
    );
  }
  return result.code;
}

async function renderPackagePage(
  pkg: PackageSurface,
  mdConfig: FormatOptions,
  tsConfig: FormatOptions,
): Promise<string> {
  const lines = [
    '---',
    `slug: ${JSON.stringify(pkg.slug)}`,
    `package: ${JSON.stringify(pkg.packageName)}`,
    `subpaths: ${JSON.stringify(pkg.subpaths.join(', '))}`,
    `exports: ${String(pkg.exports)}`,
    `summary: ${JSON.stringify(pkg.summary)}`,
    '---',
    '',
  ];

  const formattedSections = await Promise.all(
    pkg.sections.map(async (section) => ({
      section,
      formattedRows: await Promise.all(
        section.rows.map(async (row) => ({
          row,
          sig: await formatSignature(row.text, tsConfig),
        })),
      ),
    })),
  );

  for (const { section, formattedRows } of formattedSections) {
    lines.push(`## \`${section.title}\``);
    lines.push('');
    lines.push(section.blurb);
    lines.push('');
    for (const { row, sig } of formattedRows) {
      const heading = row.qualified ? `${row.name} (${section.title})` : row.name;
      lines.push(`### \`${heading}\``);
      lines.push('');
      lines.push(`\`${row.kind}\` · \`${row.file}\``);
      lines.push('');
      lines.push('```ts');
      lines.push(sig);
      lines.push('```');
      lines.push('');
    }
    for (const group of section.elsewhere) {
      lines.push(group.sentence);
      lines.push('');
    }
  }

  const target = resolve(apiDirIn(repoRoot), `${pkg.slug}.md`);
  const result = await format(target, lines.join('\n'), mdConfig);
  if (result.errors.length > 0) {
    throw new Error(
      `oxfmt failed on ${target}: ${result.errors.map((err) => err.message).join('; ')}`,
    );
  }
  return result.code;
}

/** Renders the hub page and every per-package page, formatted with Oxfmt. */
export async function renderPages(
  surface: ApiSurface,
): Promise<{ readonly hub: string; readonly packages: ReadonlyMap<string, string> }> {
  const mdConfig = loadOxfmtOptions(repoRoot, '.md');
  const tsConfig = loadOxfmtOptions(repoRoot, '.ts');
  const hub = await renderHub(surface, mdConfig);
  const renderedPackages = await Promise.all(
    surface.packages.map(async (pkg): Promise<readonly [string, string]> => [
      `${pkg.slug}.md`,
      await renderPackagePage(pkg, mdConfig, tsConfig),
    ]),
  );
  const packages = new Map(renderedPackages);
  return { hub, packages };
}

/** Compares actual vs generated files across the hub and all per-package pages. */
export async function checkPage(options: ApiSurfaceOptions = {}): Promise<ApiReferenceCheck> {
  const surface = buildSurface(options);
  const rendered = await renderPages(surface);
  const hubTarget = pageIn(repoRoot);
  const actualHub = existsSync(hubTarget) ? readFileSync(hubTarget, 'utf8') : null;
  const hubDiff = compare(actualHub, rendered.hub, 'content/api-reference.md');
  if (hubDiff.difference !== null) {
    return {
      current: false,
      rows: surface.rows,
      packages: surface.packages.length,
      unresolved: surface.unresolved,
      difference: hubDiff.difference,
    };
  }

  const dir = apiDirIn(repoRoot);
  const existingFiles = existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith('.md'))
        .toSorted((left, right) => left.localeCompare(right))
    : [];
  const expectedFiles = [...rendered.packages.keys()].toSorted((left, right) =>
    left.localeCompare(right),
  );
  const extraFiles = existingFiles.filter((file) => !rendered.packages.has(file));
  if (extraFiles.length > 0) {
    return {
      current: false,
      rows: surface.rows,
      packages: surface.packages.length,
      unresolved: surface.unresolved,
      difference: `unexpected files in content/api-reference/: ${extraFiles.join(', ')}`,
    };
  }

  for (const file of expectedFiles) {
    const target = resolve(dir, file);
    const actual = existsSync(target) ? readFileSync(target, 'utf8') : null;
    const diff = compare(
      actual,
      rendered.packages.get(file) ?? '',
      `content/api-reference/${file}`,
    );
    if (diff.difference !== null) {
      return {
        current: false,
        rows: surface.rows,
        packages: surface.packages.length,
        unresolved: surface.unresolved,
        difference: diff.difference,
      };
    }
  }

  return {
    current: surface.unresolved.length === 0,
    rows: surface.rows,
    packages: surface.packages.length,
    unresolved: surface.unresolved,
    difference: null,
  };
}

function compare(
  actual: string | null,
  generated: string,
  label: string,
): { readonly difference: string | null } {
  if (actual === null) return { difference: `${label} does not exist` };
  if (actual === generated) return { difference: null };
  const pageLines = actual.split('\n');
  const generatedLines = generated.split('\n');
  const length = Math.max(pageLines.length, generatedLines.length);
  for (let i = 0; i < length; i += 1) {
    if (pageLines[i] !== generatedLines[i]) {
      return {
        difference:
          `${label} line ${String(i + 1)}:\n` +
          `    page:      ${JSON.stringify((pageLines[i] ?? '<missing>').slice(0, 140))}\n` +
          `    generated: ${JSON.stringify((generatedLines[i] ?? '<missing>').slice(0, 140))}`,
      };
    }
  }
  return {
    difference: `${label} has ${String(pageLines.length)} lines, generated has ${String(generatedLines.length)}`,
  };
}

function rootArgument(argv: readonly string[]): string | undefined {
  const index = argv.indexOf('--root');
  if (index !== -1) return argv[index + 1];
  const inline = argv.find((argument) => argument.startsWith('--root='));
  return inline === undefined ? undefined : inline.slice('--root='.length);
}

function rootOf(argv: readonly string[]): string {
  return resolve(rootArgument(argv) ?? process.env['FLAMME_REPO_ROOT'] ?? computedRepoRoot);
}

function list(surface: ApiSurface): void {
  for (const section of surface.sections) {
    console.log(
      `${section.title}: ${String(section.names.length)} exports, ${String(section.rows.length)} rows here`,
    );
    for (const row of section.rows) {
      console.log(
        `  ${row.name}\t${row.kind}\t${row.text.slice(0, 120).replace(/\n/g, ' ')}\t${row.file}`,
      );
    }
    for (const group of section.elsewhere) {
      console.log(`  ${group.sentence}`);
    }
  }
  if (surface.unresolved.length > 0) {
    console.log(`  UNRESOLVED: ${surface.unresolved.join(', ')}`);
  }
  console.log(countsLine(surface));
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const repoRootOption = { repoRoot: rootOf(argv) };
  if (argv.includes('--write')) {
    const surface = buildSurface(repoRootOption);
    const rendered = await renderPages(surface);
    const hubTarget = pageIn(repoRoot);
    mkdirSync(dirname(hubTarget), { recursive: true });
    writeFileSync(hubTarget, rendered.hub, 'utf8');

    const dir = apiDirIn(repoRoot);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [file, body] of rendered.packages) {
      writeFileSync(resolve(dir, file), body, 'utf8');
    }

    console.log(
      `content/api-reference.md + ${String(rendered.packages.size)} package pages written (${String(surface.rows)} declarations)`,
    );
    console.log(countsLine(surface));
    for (const name of surface.unresolved) {
      console.warn(`api-rows: UNRESOLVED: ${name}`);
    }
    return;
  }
  if (argv.includes('--check')) {
    const result = await checkPage(repoRootOption);
    if (result.unresolved.length > 0) {
      console.error(
        `api-reference cannot be checked: ${String(result.unresolved.length)} export(s) resolve to no ` +
          `declaration:\n  ${result.unresolved.join('\n  ')}`,
      );
      process.exitCode = 1;
      return;
    }
    if (result.difference !== null) {
      console.error('api-reference is out of date: run `moon run docs-app:api-reference-write`');
      console.error(`  ${result.difference}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      `api-reference matches the packages (${String(result.packages)} package pages, ${String(result.rows)} declarations)`,
    );
    return;
  }
  const surface = buildSurface(repoRootOption);
  list(surface);
  if (surface.unresolved.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
