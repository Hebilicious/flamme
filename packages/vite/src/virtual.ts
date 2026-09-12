/**
 * Virtual module ids (`spec/spec.md` §10.2, §10.3 step 2). The `\0` prefix is
 * Vite's convention for ids no other plugin may resolve; our namespace is
 * distinct from plugin-vue's `?vue&type=…` requests and from Vize's ids.
 */

/** Namespace of the `<gql>`-block re-export modules. */
export const BLOCK_VIRTUAL_PREFIX = '\0houdini-vue:block:';

/** The dev-only manifest module the client can import. */
export const MANIFEST_VIRTUAL_ID = 'virtual:houdini-vue/manifest';

/** The resolved id of {@link MANIFEST_VIRTUAL_ID}. */
export const MANIFEST_RESOLVED_ID = '\0houdini-vue:manifest';

/** Splits an id into its path and its query string. */
export function splitId(id: string): { readonly file: string; readonly query: string | undefined } {
  const at = id.indexOf('?');
  return at === -1 ? { file: id, query: undefined } : { file: id.slice(0, at), query: id.slice(at + 1) };
}

/** The module id the transform appends for one `<gql>` block. */
export function blockRequestId(file: string, index: number): string {
  return `${file}?vue&type=gql&index=${index}`;
}

/** The resolved module id our `resolveId` returns for one `<gql>` block. */
export function blockVirtualId(file: string, index: number): string {
  return `${BLOCK_VIRTUAL_PREFIX}${file}&index=${index}`;
}

/** Reads back a {@link blockVirtualId}, or `undefined` for any other id. */
export function parseBlockVirtualId(
  id: string,
): { readonly file: string; readonly index: number } | undefined {
  if (!id.startsWith(BLOCK_VIRTUAL_PREFIX)) {
    return undefined;
  }
  const match = /^(?<file>.+)&index=(?<index>\d+)$/.exec(id.slice(BLOCK_VIRTUAL_PREFIX.length));
  const file = match?.groups?.['file'];
  const index = match?.groups?.['index'];
  if (file === undefined || index === undefined) {
    return undefined;
  }
  return { file, index: Number(index) };
}

/**
 * Matches `<file>.vue?vue&type=gql&index=n` by its **query parameters**, never
 * by the whole string: `@vitejs/plugin-vue` appends `&lang.gql`
 * (`research/verification-findings.md` §3).
 */
export function parseBlockRequest(
  id: string,
): { readonly file: string; readonly index: number } | undefined {
  const { file, query } = splitId(id);
  if (query === undefined || query.length === 0) {
    return undefined;
  }
  const params = new URLSearchParams(query);
  if (!params.has('vue') || params.get('type') !== 'gql') {
    return undefined;
  }
  const index = params.get('index');
  if (index === null || !/^\d+$/.test(index)) {
    return undefined;
  }
  return { file, index: Number(index) };
}
