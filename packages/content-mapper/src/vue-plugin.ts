/**
 * Pure `@vue/content-mapper` codegen plugin for `<fragment lang="graphql">` /
 * `<fragment lang="gql">` SFC blocks.
 *
 * Reads only `file.ir.customBlocks`, `file.fileName`, and `ctx` (zero filesystem
 * I/O, zero shared caches) so TypeScript 7.1 caches transforms cleanly and tracks
 * schema changes through the emitted `import type { __FlammeSchema }` edge.
 */

import { dirname, isAbsolute, relative, resolve } from 'node:path';

/** Minimal structural slice of `@vue/content-mapper`'s `IRBlock` / `IRCustomBlock`. */
export interface VueCustomBlockLike {
  readonly type: string;
  readonly lang: string;
  readonly content: string;
  readonly offset: number;
}

/** Minimal structural slice of `@vue/content-mapper`'s `VueCodegenFile`. */
export interface VueCodegenFileLike {
  readonly fileName: string;
  readonly ir: {
    readonly customBlocks: readonly VueCustomBlockLike[];
  };
}

/** Minimal structural slice of `@vue/content-mapper`'s `VueCodegenContext`. */
export interface VueCodegenContextLike {
  readonly projectDirectory: string;
  readonly config: Readonly<Record<string, unknown>>;
}

/** One mapped or plain piece accepted by `@vue/content-mapper`'s `declarations` slot. */
export type VueDeclarationPiece =
  | string
  | {
      readonly source: VueCustomBlockLike;
      readonly start: number;
      readonly end: number;
      readonly data: { readonly features: number };
      readonly text?: string;
    };

/** Return shape of `@vue/content-mapper`'s `VueCodegenPlugin`. */
export interface VueCodegenResultLike {
  readonly declarations?: () => readonly (readonly VueDeclarationPiece[])[];
}

/** Hover + navigation span features bitmask matching `@vue/content-mapper`'s `SpanMapFeature`. */
const SPAN_FEATURES = 1 | 8 | 16 | 64 | 256;

/** A parsed GraphQL identifier with UTF-16 offsets inside its custom block. */
interface NameSpan {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

/** One directive parsed on a fragment or selection, with the source of its arguments. */
interface ParsedDirective {
  readonly name: string;
  readonly args: string;
}

/** One field selection inside a selection set. */
interface ParsedField {
  readonly kind: 'field';
  readonly alias?: NameSpan;
  readonly name: NameSpan;
  readonly directives: readonly ParsedDirective[];
  readonly selections?: readonly ParsedSelection[];
}

/** One named fragment spread (`...Name`, `...Name(arg: value)`). */
interface ParsedSpread {
  readonly kind: 'spread';
  readonly name: NameSpan;
  readonly directives: readonly ParsedDirective[];
}

/** One inline fragment (`... on Type { ... }`). */
interface ParsedInlineFragment {
  readonly kind: 'inline';
  readonly typeCondition?: NameSpan;
  readonly directives: readonly ParsedDirective[];
  readonly selections: readonly ParsedSelection[];
}

type ParsedSelection = ParsedField | ParsedSpread | ParsedInlineFragment;

/** One parsed `fragment Name on Type { ... }` definition. */
interface ParsedFragment {
  readonly name: NameSpan;
  readonly typeCondition: NameSpan;
  readonly directives: readonly ParsedDirective[];
  readonly selections: readonly ParsedSelection[];
}

/** Lightweight, zero-dependency GraphQL fragment parser for `<fragment>` SFC blocks. */
class FragmentParser {
  private readonly text: string;
  private pos = 0;

  constructor(text: string) {
    this.text = text;
  }

  /** Parses all top-level fragment definitions in `text`, returning `[]` on syntax errors. */
  parseFragments(): readonly ParsedFragment[] {
    const out: ParsedFragment[] = [];
    this.skipIgnored();
    while (this.pos < this.text.length) {
      const kw = this.readName();
      if (kw === undefined || kw.value !== 'fragment') {
        return [];
      }
      this.skipIgnored();
      const name = this.readName();
      if (name === undefined || name.value === 'on') {
        return [];
      }
      this.skipArguments();
      this.skipIgnored();
      const onKw = this.readName();
      if (onKw === undefined || onKw.value !== 'on') {
        return [];
      }
      this.skipIgnored();
      const typeCondition = this.readName();
      if (typeCondition === undefined) {
        return [];
      }
      const directives = this.parseDirectives();
      const selections = this.parseSelectionSet();
      if (selections === undefined) {
        return [];
      }
      out.push({ name, typeCondition, directives, selections });
      this.skipIgnored();
    }
    return out;
  }

