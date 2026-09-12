/**
 * The SFC analyzer seam (`spec/spec.md` §10.3 step 1, §10.4). `@vizejs/native`
 * is an **optional peer**: it is reached through a guarded dynamic import and the
 * package builds and runs with Vize absent, in which case
 * `@vue/compiler-sfc` (through `@houdini-vue/core`) is the analyzer.
 */

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import {
  createVueAnalyzer,
  deriveBlockName,
  type SfcAnalysis,
  type SfcAnalyzer,
  type SfcCustomBlock,
  type SfcScriptBlock,
} from '@houdini-vue/core';

import { VizeSeamError } from './errors.js';

/** One custom block as `@vizejs/native` reports it. */
export interface VizeCustomBlock {
  /** The block tag name. */
  readonly blockType: string;
  /** The block content exactly as written. */
  readonly content: string;
  /** The block's attributes, as Vize reports them. */
  readonly attrs: readonly { readonly name: string; readonly value: string }[];
  /** Vize's own index for the block. */
  readonly index: number;
  /** The `src` attribute, when the content lives elsewhere. */
  readonly src?: string;
}

/** The only Vize native export this plugin consumes. */
export interface VizeNativeApi {
  /** Extracts every custom block of one SFC. */
  extractSfcCustomBlocks(source: string, filename: string): readonly VizeCustomBlock[];
}

/** A module loader, injectable so the "Vize absent" path is testable. */
export type ModuleLoader = (specifier: string) => Promise<unknown>;

/** The specifier `@vizejs/native` is imported under. */
export const VIZE_NATIVE_SPECIFIER = '@vizejs/native';

/** The default loader: a real dynamic import, resolved at call time. */
const defaultLoader: ModuleLoader = (specifier) => import(specifier);

/** Normalizes Vize's `[{name, value}]` attributes into the shared record shape. */
function normalizeAttrs(
  attrs: readonly { readonly name: string; readonly value: string }[],
): Record<string, string | true> {
  const normalized: Record<string, string | true> = {};
  for (const attr of attrs) {
    normalized[attr.name] = attr.value === '' ? true : attr.value;
  }
  return normalized;
}

/** Normalizes one raw NAPI block, dropping entries that do not match the shape. */
function normalizeBlock(entry: unknown): VizeCustomBlock | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const blockType: unknown = Reflect.get(entry, 'blockType');
  const content: unknown = Reflect.get(entry, 'content');
  if (typeof blockType !== 'string' || typeof content !== 'string') {
    return undefined;
  }
  const rawIndex: unknown = Reflect.get(entry, 'index');
  const rawAttrs: unknown = Reflect.get(entry, 'attrs');
  const rawSrc: unknown = Reflect.get(entry, 'src');
  const attrs: { name: string; value: string }[] = [];
  if (Array.isArray(rawAttrs)) {
    for (const attr of rawAttrs) {
      if (typeof attr !== 'object' || attr === null) {
        continue;
      }
      const name: unknown = Reflect.get(attr, 'name');
      const value: unknown = Reflect.get(attr, 'value');
      if (typeof name === 'string' && typeof value === 'string') {
        attrs.push({ name, value });
      }
    }
  }
  return {
    blockType,
    content,
    attrs,
    index: typeof rawIndex === 'number' ? rawIndex : 0,
    ...(typeof rawSrc === 'string' ? { src: rawSrc } : {}),
  };
}

/** Turns a loaded module namespace into the Vize API, or `undefined`. */
export function asVizeNativeApi(module: unknown): VizeNativeApi | undefined {
  if (typeof module !== 'object' || module === null) {
    return undefined;
  }
  const extract: unknown = Reflect.get(module, 'extractSfcCustomBlocks');
  if (typeof extract !== 'function') {
    return undefined;
  }
  return {
    extractSfcCustomBlocks: (source, filename) => {
      const raw: unknown = Reflect.apply(extract, module, [source, filename]);
      if (!Array.isArray(raw)) {
        return [];
      }
      const blocks: VizeCustomBlock[] = [];
      for (const entry of raw) {
        const block = normalizeBlock(entry);
        if (block !== undefined) {
          blocks.push(block);
        }
      }
      return blocks;
    },
  };
}

/**
 * Loads `@vizejs/native`, returning `undefined` when it is absent or does not
 * expose `extractSfcCustomBlocks`. Never throws: optional peers come and go.
 */
export async function loadVizeNative(loader: ModuleLoader = defaultLoader): Promise<VizeNativeApi | undefined> {
  try {
    return asVizeNativeApi(await loader(VIZE_NATIVE_SPECIFIER));
  } catch {
    return undefined;
  }
}

/** Resolves the entry file of an installed package. */
export type EntryResolver = (specifier: string) => string;

/** The default entry resolver: Node's own resolution from this module. */
const defaultEntryResolver: EntryResolver = (specifier) =>
  createRequire(import.meta.url).resolve(specifier);

