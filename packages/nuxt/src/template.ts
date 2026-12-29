/**
 * The `#build/flamme.mjs` template: what the runtime plugin needs from the build.
 *
 * The plugin is shipped in this package and cannot import the app's generated tree by itself, so
 * the module writes this small module into Nuxt's build directory: the cache keys of every client
 * (from `$flamme`, or `$flamme/<client>` for a multi-client project), a side-effect import of the
 * page registry (`$flamme/routes`, which registers every page's loaders by key), and the
 * Nuxt-specific options the module was given.
 */

import type { NuxtLocalOptions } from './module.js';

/** The key the cache is written under in `nuxtApp.payload`. */
export const PAYLOAD_KEY = 'flamme';

/** What {@link clientTemplate} renders. */
export interface ClientTemplateInput {
  /** The client names of a multi-client project, or `undefined` for one schema. */
  readonly clients: readonly string[] | undefined;
  /** The request headers a server request forwards. */
  readonly forwardHeaders: readonly string[];
  /** Origins besides the app's own that also receive the forwarded headers. */
  readonly forwardHeadersTo: readonly string[];
  /** Whether `NuxtLink`'s prefetch warms the target page's reads. */
  readonly prefetchLinks: boolean;
  /** Whether the Flamme Vue DevTools inspector is enabled in dev builds. Default `true`. */
  readonly devtools?: boolean;
  /** Opt-in browser-only local-first persistence config (`flamme.local`). Default `false`. */
  readonly local?: boolean | NuxtLocalOptions;
}

/** Renders the `export const local = ...` expression for `#build/flamme.mjs`. */
function serializeLocalOption(local: boolean | NuxtLocalOptions | undefined): string {
  if (local === undefined || local === false) {
    return 'false';
  }
  if (local === true) {
    return '(name) => createLocalFirst(name === undefined ? {} : { key: `${DEFAULT_KEY}.${name}` })';
  }
  const serialized = JSON.stringify(
    {
      key: local.key,
      retry: local.retry,
      maxAttempts: local.maxAttempts,
      user: local.user,
      maxAge: local.maxAge,
      queryMaxAge: local.queryMaxAge,
      maxBytes: local.maxBytes,
    },
    (_key, value: unknown) =>
      typeof value === 'number' && !Number.isFinite(value) ? undefined : value,
  );
  const baseKey = local.key === undefined ? 'DEFAULT_KEY' : JSON.stringify(local.key);
  return `(name) => createLocalFirst({ ...(${serialized}), ...(name === undefined ? {} : { key: \`\${${baseKey}}.\${name}\` }) })`;
}

/** Renders `#build/flamme.mjs`. */
export function clientTemplate(input: ClientTemplateInput): string {
  const lines: string[] = [];
  if (input.local !== undefined && input.local !== false) {
    lines.push("import { createLocalFirst, DEFAULT_KEY } from '@flamme-graphql/local'");
  }
  if (input.clients === undefined) {
    lines.push("import { cacheKeys, cacheMerge, defaultKeys, schemaHash } from '$flamme'");
  } else {
    input.clients.forEach((name, index) => {
      lines.push(
        `import { cacheKeys as keys${String(index)}, cacheMerge as mergeTypes${String(index)}, defaultKeys as defaults${String(index)}, schemaHash as schemaHash${String(index)} } from ${JSON.stringify(`$flamme/${name}`)}`,
      );
    });
  }
  lines.push("import '$flamme/routes'", '');
  lines.push(`export const payloadKey = ${JSON.stringify(PAYLOAD_KEY)}`);
  lines.push(`export const forwardHeaders = ${JSON.stringify(input.forwardHeaders)}`);
  lines.push(`export const forwardHeadersTo = ${JSON.stringify(input.forwardHeadersTo)}`);
  lines.push(`export const prefetchLinks = ${JSON.stringify(input.prefetchLinks)}`);
  lines.push(`export const devtools = ${JSON.stringify(input.devtools ?? true)}`);
  lines.push(`export const local = ${serializeLocalOption(input.local)}`);
  if (input.clients === undefined) {
    lines.push(
      'export const clients = [{ name: undefined, keys: cacheKeys, mergeTypes: cacheMerge, defaultKeys, schemaHash }]',
    );
  } else {
    const entries = input.clients.map(
      (name, index) =>
        `{ name: ${JSON.stringify(name)}, keys: keys${String(index)}, mergeTypes: mergeTypes${String(index)}, defaultKeys: defaults${String(index)}, schemaHash: schemaHash${String(index)} }`,
    );
    lines.push(`export const clients = [${entries.join(', ')}]`);
  }
  lines.push('');
  return lines.join('\n');
}
