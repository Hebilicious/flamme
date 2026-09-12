/**
 * The step-5 rewrite (`spec/spec.md` §4.3 step 5, §10.2): replace `graphql()`
 * tags and `.gql` import specifiers with artifact imports, splice every script
 * block of a `.vue` back in one pass, append `<gql>`-block imports and return a
 * sourcemap that stays correct after the document (the generated side *and* the
 * original side are shifted by MagicString, which is the bug §4.3 step 5.4
 * records).
 */

import { dirname, resolve } from 'node:path';

import { analyzeVueSfc, type DocumentSurface, type SfcAnalysis, type SfcCustomBlock } from '@houdini-vue/core';
import { MagicString, type SourceMap } from 'magic-string';

import { artifactSpecifier, documentNameOf, type ArtifactIndex } from './indexes.js';
import { scanBlock, type BlockScan, type DocumentRange } from './scan.js';
import { blockRequestId, srcBlockRequestId } from './virtual.js';

/** One document the rewrite bound in the file. */
export interface RewriteDocument {
  /** The document name the artifact is imported under. */
  readonly name: string;
  /** The local identifier the tag now resolves to. */
  readonly local: string;
  /** Which surface it came from. */
  readonly surface: DocumentSurface;
  /** `<gql>` block index, for the `gql-block` surface only. */
  readonly blockIndex: number | undefined;
}

/** One `<gql>` block the rewrite saw, whether or not it produced a document. */
export interface RewriteBlock {
  /** The block's per-type index, which is the request index. */
  readonly index: number;
  /** The document name, `undefined` for an empty or unparsable block. */
  readonly name: string | undefined;
  /** `true` when the block is only whitespace, so dropping it is not a loss. */
  readonly empty: boolean;
}

/** What one rewrite pass produced. */
export interface RewriteResult {
  /** The rewritten file text; identical to the input when nothing matched. */
  readonly code: string;
  /** `false` when no document, import or block was rewritten. */
  readonly changed: boolean;
  /** Every document the file now references. */
  readonly documents: readonly RewriteDocument[];
  /** Every `<gql>` block of the file, in source order. */
  readonly blocks: readonly RewriteBlock[];
  /** The sourcemap, or `undefined` when nothing changed. */
  readonly map: SourceMap | undefined;
}

/** The artifact import one `<gql>` block needs. */
export interface BlockImport {
  /** The document name the artifact is imported under. */
  readonly name: string;
  /** The module id the block's artifact is re-exported from. */
  readonly specifier: string;
}

/**
 * Resolves one `<gql>` block to its artifact import (§4.3, §10.3 step 2): an
 * inline block is served by its own `?vue&type=gql&index=n` request, while a
 * `<gql src="…">` block is served by the **target document's** `&src=true`
 * request, which is the shape `@vitejs/plugin-vue` emits for such a block too
 * (`research/review-slice25-adversarial.md` §1.3 F1). `undefined` when no
 * artifact matches the block.
 */
export function blockRequestFor(
  file: string,
  block: SfcCustomBlock,
  index: ArtifactIndex,
): BlockImport | undefined {
  const target = block.src === undefined ? undefined : resolve(dirname(file), block.src);
  const record =
    (block.name === undefined ? undefined : index.byName(block.name)) ??
    (target === undefined ? undefined : index.byFile(target));
  const name = record?.name ?? block.name ?? documentNameOf(block.content);
  if (name === undefined || index.byName(name) === undefined) {
    return undefined;
  }
  return {
    name,
    specifier:
      target === undefined
        ? blockRequestId(file, block.index)
        : srcBlockRequestId(target, block.index),
  };
}

/** A `<script>`/`<script setup>` block of a `.vue` file, normalized. */
interface WorkBlock {
  readonly offset: number;
  readonly content: string;
  readonly lang: 'js' | 'jsx' | 'ts' | 'tsx';
  readonly scan: BlockScan;
}

/** Options for {@link rewriteFile}. */
export interface RewriteOptions {
  /** Absolute path of the file being rewritten. */
  readonly filename: string;
  /** Project-relative posix path, for diagnostics. */
  readonly relativePath: string;
  /** The artifacts the last codegen run produced. */
  readonly index: ArtifactIndex;
  /** The SFC analyzer; defaults to `@vue/compiler-sfc` through core. */
  readonly analyze?: (source: string, filename: string) => SfcAnalysis;
}