  private skipIgnored(): void {
    const text = this.text;
    const len = text.length;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44 || ch === 0xfeff) {
        this.pos += 1;
        continue;
      }
      if (ch === 35) {
        while (
          this.pos < len &&
          text.charCodeAt(this.pos) !== 10 &&
          text.charCodeAt(this.pos) !== 13
        ) {
          this.pos += 1;
        }
        continue;
      }
      break;
    }
  }

  private readName(): NameSpan | undefined {
    this.skipIgnored();
    const start = this.pos;
    const text = this.text;
    const len = text.length;
    if (start >= len) {
      return undefined;
    }
    const first = text.charCodeAt(start);
    if (!isNameStart(first)) {
      return undefined;
    }
    this.pos += 1;
    while (this.pos < len && isNameContinue(text.charCodeAt(this.pos))) {
      this.pos += 1;
    }
    return { value: text.slice(start, this.pos), start, end: this.pos };
  }

  private parseDirectives(): readonly ParsedDirective[] {
    const directives: ParsedDirective[] = [];
    this.skipIgnored();
    while (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 64) {
      this.pos += 1;
      const name = this.readName();
      if (name === undefined) {
        break;
      }
      this.skipIgnored();
      const start = this.pos;
      this.skipArguments();
      directives.push({ name: name.value, args: this.text.slice(start, this.pos) });
      this.skipIgnored();
    }
    return directives;
  }

  /** Skips an optional `( ... )` list. */
  private skipArguments(): void {
    this.skipIgnored();
    if (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 40) {
      this.skipBalanced(40, 41);
    }
  }

  private skipBalanced(open: number, close: number): void {
    const text = this.text;
    const len = text.length;
    let depth = 0;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      if (ch === 35) {
        while (
          this.pos < len &&
          text.charCodeAt(this.pos) !== 10 &&
          text.charCodeAt(this.pos) !== 13
        ) {
          this.pos += 1;
        }
        continue;
      }
      if (ch === 34) {
        this.skipString();
        continue;
      }
      this.pos += 1;
      if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth <= 0) {
          return;
        }
      }
    }
  }

  private skipString(): void {
    const text = this.text;
    const len = text.length;
    if (text.startsWith('"""', this.pos)) {
      this.pos += 3;
      while (this.pos < len) {
        if (text.startsWith('\\"""', this.pos)) {
          this.pos += 4;
          continue;
        }
        if (text.startsWith('"""', this.pos)) {
          this.pos += 3;
          return;
        }
        this.pos += 1;
      }
      return;
    }
    this.pos += 1;
    while (this.pos < len) {
      const ch = text.charCodeAt(this.pos);
      this.pos += 1;
      if (ch === 92 && this.pos < len) {
        this.pos += 1;
        continue;
      }
      if (ch === 34 || ch === 10 || ch === 13) {
        return;
      }
    }
  }

  private parseSelectionSet(): readonly ParsedSelection[] | undefined {
    this.skipIgnored();
    if (this.pos >= this.text.length || this.text.charCodeAt(this.pos) !== 123) {
      return undefined;
    }
    this.pos += 1;
    const selections: ParsedSelection[] = [];
    this.skipIgnored();
    while (this.pos < this.text.length && this.text.charCodeAt(this.pos) !== 125) {
      if (this.text.startsWith('...', this.pos)) {
        this.pos += 3;
        this.skipIgnored();
        const nextChar = this.pos < this.text.length ? this.text.charCodeAt(this.pos) : 0;
        if (nextChar === 64 || nextChar === 123) {
          const directives = this.parseDirectives();
          const nested = this.parseSelectionSet();
          if (nested === undefined) {
            return undefined;
          }
          selections.push({ kind: 'inline', directives, selections: nested });
        } else {
          const word = this.readName();
          if (word === undefined) {
            return undefined;
          }
          if (word.value === 'on') {
            const typeCondition = this.readName();
            if (typeCondition === undefined) {
              return undefined;
            }
            const directives = this.parseDirectives();
            const nested = this.parseSelectionSet();
            if (nested === undefined) {
              return undefined;
            }
            selections.push({ kind: 'inline', typeCondition, directives, selections: nested });
          } else {
            this.skipArguments();
            const directives = this.parseDirectives();
            selections.push({ kind: 'spread', name: word, directives });
          }
        }
      } else {
        const first = this.readName();
        if (first === undefined) {
          return undefined;
        }
        this.skipIgnored();
        let alias: NameSpan | undefined;
        let name = first;
        if (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 58) {
          this.pos += 1;
          const actual = this.readName();
          if (actual === undefined) {
            return undefined;
          }
          alias = first;
          name = actual;
        }
        this.skipArguments();
        const directives = this.parseDirectives();
        this.skipIgnored();
        let nested: readonly ParsedSelection[] | undefined;
        if (this.pos < this.text.length && this.text.charCodeAt(this.pos) === 123) {
          nested = this.parseSelectionSet();
          if (nested === undefined) {
            return undefined;
          }
        }
        selections.push({
          kind: 'field',
          ...(alias === undefined ? {} : { alias }),
          name,
          directives,
          ...(nested === undefined ? {} : { selections: nested }),
        });
      }
      this.skipIgnored();
    }
    if (this.pos >= this.text.length || this.text.charCodeAt(this.pos) !== 125) {
      return undefined;
    }
    this.pos += 1;
    return selections;
  }
}

