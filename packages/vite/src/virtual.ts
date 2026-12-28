/**
 * Virtual module ids (`spec/spec.md` §10.2). The `\0` prefix is Vite's
 * convention for ids no other plugin may resolve; our namespace is distinct
 * from plugin-vue's `?vue&type=…` requests and from Vize's ids.
 */

import { dirname, posix, resolve } from 'node:path';

/** The dev-only manifest module the client can import. */
export const MANIFEST_VIRTUAL_ID = 'virtual:flamme/manifest';

/** The resolved id of {@link MANIFEST_VIRTUAL_ID}. */
export const MANIFEST_RESOLVED_ID = '\0flamme:manifest';

/** Virtual runtime metadata module (`cacheKeys`, `defaultKeys`, `scalars`, `snapshotScope`). */
export const RUNTIME_VIRTUAL_ID = 'virtual:flamme/runtime';

/** The resolved id of {@link RUNTIME_VIRTUAL_ID} (`.ts` suffix lets Vite strip TS syntax). */
export const RUNTIME_RESOLVED_ID = '\0flamme:runtime.ts';

/** Public virtual routes table (`routes`, `pages`, `createFlammeRouter`). */
export const PUBLIC_ROUTES_VIRTUAL_ID = 'virtual:flamme/routes';

/** The resolved id of {@link PUBLIC_ROUTES_VIRTUAL_ID}. */
export const PUBLIC_ROUTES_RESOLVED_ID = '\0flamme:routes.ts';

/** Prefix for every in-memory generated module served directly from `PluginState.emittedFiles`. */
export const MEMORY_PREFIX = '\0flamme:mem:';

/** Builds the virtual module id for a path relative to `runtimeDir` (e.g. `artifacts/Info.ts`). */
export function toMemoryId(relativePath: string): string {
  return `${MEMORY_PREFIX}${relativePath}`;
}

/** Extracts the `runtimeDir`-relative path from a virtual memory id, or `undefined`. */
export function fromMemoryId(id: string): string | undefined {
  return id.startsWith(MEMORY_PREFIX) ? id.slice(MEMORY_PREFIX.length) : undefined;
}

/** Looks up a candidate specifier against an in-memory emitted file table. */
function matchEmittedPath(
  candidate: string,
  emittedFiles: ReadonlyMap<string, string>,
): string | undefined {
  const normalized = candidate.replace(/^\/+/, '');
  if (emittedFiles.has(normalized)) {
    return normalized;
  }
  const withoutJs = normalized.endsWith('.js')
    ? `${normalized.slice(0, -3)}.ts`
    : normalized.endsWith('.mjs')
      ? `${normalized.slice(0, -4)}.ts`
      : undefined;
  if (withoutJs !== undefined && emittedFiles.has(withoutJs)) {
    return withoutJs;
  }
  if (emittedFiles.has(`${normalized}.ts`)) {
    return `${normalized}.ts`;
  }
  if (emittedFiles.has(`${normalized}/index.ts`)) {
    return `${normalized}/index.ts`;
  }
  return undefined;
}

/**
 * Extracts the subpath relative to `$flamme` or any known `runtimeDir` prefix (stripping query
 * strings), returning `''` for the root barrel and `undefined` when `specifier` does not match.
 */
export function flammeRuntimeSubpath(
  specifier: string,
  runtimeDirs: readonly string[],
): string | undefined {
  const cleanSpec = splitId(specifier).file;
  if (cleanSpec === '$flamme' || cleanSpec === '$flamme/') {
    return '';
  }
  if (cleanSpec.startsWith('$flamme/')) {
    return cleanSpec.slice('$flamme/'.length);
  }
  const normalizedSpec = cleanSpec.replaceAll('\\', '/').replace(/\/+$/u, '');
  for (const dir of runtimeDirs) {
    const normalizedRoot = resolve(dir).replaceAll('\\', '/').replace(/\/+$/u, '');
    if (normalizedSpec === normalizedRoot) {
      return '';
    }
    if (normalizedSpec.startsWith(`${normalizedRoot}/`)) {
      return normalizedSpec.slice(normalizedRoot.length + 1);
    }
  }
  return undefined;
}