/** The installed `@vizejs/native` version, read from its `package.json`. */
export async function readVizeVersion(
  resolveEntry: EntryResolver = defaultEntryResolver,
): Promise<string | undefined> {
  try {
    const entry = resolveEntry(VIZE_NATIVE_SPECIFIER);
    const text = await readFile(join(dirname(entry), 'package.json'), 'utf8');
    const parsed: unknown = JSON.parse(text);
    const version: unknown =
      typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'version') : undefined;
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Recovers `<script>`/`<script setup>` blocks, with `innerLoc`-style offsets,
 * from the source text. Vize's `parseSfc` returns script contents without
 * offsets, so the offsets are derived here; the `content` slice is the same
 * `source.slice(offset, offset + content.length)` basis §4.3 step 2 mandates.
 */
export function scriptBlocks(source: string): readonly SfcScriptBlock[] {
  const blocks: SfcScriptBlock[] = [];
  const pattern = /<script\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const attributes = match[1] ?? '';
    const contentStart = match.index + match[0].length;
    const close = source.indexOf('</script>', contentStart);
    if (close === -1) {
      continue;
    }
    const attrs: Record<string, string | true> = {};
    const attributePattern = /([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let attribute: RegExpExecArray | null;
    while ((attribute = attributePattern.exec(attributes)) !== null) {
      const name = attribute[1];
      if (name === undefined) {
        continue;
      }
      const value = attribute[2] ?? attribute[3] ?? attribute[4];
      attrs[name] = value === undefined ? true : value;
    }
    const lang = attrs['lang'];
    blocks.push({
      kind: attrs['setup'] === undefined ? 'script' : 'setup',
      content: source.slice(contentStart, close),
      offset: contentStart,
      lang: lang === 'ts' || lang === 'tsx' || lang === 'js' || lang === 'jsx' ? lang : 'js',
      attrs,
      ...(typeof attrs['src'] === 'string' ? { src: attrs['src'] } : {}),
    });
  }
  return [...blocks].toSorted((a, b) => (a.kind === b.kind ? a.offset - b.offset : a.kind === 'setup' ? -1 : 1));
}

/**
 * The Vize backend of the analyzer seam: `extractSfcCustomBlocks` for `<gql>`
 * blocks, the shared base for `name`/`index`, and the source text for offsets.
 * Nothing here depends on Vize's module ids or resolver behaviour.
 */
export function createVizeAnalyzer(api: VizeNativeApi): SfcAnalyzer {
  return {
    name: 'vize',
    analyze(source, filename): SfcAnalysis {
      const rawBlocks = api.extractSfcCustomBlocks(source, filename);
      const customBlocks: SfcCustomBlock[] = [];
      const counts = new Map<string, number>();
      let cursor = 0;
      for (const block of rawBlocks) {
        const attrs = normalizeAttrs(block.attrs);
        const at = block.content.length === 0 ? cursor : source.indexOf(block.content, cursor);
        const offset = at === -1 ? cursor : at;
        cursor = offset + block.content.length;
        const index = counts.get(block.blockType) ?? 0;
        counts.set(block.blockType, index + 1);
        const derived =
          block.blockType === 'gql' ? deriveBlockName(block.content, attrs) : undefined;
        const src = block.src ?? (typeof attrs['src'] === 'string' ? attrs['src'] : undefined);
        customBlocks.push({
          type: block.blockType,
          content: block.content,
          offset,
          index,
          attrs,
          name: derived?.name,
          ...(src === undefined ? {} : { src }),
        });
      }
      return { scripts: scriptBlocks(source), customBlocks };
    },
  };
}

/** Why an analyzer was chosen; reported once per Vite server. */
export type AnalyzerReason =
  | 'forced-vize'
  | 'forced-vue-compiler'
  | 'vize-installed'
  | 'vize-not-installed'
  | 'vize-not-in-plugin-list'
  | 'vize-load-failed';

/** The analyzer choice plus the metadata the seam guard reports. */
export interface AnalyzerChoice {
  /** The selected backend. */
  readonly analyzer: SfcAnalyzer;
  /** The installed Vize version, when Vize supplied the analyzer. */
  readonly vizeVersion: string | undefined;
  /** Why this backend was selected. */
  readonly reason: AnalyzerReason;
}

/** Options for {@link selectAnalyzer}. */
export interface SelectAnalyzerOptions {
  /** The `sfc` plugin option. */
  readonly sfc?: 'auto' | 'vize' | 'vue-compiler';
  /** Whether a Vize plugin appears in the resolved plugin list. */
  readonly hasVizePlugin: boolean;
  /** Injectable module loader, for the Vize-absent tests. */
  readonly loader?: ModuleLoader;
  /** Injectable version reader, for the Vize-absent tests. */
  readonly versionLoader?: () => Promise<string | undefined>;
}

/**
 * Picks the SFC analyzer: Vize when it is installed *and* `vize()` is in the
 * plugin list, otherwise `@vue/compiler-sfc`; `sfc: 'vize'` fails loudly when
 * Vize cannot be loaded.
 */
export async function selectAnalyzer(options: SelectAnalyzerOptions): Promise<AnalyzerChoice> {
  const sfc = options.sfc ?? 'auto';
  if (sfc === 'vue-compiler') {
    return { analyzer: createVueAnalyzer(), vizeVersion: undefined, reason: 'forced-vue-compiler' };
  }
  const version = options.versionLoader ?? (() => readVizeVersion());
  if (sfc === 'auto' && !options.hasVizePlugin) {
    return {
      analyzer: createVueAnalyzer(),
      vizeVersion: undefined,
      reason: 'vize-not-in-plugin-list',
    };
  }
  const api = await loadVizeNative(options.loader);
  if (api === undefined) {
    if (sfc === 'vize') {
      throw new VizeSeamError(
        `${VIZE_NATIVE_SPECIFIER} could not be loaded but sfc: 'vize' was requested.`,
        { hint: `Install ${VIZE_NATIVE_SPECIFIER} or set sfc: 'auto'.` },
      );
    }
    return { analyzer: createVueAnalyzer(), vizeVersion: undefined, reason: 'vize-load-failed' };
  }
  return {
    analyzer: createVizeAnalyzer(api),
    vizeVersion: await version(),
    reason: sfc === 'vize' ? 'forced-vize' : 'vize-installed',
  };
}

/** The plain `@vue/compiler-sfc` backend, re-exported for consumers. */
export { createVueAnalyzer };