function isNameStart(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

function isNameContinue(ch: number): boolean {
  return isNameStart(ch) || (ch >= 48 && ch <= 57);
}

/** True when `block` is a GraphQL `<fragment>` SFC custom block. */
function isGraphqlFragmentBlock(block: VueCustomBlockLike): boolean {
  if (block.type !== 'fragment') {
    return false;
  }
  const lang = block.lang.trim().toLowerCase();
  return lang === '' || lang === 'graphql' || lang === 'gql';
}

/** True when a directive list includes `@include` or `@skip`. */
function isConditional(directives: readonly ParsedDirective[]): boolean {
  return directives.some((d) => d.name === 'include' || d.name === 'skip');
}

/** True when a directive list includes `@loading`. */
function hasLoading(directives: readonly ParsedDirective[]): boolean {
  return directives.some((d) => d.name === 'loading');
}

/** The property `@as(name: "...")` gives a spread, when it carries one. */
function aliasOf(directives: readonly ParsedDirective[]): string | undefined {
  const args = directives.find((d) => d.name === 'as')?.args;
  return args === undefined ? undefined : /name\s*:\s*"([^"]+)"/u.exec(args)?.[1];
}

/** Resolves whether a fragment spread is unmasked using `@mask_disable` / `@mask_enable` and the project default. */
function isSpreadUnmasked(
  directives: readonly ParsedDirective[],
  defaultMasking: 'enable' | 'disable',
): boolean {
  if (directives.some((d) => d.name === 'mask_disable')) {
    return true;
  }
  if (directives.some((d) => d.name === 'mask_enable')) {
    return false;
  }
  return defaultMasking === 'disable';
}

/** True when `name` is a synthetic `@list` action fragment (`X_insert`, `X_remove`, `X_toggle`). */
function isListFragmentAction(name: string): boolean {
  return name.endsWith('_insert') || name.endsWith('_remove') || name.endsWith('_toggle');
}

/** Collects direct named fragment spreads within `selections` (excluding list actions and aliases). */
function collectDirectSpreads(selections: readonly ParsedSelection[], out: Set<string>): void {
  for (const sel of selections) {
    if (sel.kind === 'spread') {
      if (!isListFragmentAction(sel.name.value) && aliasOf(sel.directives) === undefined) {
        out.add(sel.name.value);
      }
    } else if (sel.kind === 'inline') {
      collectDirectSpreads(sel.selections, out);
    } else if (sel.selections !== undefined) {
      collectDirectSpreads(sel.selections, out);
    }
  }
}

