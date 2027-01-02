/**
 * Compiler-detected project runtime capability flags (`FLM-316`).
 *
 * Parses the `runtimeCapabilities` manifest emitted into `.flamme/runtime/index.ts` and merges
 * per-client manifests in multi-client projects so bundlers can fold unused `FLAMME_CAP_*`
 * branches in browser production builds without manual user configuration.
 */
import { parseSync } from 'oxc-parser';

import { analyzeVueSfc } from './sfc.js';

/** The 14 runtime capabilities detected statically from GraphQL documents and `flamme.config.ts`. */
export interface ProjectRuntimeCapabilities {
  readonly abstract: boolean;
  readonly defer: boolean;
  readonly directives: boolean;
  readonly embeddedMerge: boolean;
  readonly fragmentAliases: boolean;
  readonly lists: boolean;
  readonly loading: boolean;
  readonly optimistic: boolean;
  readonly paginate: boolean;
  readonly refetch: boolean;
  readonly required: boolean;
  readonly scalars: boolean;
  readonly subscriptions: boolean;
  readonly uploads: boolean;
}

/** Baseline manifest with every optional compiler-detected capability disabled. */
export const EMPTY_PROJECT_RUNTIME_CAPABILITIES: ProjectRuntimeCapabilities = Object.freeze({
  abstract: false,
  defer: false,
  directives: false,
  embeddedMerge: false,
  fragmentAliases: false,
  lists: false,
  loading: false,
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
    'lists',
    'loading',
    'optimistic',
    'paginate',
    'refetch',
    'required',
    'scalars',
    'subscriptions',
    'uploads',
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

const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/u;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/gu;
const VUE_SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/giu;
const SCRIPT_LANG_RE = /\blang\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/iu;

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

function hasRuntimeModuleImportInScript(
  filename: string,
  script: string,
  specifiers: ReadonlySet<string>,
): boolean {
  const parsed = parseSync(filename, script);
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
 * comments, strings, `.d.ts` files, `import type`, `export type`, `typeof import(...)`, and
 * concatenated dynamic import expressions).
 */
export function hasRuntimeModuleImport(
  relativePath: string,
  source: string,
  specifiers: ReadonlySet<string>,
): boolean {
  if (DECLARATION_FILE_RE.test(relativePath) || !mightContainSpecifier(source, specifiers)) {
    return false;
  }
  if (relativePath.endsWith('.vue')) {
    try {
      const analysis = analyzeVueSfc(source, relativePath);
      for (const block of analysis.scripts) {
        if (
          hasRuntimeModuleImportInScript(`${relativePath}.${block.lang}`, block.content, specifiers)
        ) {
          return true;
        }
      }
      return false;
    } catch {
      const withoutComments = source.replace(HTML_COMMENT_RE, '');
      for (const match of withoutComments.matchAll(VUE_SCRIPT_BLOCK_RE)) {
        const attrs = match[1] ?? '';
        const script = match[2] ?? '';
        const langMatch = SCRIPT_LANG_RE.exec(attrs);
        const lang = (langMatch?.[1] ?? langMatch?.[2] ?? langMatch?.[3] ?? 'js').toLowerCase();
        const ext = lang === 'ts' || lang === 'tsx' || lang === 'jsx' ? lang : 'js';
        if (hasRuntimeModuleImportInScript(`${relativePath}.${ext}`, script, specifiers)) {
          return true;
        }
      }
      return false;
    }
  }
  return hasRuntimeModuleImportInScript(relativePath, source, specifiers);
}