/** The script language a file extension implies. */
function langOf(filename: string): 'js' | 'jsx' | 'ts' | 'tsx' {
  if (filename.endsWith('.tsx')) {
    return 'tsx';
  }
  if (filename.endsWith('.ts') || filename.endsWith('.mts') || filename.endsWith('.cts')) {
    return 'ts';
  }
  return 'jsx';
}

/** Local bindings of value imports from `$houdini-vue` (imported name → local). */
function bindingsFromImports(text: string): Map<string, string> {
  const bindings = new Map<string, string>();
  const statements = /\bimport\s+(?!type\b)([^'"]*?)\s+from\s*(['"])([^'"]+)\2/g;
  for (const match of text.matchAll(statements)) {
    const clause = (match[1] ?? '').trim();
    if (match[3] !== '$houdini-vue' || !clause.startsWith('{')) {
      continue;
    }
    for (const item of clause.slice(1, clause.lastIndexOf('}')).split(',')) {
      const parts = item.split(/\s+as\s+/);
      const imported = parts[0]?.trim();
      const local = (parts[1] ?? parts[0])?.trim();
      if (imported !== undefined && imported.length > 0 && local !== undefined && local.length > 0) {
        bindings.set(imported, local);
      }
    }
  }
  return bindings;
}

/** Every identifier in `text`, ignoring the blanked document spans. */
function usedIdentifiers(text: string): Set<string> {
  const used = new Set<string>();
  for (const match of text.matchAll(/[A-Za-z_$][\w$]*/g)) {
    used.add(match[0]);
  }
  return used;
}

/** Replaces every range with spaces of the same length. */
function blankRanges(source: string, ranges: readonly DocumentRange[]): string {
  if (ranges.length === 0) {
    return source;
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const range of [...ranges].toSorted((a, b) => a.start - b.start)) {
    parts.push(source.slice(cursor, range.start), ' '.repeat(range.end - range.start));
    cursor = range.end;
  }
  parts.push(source.slice(cursor));
  return parts.join('');
}

/** Plans the imports a file needs, reusing existing bindings and aliasing collisions. */
function planImports(args: {
  readonly needed: readonly { readonly name: string; readonly specifier: string }[];
  readonly bindings: ReadonlyMap<string, string>;
  readonly used: ReadonlySet<string>;
}): { readonly imports: readonly { readonly local: string; readonly specifier: string }[]; readonly locals: ReadonlyMap<string, string> } {
  const used = new Set(args.used);
  const locals = new Map<string, string>();
  const imports: { local: string; specifier: string }[] = [];
  for (const entry of args.needed) {
    if (locals.has(entry.name)) {
      continue;
    }
    const existing = args.bindings.get(entry.name);
    if (existing !== undefined) {
      locals.set(entry.name, existing);
      continue;
    }
    let local = entry.name;
    if (used.has(local)) {
      local = `${entry.name}$artifact`;
      while (used.has(local)) {
        local = `${local}$`;
      }
    }
    used.add(local);
    locals.set(entry.name, local);
    imports.push({ local, specifier: entry.specifier });
  }
  return { imports, locals };
}

/**
 * Rewrites every document surface of one file: `graphql()` tags and calls,
 * `.gql` import specifiers and `<gql>` blocks.
 */
