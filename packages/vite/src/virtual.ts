/**
 * Virtual module ids (`spec/spec.md` §10.2, §10.3 step 2). The `\0` prefix is
 * Vite's convention for ids no other plugin may resolve; our namespace is
 * distinct from plugin-vue's `?vue&type=…` requests and from Vize's ids.
 */

/** Namespace of the `<gql>`-block re-export modules. */
export const BLOCK_VIRTUAL_PREFIX = '\0flamme:block:';

/** The dev-only manifest module the client can import. */
export const MANIFEST_VIRTUAL_ID = 'virtual:flamme/manifest';

/** The resolved id of {@link MANIFEST_VIRTUAL_ID}. */
export const MANIFEST_RESOLVED_ID = '\0flamme:manifest';

/**
 * The virtual module `@flamme/router/auto` imports to install the generated route table.
 *
 * The router package cannot statically import a file that does not exist until codegen has run, so
 * it imports this specifier dynamically (`/* @vite-ignore *\/`) and our `resolveId`/`load` answer
 * it. The same module is also written to disk as `<runtimeDir>/auto-routes.ts`, so the generated
 * tree stays inspectable.
 */
export const ROUTES_VIRTUAL_ID = '$flamme/auto-routes';

/** The resolved id of {@link ROUTES_VIRTUAL_ID}. */
export const ROUTES_RESOLVED_ID = '\0flamme:auto-routes';

/** Suffix marking a virtual id whose index is plugin-vue's global block position. */
const GLOBAL_SUFFIX = '&global';

/** Suffix marking a virtual id whose file is a `<gql src="…">` target. */
const SRC_SUFFIX = '&src';

/** Splits an id into its path and its query string. */
export function splitId(id: string): { readonly file: string; readonly query: string | undefined } {
  const at = id.indexOf('?');
  return at === -1 ? { file: id, query: undefined } : { file: id.slice(0, at), query: id.slice(at + 1) };
}

/** The module id the transform appends for one inline `<gql>` block. */
export function blockRequestId(file: string, index: number): string {
  return `${file}?vue&type=gql&index=${index}`;
}

/**
 * The module id the transform appends for one `<gql src="…">` block: the same
 * shape `@vitejs/plugin-vue` emits for a `src` block, pointed at the target
 * document, so one serving path answers both producers (review §1.3 F1).
 */
export function srcBlockRequestId(target: string, index: number): string {
  return `${blockRequestId(target, index)}${SRC_SUFFIX}=true`;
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

/** One parsed `?vue&type=gql` sub-request. */
export interface BlockRequest {
  /** The SFC, or the `src` target for a `src` request. */
  readonly file: string;
  /** The block index, in the numbering {@link BlockRequest.global} selects. */
  readonly index: number;
  /**
   * `true` when `index` is plugin-vue's position in `descriptor.customBlocks`
   * (global across block types). plugin-vue always appends `&lang.<lang>`, so
   * its requests are recognizable; our own rewrite emits no `lang` and uses the
   * per-type index of spec §4.3.
   */
  readonly global: boolean;
  /** `true` for `<gql src="…">`: `file` is the target document, not an SFC. */
  readonly src: boolean;
}

/** A decoded {@link blockVirtualId}. */
export interface BlockVirtualId {
  /** The SFC, or the `src` target for a `src` request. */
  readonly file: string;
  /** The block index, in the numbering {@link BlockVirtualId.global} selects. */
  readonly index: number;
  /** `true` when `index` is plugin-vue's global custom-block position. */
  readonly global: boolean;
  /** `true` when `file` is a `<gql src="…">` target. */
  readonly src: boolean;
}

/** The resolved module id our `resolveId` returns for one `<gql>` block. */
export function blockVirtualId(
  file: string,
  index: number,
  flags: { readonly global?: boolean; readonly src?: boolean } = {},
): string {
  return `${BLOCK_VIRTUAL_PREFIX}${file}&index=${index}${
    flags.global === true ? GLOBAL_SUFFIX : ''
  }${flags.src === true ? SRC_SUFFIX : ''}`;
}

/** Reads back a {@link blockVirtualId}, or `undefined` for any other id. */
export function parseBlockVirtualId(id: string): BlockVirtualId | undefined {
  if (!id.startsWith(BLOCK_VIRTUAL_PREFIX)) {
    return undefined;
  }
  let rest = id.slice(BLOCK_VIRTUAL_PREFIX.length);
  const src = rest.endsWith(SRC_SUFFIX);
  if (src) {
    rest = rest.slice(0, -SRC_SUFFIX.length);
  }
  const global = rest.endsWith(GLOBAL_SUFFIX);
  if (global) {
    rest = rest.slice(0, -GLOBAL_SUFFIX.length);
  }
  const match = /^(?<file>.+)&index=(?<index>\d+)$/.exec(rest);
  const file = match?.groups?.['file'];
  const index = match?.groups?.['index'];
  if (file === undefined || index === undefined) {
    return undefined;
  }
  return { file, index: Number(index), global, src };
}

/**
 * Matches `<file>.vue?vue&type=gql&index=n` by its **query parameters**, never
 * by the whole string: `@vitejs/plugin-vue` appends `&lang.gql` and, for a
 * `src` block, `&src=true` (`research/verification-findings.md` §3).
 */
export function parseBlockRequest(id: string): BlockRequest | undefined {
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
  return {
    file,
    index: Number(index),
    global: hasLangMarker(params),
    src: params.has('src'),
  };
}

/**
 * `true` when the query carries plugin-vue's language marker. plugin-vue always
 * appends it for a custom block, as the **key-only** parameter `&lang.gql` (or
 * `&lang.<the block's lang attribute>`), so `URLSearchParams.get('lang')` is
 * empty and the check has to look at the keys.
 */
function hasLangMarker(params: URLSearchParams): boolean {
  for (const key of params.keys()) {
    if (key === 'lang' || key.startsWith('lang.')) {
      return true;
    }
  }
  return false;
}