/** Computes a POSIX relative import specifier from `fromFile` to `targetFile`. */
function relativeSpecifier(fromFile: string, targetFile: string): string {
  const rel = relative(dirname(fromFile), targetFile).replaceAll('\\', '/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/** Resolves the schema path and client name from plugin config for `fileName`. */
function resolveSchemaConfig(
  fileName: string,
  ctx: VueCodegenContextLike,
): { readonly schemaSpecifier: string; readonly clientName: string } {
  const rawClients = ctx.config['clients'];
  if (typeof rawClients === 'object' && rawClients !== null && !Array.isArray(rawClients)) {
    const normFile = fileName.replaceAll('\\', '/');
    for (const [clientName, entry] of Object.entries(rawClients)) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const prefix = Reflect.get(entry, 'prefix');
      const schema = Reflect.get(entry, 'schema');
      if (typeof prefix === 'string' && typeof schema === 'string') {
        const absPrefix = resolve(ctx.projectDirectory, prefix).replaceAll('\\', '/');
        if (normFile.startsWith(absPrefix.endsWith('/') ? absPrefix : `${absPrefix}/`)) {
          const absSchema = isAbsolute(schema) ? schema : resolve(ctx.projectDirectory, schema);
          return { schemaSpecifier: relativeSpecifier(fileName, absSchema), clientName };
        }
      }
    }
  }
  const rawSchema = ctx.config['schema'];
  const schemaPath =
    typeof rawSchema === 'string' && rawSchema.length > 0 ? rawSchema : './schema.graphql';
  const absSchema = isAbsolute(schemaPath) ? schemaPath : resolve(ctx.projectDirectory, schemaPath);
  const rawClient = ctx.config['client'];
  const clientName = typeof rawClient === 'string' && rawClient.length > 0 ? rawClient : 'default';
  return { schemaSpecifier: relativeSpecifier(fileName, absSchema), clientName };
}

/** Quotes a TypeScript property key when it is not a simple identifier. */
function propKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(name) ? name : JSON.stringify(name);
}

/** Emits a mapped verbatim piece pointing back into `block` when `mapSpans` is enabled. */
function mappedSpan(
  block: VueCustomBlockLike,
  span: NameSpan,
  mapSpans: boolean,
): VueDeclarationPiece {
  if (!mapSpans) {
    return span.value;
  }
  return {
    source: block,
    start: span.start,
    end: span.end,
    data: { features: SPAN_FEATURES },
  };
}

/** Emits a mapped string literal (`"foo"`) anchored to `span` so TS diagnostics land on `span`. */
function mappedStringLiteral(
  block: VueCustomBlockLike,
  span: NameSpan,
  mapSpans: boolean,
): VueDeclarationPiece {
  const literal = JSON.stringify(span.value);
  if (!mapSpans) {
    return literal;
  }
  return {
    source: block,
    start: span.start,
    end: span.end,
    data: { features: SPAN_FEATURES },
    text: literal,
  };
}

