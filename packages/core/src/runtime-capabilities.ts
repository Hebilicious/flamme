/**
 * Compiler-detected project runtime capability flags (`FLM-316`).
 *
 * Parses the `runtimeCapabilities` manifest emitted into `.flamme/runtime/index.ts` and merges
 * per-client manifests in multi-client projects so bundlers can fold unused `FLAMME_CAP_*`
 * branches in browser production builds without manual user configuration.
 */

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