export function rewriteFile(source: string, options: RewriteOptions): RewriteResult {
  const isVue = options.filename.endsWith('.vue');
  const analyze = options.analyze ?? analyzeVueSfc;
  const analysis = isVue ? analyze(source, options.filename) : undefined;

  const blocks: WorkBlock[] = [];
  const scripts = analysis?.scripts.filter((block) => block.src === undefined) ?? [];
  if (isVue) {
    for (const block of scripts) {
      blocks.push({
        offset: block.offset,
        content: block.content,
        lang: block.lang,
        scan: scanBlock({
          code: block.content,
          file: options.filename,
          relativePath: options.relativePath,
          offset: block.offset,
          source,
          lang: block.lang,
        }),
      });
    }
  } else {
    const lang = langOf(options.filename);
    blocks.push({
      offset: 0,
      content: source,
      lang,
      scan: scanBlock({
        code: source,
        file: options.filename,
        relativePath: options.relativePath,
        offset: 0,
        source,
        lang,
      }),
    });
  }

  const gqlBlocks = (analysis?.customBlocks ?? []).filter((block) => block.type === 'gql');
  const blanked = blankRanges(source, [
    ...blocks.flatMap((block) => block.scan.ranges),
    ...gqlBlocks.map((block) => ({
      start: block.offset,
      end: block.offset + block.content.length,
      text: block.content,
      kind: 'tag' as const,
      form: 'template' as const,
    })),
  ]);

  const bindings = bindingsFromImports(blocks.map((block) => block.content).join('\n'));
  const magenta = new MagicString(source);
  const documents: RewriteDocument[] = [];
  const needed: { name: string; specifier: string }[] = [];

  // Surfaces 1 and 2: `graphql()` tags/calls and `.gql` imports in script blocks.
  for (const block of blocks) {
    for (const range of block.scan.ranges) {
      const name = documentNameOf(range.text);
      const record = name === undefined ? undefined : options.index.byName(name);
      if (name === undefined || record === undefined) {
        continue;
      }
      documents.push({
        name,
        local: name,
        surface: isVue ? 'script' : 'tag',
        blockIndex: undefined,
      });
      needed.push({ name, specifier: artifactSpecifier(record) });
    }
    for (const entry of block.scan.imports) {
      const record = entry.resolved === undefined ? undefined : options.index.byFile(entry.resolved);
      if (record === undefined) {
        continue;
      }
      magenta.update(entry.start, entry.end, artifactSpecifier(record));
      documents.push({
        name: record.name,
        local: record.name,
        surface: 'file',
        blockIndex: undefined,
      });
    }
  }

  // Surface 3: `<gql>` blocks, served as their own modules (§10.3 step 2).
  for (const block of gqlBlocks) {
    const request = blockRequestFor(options.filename, block, options.index);
    if (request === undefined) {
      continue;
    }
    documents.push({
      name: request.name,
      local: request.name,
      surface: 'gql-block',
      blockIndex: block.index,
    });
    needed.push({ name: request.name, specifier: request.specifier });
  }

  const plan = planImports({
    needed,
    bindings,
    used: usedIdentifiers(blanked),
  });

  // Apply the document replacements with their bound local names.
  for (const block of blocks) {
    for (const range of block.scan.ranges) {
      const name = documentNameOf(range.text);
      const local = name === undefined ? undefined : plan.locals.get(name);
      if (local === undefined) {
        continue;
      }
      magenta.update(range.start, range.end, local);
    }
  }

  // Insert the artifact imports at the top of the file's first script block
  // (`<script setup>` wins, so its imports are visible to `<script>` too). The
  // spec calls this `unshift`: a new declaration goes above existing imports.
  if (plan.imports.length > 0) {
    // One line, no newline: an inserted line shifts every mapped position after
    // it and the build's map composition does not compensate for it, while a
    // `;`-joined insertion keeps every original line number (`C3` in
    // `research/review-slice25-correctness.md`; dev mode masked the drift).
    const statements = plan.imports
      .map((entry) => `import ${entry.local} from '${entry.specifier.replaceAll("'", "\\'")}';`)
      .join('');
    const target = blocks[0];
    if (isVue && target === undefined) {
      // Appended at the end of the file, so nothing before it can shift.
      magenta.append(`\n<script setup>\n${statements}\n</script>\n`);
    } else if (target !== undefined) {
      magenta.appendLeft(target.offset, statements);
    }
  }

  const code = magenta.toString();
  const changed = code !== source;
  return {
    code,
    changed,
    blocks: gqlBlocks.map((block) => ({
      index: block.index,
      name: block.name ?? documentNameOf(block.content),
      empty: block.content.trim().length === 0,
    })),
    documents: documents.map((document) => ({
      name: document.name,
      local: plan.locals.get(document.name) ?? document.local,
      surface: document.surface,
      blockIndex: document.blockIndex,
    })),
    map: changed
      ? magenta.generateMap({ hires: true, source: options.filename, includeContent: true })
      : undefined,
  };
}