/** Emits a TypeScript selection-set type expression over `parentExpr` into `pieces`. */
function emitSelectionSet(
  pieces: VueDeclarationPiece[],
  block: VueCustomBlockLike,
  selections: readonly ParsedSelection[],
  parentExpr: string,
  options: {
    readonly clientName: string;
    readonly defaultMasking: 'enable' | 'disable';
    readonly loading: boolean;
    readonly unmasked: boolean;
    readonly mapSpans: boolean;
  },
): void {
  const fields: ParsedField[] = [];
  const maskedSpreads: { readonly name: string; readonly conditional: boolean }[] = [];
  const aliasedSpreads: {
    readonly name: string;
    readonly alias: string;
    readonly conditional: boolean;
  }[] = [];
  const unmaskedSpreads: { readonly name: string; readonly conditional: boolean }[] = [];
  const inlineBranches: ParsedInlineFragment[] = [];

  for (const sel of selections) {
    if (sel.kind === 'field') {
      fields.push(sel);
    } else if (sel.kind === 'spread') {
      if (isListFragmentAction(sel.name.value)) {
        continue;
      }
      const conditional = isConditional(sel.directives);
      const alias = aliasOf(sel.directives);
      if (alias !== undefined) {
        aliasedSpreads.push({ name: sel.name.value, alias, conditional });
        continue;
      }
      if (options.unmasked || isSpreadUnmasked(sel.directives, options.defaultMasking)) {
        unmaskedSpreads.push({ name: sel.name.value, conditional });
      } else {
        maskedSpreads.push({ name: sel.name.value, conditional });
      }
    } else {
      inlineBranches.push(sel);
    }
  }

  pieces.push('{');
  for (const field of fields) {
    const outSpan = field.alias ?? field.name;
    const fieldConditional = isConditional(field.directives);
    const fieldLoading = options.loading || hasLoading(field.directives);
    pieces.push(' readonly ');
    pieces.push(mappedSpan(block, outSpan, options.mapSpans));
    if (fieldConditional) {
      pieces.push('?');
    }
    pieces.push(': ');

    if (field.name.value === '__typename') {
      pieces.push(`(${parentExpr})['__typename']`);
    } else {
      const accessPieces: VueDeclarationPiece[] = [
        `(${parentExpr})[`,
        mappedStringLiteral(block, field.name, options.mapSpans),
        ']',
      ];

      if (field.selections !== undefined) {
        const rawFieldExpr = `(${parentExpr})[${JSON.stringify(field.name.value)}]`;
        pieces.push('__FlammeWrap<');
        pieces.push(...accessPieces);
        pieces.push(', ');
        emitSelectionSet(pieces, block, field.selections, `__FlammeInner<${rawFieldExpr}>`, {
          ...options,
          loading: fieldLoading,
        });
        pieces.push('>');
      } else {
        pieces.push(...accessPieces);
      }
    }

    if (fieldLoading) {
      pieces.push(' | __FlammeLoadingType');
    }
    if (fieldConditional) {
      pieces.push(' | undefined');
    }
    pieces.push(';');
  }

  for (const { name, alias, conditional } of aliasedSpreads) {
    pieces.push(
      ` readonly ${propKey(alias)}${conditional ? '?' : ''}: { readonly " $fragments": { readonly ${propKey(name)}: __FlammeFragmentRef } & __FlammeFragmentSpreads<${JSON.stringify(options.clientName)}, ${JSON.stringify(name)}> }${conditional ? ' | undefined' : ''};`,
    );
  }

  if (maskedSpreads.length > 0 && !options.unmasked) {
    pieces.push(' readonly " $fragments": ');
    const spreadParts: string[] = [];
    for (const spread of maskedSpreads) {
      const refExpr = `__FlammeFragmentSpreads<${JSON.stringify(options.clientName)}, ${JSON.stringify(spread.name)}>`;
      const directExpr = `{ readonly ${propKey(spread.name)}: __FlammeFragmentRef${spread.conditional ? ' | undefined' : ''} }`;
      spreadParts.push(
        spread.conditional ? `Partial<${directExpr} & ${refExpr}>` : `(${directExpr} & ${refExpr})`,
      );
    }
    pieces.push(spreadParts.join(' & '));
    pieces.push(';');
  }
  pieces.push(' }');

  for (const spread of unmaskedSpreads) {
    const expr = `__FlammeFragmentUnmasked<${JSON.stringify(options.clientName)}, ${JSON.stringify(spread.name)}>`;
    pieces.push(spread.conditional ? ` & Partial<${expr}>` : ` & ${expr}`);
  }

  for (const branch of inlineBranches) {
    const branchConditional = isConditional(branch.directives);
    const branchParent =
      branch.typeCondition === undefined
        ? parentExpr
        : `__FlammeSchema[${JSON.stringify(branch.typeCondition.value)}]`;
    pieces.push(' & ');
    if (branchConditional || branch.typeCondition !== undefined) {
      pieces.push('Partial<');
    }
    emitSelectionSet(pieces, block, branch.selections, branchParent, {
      ...options,
      loading: options.loading || hasLoading(branch.directives),
    });
    if (branchConditional || branch.typeCondition !== undefined) {
      pieces.push('>');
    }
  }
}

/**
 * `@vue/content-mapper` codegen plugin that compiles `<fragment lang="graphql">`
 * and `<fragment lang="gql">` SFC blocks into typed `$data`, `$key`, `$unmasked`,
 * `Artifact` bindings, and global `FlammeFragmentRegistry` entries.
 */