/**
 * Resolves `$flamme/...` and relative imports originating from an in-memory virtual module.
 *
 * Relative imports that stay inside the virtual tree resolve to `\0flamme:mem:...`; relative
 * imports that escape the virtual tree (such as `../src/pages/index.vue` inside `routes.ts`)
 * resolve to their real filesystem path against `runtimeDir`.
 */
export function resolveMemorySpecifier(
  specifier: string,
  importer: string | undefined,
  runtimeDir: string | undefined,
  emittedFiles: ReadonlyMap<string, string>,
  extraRuntimeDirs: readonly string[] = [],
): string | null {
  const runtimeDirs =
    runtimeDir === undefined ? extraRuntimeDirs : [runtimeDir, ...extraRuntimeDirs];
  const subpath = flammeRuntimeSubpath(specifier, runtimeDirs);
  if (subpath !== undefined) {
    const found = matchEmittedPath(subpath.length === 0 ? 'index.ts' : subpath, emittedFiles);
    return found === undefined ? null : toMemoryId(found);
  }
  if (importer === undefined || !specifier.startsWith('.')) {
    return null;
  }
  const importerRel =
    importer === RUNTIME_RESOLVED_ID
      ? 'runtime/index.ts'
      : importer === PUBLIC_ROUTES_RESOLVED_ID
        ? 'routes.ts'
        : importer === ROUTES_RESOLVED_ID
          ? 'auto-routes.ts'
          : fromMemoryId(importer);
  if (importerRel === undefined) {
    return null;
  }
  const baseDir = posix.dirname(importerRel);
  const joined = posix.normalize(baseDir === '.' ? specifier : `${baseDir}/${specifier}`);
  if (!joined.startsWith('..')) {
    const found = matchEmittedPath(joined, emittedFiles);
    if (found !== undefined) {
      return toMemoryId(found);
    }
  }
  if (runtimeDir !== undefined) {
    const importerAbsDir = dirname(resolve(runtimeDir, importerRel));
    return resolve(importerAbsDir, specifier);
  }
  return null;
}

/**
 * The virtual module `@flamme-graphql/router/auto` imports to install the generated route table.
 *
 * The router package cannot statically import a file that does not exist until codegen has run, so
 * `@flamme-graphql/router`'s `auto-shim-import` module holds a **literal** dynamic import of this specifier
 * and our `resolveId`/`load` answer it. The literal matters: a specifier held in a variable reaches
 * the browser bundle unresolved. The same module is also written to disk as
 * `<runtimeDir>/auto-routes.ts`, so the generated tree stays inspectable.
 */
export const ROUTES_VIRTUAL_ID = '$flamme/auto-routes';

/** The resolved id of {@link ROUTES_VIRTUAL_ID}. */
export const ROUTES_RESOLVED_ID = '\0flamme:auto-routes';

/** Splits an id into its path and its query string. */
export function splitId(id: string): { readonly file: string; readonly query: string | undefined } {
  const at = id.indexOf('?');
  return at === -1
    ? { file: id, query: undefined }
    : { file: id.slice(0, at), query: id.slice(at + 1) };
}

/**
 * The `.vue` file behind Vize's compiled-module id, or `undefined` for any other
 * id (`research/vize.md` §D/§E.2: `<abs>.vue.ts?vue&vize`, the module id the
 * Vize Vite plugin serves a compiled SFC under). The whole secondary strategy
 * keys off this one shape and nothing else about Vize, so a Vize that serves the
 * SFC under its own path, or no Vize at all, leaves this `undefined`.
 *
 * The `?vue&vize` query is matched as parameters, so an extra flag on the same
 * request still resolves; a plain `Foo.vue.ts` module never carries it.
 */
export function vizeCompiledFile(id: string): string | undefined {
  const { file, query } = splitId(id);
  if (query === undefined || !file.endsWith('.vue.ts')) {
    return undefined;
  }
  const params = new URLSearchParams(query);
  if (!params.has('vue') || !params.has('vize')) {
    return undefined;
  }
  return file.slice(0, -'.ts'.length);
}