export function codegen(
  file: VueCodegenFileLike,
  ctx: VueCodegenContextLike,
): VueCodegenResultLike {
  const fragmentEntries: {
    readonly block: VueCustomBlockLike;
    readonly fragments: readonly ParsedFragment[];
  }[] = [];
  for (const block of file.ir.customBlocks) {
    if (!isGraphqlFragmentBlock(block) || block.content.trim().length === 0) {
      continue;
    }
    const parsed = new FragmentParser(block.content).parseFragments();
    if (parsed.length === 1) {
      fragmentEntries.push({ block, fragments: parsed });
    }
  }

  if (fragmentEntries.length === 0) {
    return {};
  }

  const { schemaSpecifier, clientName } = resolveSchemaConfig(file.fileName, ctx);
  const defaultMasking: 'enable' | 'disable' =
    ctx.config['defaultFragmentMasking'] === 'disable' ? 'disable' : 'enable';

  return {
    declarations: () => {
      const pieces: VueDeclarationPiece[] = [];
      pieces.push(
        "import type { Artifact as __FlammeArtifact, FragmentRef as __FlammeFragmentRef, LoadingType as __FlammeLoadingType } from '@flamme-graphql/runtime';\n",
      );
      pieces.push(`import type { __FlammeSchema } from ${JSON.stringify(schemaSpecifier)};\n`);
      pieces.push(
        'type __FlammeInner<T> = T extends readonly (infer E)[] ? __FlammeInner<E> : Exclude<T, null | undefined>;\n',
      );
      pieces.push(
        'type __FlammeWrap<T, U> = T extends null ? null : T extends undefined ? undefined : T extends readonly (infer E)[] ? readonly __FlammeWrap<E, U>[] : U;\n',
      );
      pieces.push(
        'type __FlammeFragmentUnmasked<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly unmasked: infer U } ? U : {}) : {};\n',
      );
      pieces.push(
        'type __FlammeFragmentSpreads<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly spreads: infer S } ? S : {}) : {};\n',
      );

      const registryEntries: {
        readonly name: string;
        readonly owner: string;
        readonly nestedSpreads: readonly string[];
      }[] = [];

      for (const { block, fragments } of fragmentEntries) {
        for (const frag of fragments) {
          const name = frag.name.value;
          const owner = frag.typeCondition.value;
          const loading = hasLoading(frag.directives);
          const nestedSet = new Set<string>();
          collectDirectSpreads(frag.selections, nestedSet);
          nestedSet.delete(name);
          const nestedSpreads = [...nestedSet].toSorted();
          const directSpreads = [...new Set([name, ...nestedSpreads])].toSorted();

          pieces.push(`export type ${name}$key = { readonly " $fragments": {`);
          for (const spreadName of directSpreads) {
            pieces.push(` readonly ${propKey(spreadName)}: __FlammeFragmentRef | undefined;`);
          }
          pieces.push(' } };\n');

          pieces.push(`export type ${name}$data = `);
          emitSelectionSet(
            pieces,
            block,
            frag.selections,
            `__FlammeSchema[${JSON.stringify(owner)}]`,
            {
              clientName,
              defaultMasking,
              loading,
              unmasked: false,
              mapSpans: true,
            },
          );
          pieces.push(';\n');
          pieces.push(
            `type __FlammeOwner_${name} = __FlammeSchema[`,
            mappedStringLiteral(block, frag.typeCondition, true),
            '];\n',
          );

          pieces.push(`export type ${name}$unmasked = `);
          emitSelectionSet(
            pieces,
            block,
            frag.selections,
            `__FlammeSchema[${JSON.stringify(owner)}]`,
            {
              clientName,
              defaultMasking,
              loading: false,
              unmasked: true,
              mapSpans: false,
            },
          );
          pieces.push(';\n');

          pieces.push(
            `export type ${name}$artifact = __FlammeArtifact<'fragment', ${name}$data, never, ${name}$key>;\n`,
          );
          pieces.push('declare const ');
          pieces.push(mappedSpan(block, frag.name, true));
          pieces.push(`: ${name}$artifact;\n`);

          registryEntries.push({ name, owner, nestedSpreads });
        }
      }

      if (registryEntries.length > 0) {
        pieces.push('declare global {\n\tinterface FlammeFragmentRegistry {\n');
        for (const entry of registryEntries) {
          const entryKey = JSON.stringify(`${clientName}:${entry.name}`);
          let spreadsExpr = `{ readonly ${propKey(entry.name)}: __FlammeFragmentRef }`;
          for (const nested of entry.nestedSpreads) {
            spreadsExpr += ` & __FlammeFragmentSpreads<${JSON.stringify(clientName)}, ${JSON.stringify(nested)}>`;
          }
          pieces.push(
            `\t\treadonly ${entryKey}: { readonly owner: ${JSON.stringify(entry.owner)}; readonly key: ${entry.name}$key; readonly spreads: ${spreadsExpr}; readonly unmasked: ${entry.name}$unmasked; };\n`,
          );
        }
        pieces.push('\t}\n}\n');
      }

      return [pieces];
    },
  };
}
