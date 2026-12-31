/**
 * `@vue/content-mapper` codegen plugin for `<fragment lang="graphql">` /
 * `<fragment lang="gql">` SFC blocks.
 *
 * Resolves `schemaPath`, `defaultFragmentMasking`, and multi-client settings from explicit plugin
 * options (`ctx.config`), falling back to the project's `flamme.config.ts` (or `.json` / `.mjs` /
 * `.js`), and tracks schema changes through the emitted `import type { __FlammeSchema }` edge.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { matchesAny } from '@flamme-graphql/core';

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

const VUE_CONFIG_FILES = [
  'flamme.config.ts',
  'flamme.config.mts',
  'flamme.config.mjs',
  'flamme.config.js',
  'flamme.config.json',
  'graphql.config.ts',
  'graphql.config.json',
] as const;

interface LoadedFlammeClient {
  readonly name: string;
  readonly schemaPath?: string | readonly string[];
  readonly include?: readonly string[];
}

interface LoadedFlammeConfig {
  readonly configDir: string;
  readonly schemaPath?: string | readonly string[];
  readonly defaultFragmentMasking?: 'enable' | 'disable';
  readonly clients?: readonly LoadedFlammeClient[];
}

interface CachedFlammeConfig {
  readonly mtimeMs: number;
  readonly config: LoadedFlammeConfig | undefined;
}

const configCache = new Map<string, CachedFlammeConfig>();

const FRESH_CONFIG_MARKER = '__FLAMME_VUE_CFG__:';

const FRESH_CONFIG_EVAL_SCRIPT =
  'const mod = await import(process.argv[1]); const cfg = mod?.default ?? mod; ' +
  `process.stdout.write("\\n${FRESH_CONFIG_MARKER}" + JSON.stringify(cfg && typeof cfg === "object" ? { ` +
  'schemaPath: cfg.schemaPath, defaultFragmentMasking: cfg.defaultFragmentMasking, ' +
  'clients: cfg.clients && typeof cfg.clients === "object" ? Object.fromEntries(' +
  'Object.entries(cfg.clients).map(([k, v]) => [k, v && typeof v === "object" ? ' +
  '{ schemaPath: v.schemaPath, include: v.include } : null])) : undefined } : null));';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSchemaPathField(value: unknown): string | readonly string[] | undefined {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (Array.isArray(value)) {
    const strings = value.filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    );
    return strings.length > 0 ? strings : undefined;
  }
  return undefined;
}

function readMaskingField(value: unknown): 'enable' | 'disable' | undefined {
  return value === 'enable' || value === 'disable' ? value : undefined;
}

function extractConfigFields(raw: unknown, configDir: string): LoadedFlammeConfig | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const schemaPath = readSchemaPathField(raw['schemaPath']);
  const defaultFragmentMasking = readMaskingField(raw['defaultFragmentMasking']);
  const rawClients = raw['clients'];
  let clients: LoadedFlammeClient[] | undefined;
  if (isRecord(rawClients)) {
    clients = [];
    for (const [name, entry] of Object.entries(rawClients)) {
      if (!isRecord(entry)) {
        continue;
      }
      const clientSchema = readSchemaPathField(entry['schemaPath']);
      const rawInclude = entry['include'];
      const include = Array.isArray(rawInclude)
        ? rawInclude.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : undefined;
      clients.push({
        name,
        ...(clientSchema === undefined ? {} : { schemaPath: clientSchema }),
        ...(include === undefined ? {} : { include }),
      });
    }
  }
  return {
    configDir,
    ...(schemaPath === undefined ? {} : { schemaPath }),
    ...(defaultFragmentMasking === undefined ? {} : { defaultFragmentMasking }),
    ...(clients === undefined || clients.length === 0 ? {} : { clients }),
  };
}

function evaluateConfigFresh(
  configFile: string,
  configDir: string,
): LoadedFlammeConfig | undefined {
  try {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', FRESH_CONFIG_EVAL_SCRIPT, pathToFileURL(configFile).href],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const markerIndex = stdout.lastIndexOf(FRESH_CONFIG_MARKER);
    if (markerIndex === -1) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(stdout.slice(markerIndex + FRESH_CONFIG_MARKER.length));
    return extractConfigFields(parsed, configDir);
  } catch {
    return undefined;
  }
}

function findFlammeConfigFile(
  projectDirectory: string,
  explicitConfig: unknown,
): string | undefined {
  if (typeof explicitConfig === 'string' && explicitConfig.length > 0) {
    const candidate = isAbsolute(explicitConfig)
      ? explicitConfig
      : resolve(projectDirectory, explicitConfig);
    return existsSync(candidate) ? candidate : undefined;
  }
  let current = normalize(projectDirectory);
  while (true) {
    for (const name of VUE_CONFIG_FILES) {
      const candidate = join(current, name);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function loadFlammeConfigSync(
  projectDirectory: string,
  explicitConfig: unknown,
): LoadedFlammeConfig | undefined {
  const configFile = findFlammeConfigFile(projectDirectory, explicitConfig);
  if (configFile === undefined) {
    return undefined;
  }
  const configDir = dirname(configFile);
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(configFile).mtimeMs;
  } catch {
    return undefined;
  }
  const cached = configCache.get(configFile);
  if (cached !== undefined && cached.mtimeMs === mtimeMs) {
    return cached.config;
  }
  if (configFile.endsWith('.json')) {
    let config: LoadedFlammeConfig | undefined;
    try {
      const parsed: unknown = JSON.parse(readFileSync(configFile, 'utf8'));
      config = extractConfigFields(parsed, configDir);
    } catch {
      config = undefined;
    }
    configCache.set(configFile, { mtimeMs, config });
    return config;
  }
  let config: LoadedFlammeConfig | undefined;
  if (cached === undefined) {
    try {
      const req = createRequire(configFile);
      const loaded: unknown = req(configFile);
      const exported: unknown =
        isRecord(loaded) && 'default' in loaded ? loaded['default'] : loaded;
      config = extractConfigFields(exported, configDir);
    } catch {
      config = evaluateConfigFresh(configFile, configDir);
    }
  } else {
    config = evaluateConfigFresh(configFile, configDir);
  }
  configCache.set(configFile, { mtimeMs, config });
  return config;
}

function resolveSchemaFilePath(baseDir: string, schemaPath: string | readonly string[]): string {
  const first = Array.isArray(schemaPath) ? schemaPath[0] : schemaPath;
  if (typeof first !== 'string' || first.length === 0) {
    return resolve(baseDir, './schema.graphql');
  }
  if (/[*?[\]{}]/u.test(first)) {
    try {
      const matches = globSync(first, { cwd: baseDir }).toSorted();
      if (matches[0] !== undefined) {
        return resolve(baseDir, matches[0]);
      }
    } catch {
      return isAbsolute(first) ? first : resolve(baseDir, first);
    }
  }
  return isAbsolute(first) ? first : resolve(baseDir, first);
}

/** Resolves the schema path, client name, and default masking from plugin config and `flamme.config.*`. */
function resolveProjectOptions(
  fileName: string,
  ctx: VueCodegenContextLike,
): {
  readonly schemaSpecifier: string;
  readonly clientName: string;
  readonly defaultMasking: 'enable' | 'disable';
} {
  const explicitClients = ctx.config['clients'];
  const explicitSchema = readSchemaPathField(ctx.config['schema'] ?? ctx.config['schemaPath']);
  const explicitMasking = readMaskingField(ctx.config['defaultFragmentMasking']);
  const explicitClient =
    typeof ctx.config['client'] === 'string' && ctx.config['client'].length > 0
      ? ctx.config['client']
      : undefined;

  const needsFileConfig =
    explicitMasking === undefined ||
    (explicitSchema === undefined && explicitClients === undefined);
  const fileConfig = needsFileConfig
    ? loadFlammeConfigSync(ctx.projectDirectory, ctx.config['config'])
    : undefined;
  const defaultMasking: 'enable' | 'disable' =
    explicitMasking ?? fileConfig?.defaultFragmentMasking ?? 'enable';

  if (isRecord(explicitClients)) {
    const normFile = fileName.replaceAll('\\', '/');
    for (const [clientName, entry] of Object.entries(explicitClients)) {
      if (!isRecord(entry)) {
        continue;
      }
      const prefix = Reflect.get(entry, 'prefix');
      const schema = Reflect.get(entry, 'schema');
      if (typeof prefix === 'string' && typeof schema === 'string') {
        const absPrefix = resolve(ctx.projectDirectory, prefix).replaceAll('\\', '/');
        if (normFile.startsWith(absPrefix.endsWith('/') ? absPrefix : `${absPrefix}/`)) {
          const absSchema = resolveSchemaFilePath(ctx.projectDirectory, schema);
          return {
            schemaSpecifier: relativeSpecifier(fileName, absSchema),
            clientName,
            defaultMasking,
          };
        }
      }
    }
  }

  if (explicitSchema !== undefined) {
    const absSchema = resolveSchemaFilePath(ctx.projectDirectory, explicitSchema);
    return {
      schemaSpecifier: relativeSpecifier(fileName, absSchema),
      clientName: explicitClient ?? 'default',
      defaultMasking,
    };
  }

  if (fileConfig?.clients !== undefined) {
    const relFile = relative(fileConfig.configDir, fileName).replaceAll('\\', '/');
    for (const client of fileConfig.clients) {
      if (
        client.schemaPath !== undefined &&
        client.include !== undefined &&
        matchesAny(client.include, relFile)
      ) {
        const absSchema = resolveSchemaFilePath(fileConfig.configDir, client.schemaPath);
        return {
          schemaSpecifier: relativeSpecifier(fileName, absSchema),
          clientName: explicitClient ?? client.name,
          defaultMasking,
        };
      }
    }
  }

  if (fileConfig?.schemaPath !== undefined) {
    const absSchema = resolveSchemaFilePath(fileConfig.configDir, fileConfig.schemaPath);
    return {
      schemaSpecifier: relativeSpecifier(fileName, absSchema),
      clientName: explicitClient ?? 'default',
      defaultMasking,
    };
  }

  const absSchema = resolve(ctx.projectDirectory, './schema.graphql');
  return {
    schemaSpecifier: relativeSpecifier(fileName, absSchema),
    clientName: explicitClient ?? 'default',
    defaultMasking,
  };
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

interface EmitSelectionOptions {
  readonly clientName: string;
  readonly defaultMasking: 'enable' | 'disable';
  readonly loading: boolean;
  readonly unmasked: boolean;
  readonly mapSpans: boolean;
  readonly parentTypeName?: string;
  readonly typenameExpr?: string;
  readonly omitImplicitTypename?: boolean;
  readonly forceConditional?: boolean;
}

interface BranchEntry {
  readonly conditional: boolean;
  readonly loading: boolean;
  readonly selections: readonly ParsedSelection[];
}

interface CollectedMembers {
  readonly fields: {
    readonly field: ParsedField;
    readonly parentExpr: string;
    readonly conditional: boolean;
    readonly loading: boolean;
    readonly mapSpans: boolean;
  }[];
  readonly maskedSpreads: { readonly name: string; readonly conditional: boolean }[];
  readonly aliasedSpreads: {
    readonly name: string;
    readonly alias: string;
    readonly conditional: boolean;
  }[];
  readonly unmaskedSpreads: { readonly name: string; readonly conditional: boolean }[];
  readonly untypedInlines: {
    readonly branch: ParsedInlineFragment;
    readonly parentExpr: string;
  }[];
}

function collectNonBranchMembers(
  selections: readonly ParsedSelection[],
  parentExpr: string,
  options: EmitSelectionOptions,
  target: CollectedMembers,
  seenFields: Map<string, number>,
): void {
  for (const sel of selections) {
    if (sel.kind === 'field') {
      const responseKey = (sel.alias ?? sel.name).value;
      const conditional = (options.forceConditional ?? false) || isConditional(sel.directives);
      const loading = options.loading || hasLoading(sel.directives);
      const existingIndex = seenFields.get(responseKey);
      if (existingIndex === undefined) {
        seenFields.set(responseKey, target.fields.length);
        target.fields.push({
          field: sel,
          parentExpr,
          conditional,
          loading,
          mapSpans: options.mapSpans,
        });
      } else {
        const existing = target.fields[existingIndex]!;
        const useIncoming = existing.field.selections === undefined && sel.selections !== undefined;
        target.fields[existingIndex] = {
          field: useIncoming ? sel : existing.field,
          parentExpr: useIncoming ? parentExpr : existing.parentExpr,
          conditional: existing.conditional && conditional,
          loading: existing.loading || loading,
          mapSpans: existing.mapSpans,
        };
      }
    } else if (sel.kind === 'spread') {
      if (isListFragmentAction(sel.name.value)) {
        continue;
      }
      const conditional = (options.forceConditional ?? false) || isConditional(sel.directives);
      const alias = aliasOf(sel.directives);
      if (alias !== undefined) {
        target.aliasedSpreads.push({ name: sel.name.value, alias, conditional });
        continue;
      }
      if (options.unmasked || isSpreadUnmasked(sel.directives, options.defaultMasking)) {
        target.unmaskedSpreads.push({ name: sel.name.value, conditional });
      } else {
        target.maskedSpreads.push({ name: sel.name.value, conditional });
      }
    } else {
      target.untypedInlines.push({ branch: sel, parentExpr });
    }
  }
}

function emitObjectSelection(
  pieces: VueDeclarationPiece[],
  block: VueCustomBlockLike,
  members: CollectedMembers,
  parentExpr: string,
  options: EmitSelectionOptions,
): void {
  const hasExplicitUnaliasedTypename = members.fields.some(
    ({ field }) => field.name.value === '__typename' && field.alias === undefined,
  );
  const injectTypename =
    options.typenameExpr === undefined &&
    options.omitImplicitTypename !== true &&
    (options.unmasked || options.defaultMasking === 'disable') &&
    !hasExplicitUnaliasedTypename;

  pieces.push('{');
  if (options.typenameExpr !== undefined) {
    if (options.typenameExpr.length > 0) {
      pieces.push(` readonly __typename: ${options.typenameExpr};`);
    }
  } else if (injectTypename) {
    pieces.push(` readonly __typename: (${parentExpr})['__typename'];`);
  }

  for (const {
    field,
    parentExpr: fieldParentExpr,
    conditional: fieldConditional,
    loading: fieldLoading,
    mapSpans,
  } of members.fields) {
    if (
      options.typenameExpr !== undefined &&
      field.name.value === '__typename' &&
      field.alias === undefined
    ) {
      continue;
    }
    const outSpan = field.alias ?? field.name;
    pieces.push(' readonly ');
    pieces.push(mappedSpan(block, outSpan, mapSpans));
    if (fieldConditional) {
      pieces.push('?');
    }
    pieces.push(': ');

    if (field.name.value === '__typename') {
      pieces.push(`(${fieldParentExpr})['__typename']`);
    } else {
      const accessPieces: VueDeclarationPiece[] = [
        `(${fieldParentExpr})[`,
        mappedStringLiteral(block, field.name, mapSpans),
        ']',
      ];

      if (field.selections !== undefined) {
        const rawFieldExpr = `(${fieldParentExpr})[${JSON.stringify(field.name.value)}]`;
        pieces.push('__FlammeWrap<');
        pieces.push(...accessPieces);
        pieces.push(', ');
        emitSelectionSet(pieces, block, field.selections, `__FlammeInner<${rawFieldExpr}>`, {
          clientName: options.clientName,
          defaultMasking: options.defaultMasking,
          loading: fieldLoading,
          unmasked: options.unmasked,
          mapSpans,
        });
        pieces.push('>');
      } else {
        pieces.push(...accessPieces);
      }
    }

    if (fieldLoading && field.name.value !== '__typename') {
      pieces.push(' | __FlammeLoadingType');
    }
    if (fieldConditional) {
      pieces.push(' | undefined');
    }
    pieces.push(';');
  }

  for (const { name, alias, conditional } of members.aliasedSpreads) {
    pieces.push(
      ` readonly ${propKey(alias)}${conditional ? '?' : ''}: { readonly " $fragments": { readonly ${propKey(name)}: __FlammeFragmentRef } & __FlammeFragmentSpreads<${JSON.stringify(options.clientName)}, ${JSON.stringify(name)}> }${conditional ? ' | undefined' : ''};`,
    );
  }

  if (members.maskedSpreads.length > 0 && !options.unmasked) {
    pieces.push(' readonly " $fragments": ');
    const spreadParts: string[] = [];
    for (const spread of members.maskedSpreads) {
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

  for (const spread of members.unmaskedSpreads) {
    const expr = `__FlammeFragmentUnmasked<${JSON.stringify(options.clientName)}, ${JSON.stringify(spread.name)}>`;
    pieces.push(spread.conditional ? ` & Partial<${expr}>` : ` & ${expr}`);
  }

  for (const { branch, parentExpr: inlineParentExpr } of members.untypedInlines) {
    const branchConditional = isConditional(branch.directives);
    const branchParent =
      branch.typeCondition === undefined
        ? inlineParentExpr
        : `__FlammeSchema[${JSON.stringify(branch.typeCondition.value)}]`;
    pieces.push(' & ');
    if (branchConditional) {
      pieces.push('Partial<');
    }
    emitSelectionSet(pieces, block, branch.selections, branchParent, {
      clientName: options.clientName,
      defaultMasking: options.defaultMasking,
      loading: options.loading || hasLoading(branch.directives),
      unmasked: options.unmasked,
      mapSpans: options.mapSpans,
      omitImplicitTypename: true,
    });
    if (branchConditional) {
      pieces.push('>');
    }
  }
}

/** Emits a TypeScript selection-set type expression over `parentExpr` into `pieces`. */
function emitSelectionSet(
  pieces: VueDeclarationPiece[],
  block: VueCustomBlockLike,
  selections: readonly ParsedSelection[],
  parentExpr: string,
  options: EmitSelectionOptions,
): void {
  const commonSelections: ParsedSelection[] = [];
  const typedBranches = new Map<string, BranchEntry[]>();

  for (const sel of selections) {
    if (
      sel.kind === 'inline' &&
      sel.typeCondition !== undefined &&
      sel.typeCondition.value !== options.parentTypeName
    ) {
      const condName = sel.typeCondition.value;
      const list = typedBranches.get(condName) ?? [];
      list.push({
        conditional:
          isConditional(sel.directives) || sel.directives.some((d) => d.name === 'defer'),
        loading: options.loading || hasLoading(sel.directives),
        selections: sel.selections,
      });
      typedBranches.set(condName, list);
    } else {
      commonSelections.push(sel);
    }
  }

  if (typedBranches.size > 0) {
    pieces.push('(');
    let isFirst = true;
    for (const [branchType, entries] of typedBranches) {
      if (!isFirst) {
        pieces.push(' | ');
      }
      const members: CollectedMembers = {
        fields: [],
        maskedSpreads: [],
        aliasedSpreads: [],
        unmaskedSpreads: [],
        untypedInlines: [],
      };
      const branchParent = `__FlammeSchema[${JSON.stringify(branchType)}]`;
      const seenFields = new Map<string, number>();
      collectNonBranchMembers(
        commonSelections,
        parentExpr,
        { ...options, mapSpans: isFirst && options.mapSpans },
        members,
        seenFields,
      );
      for (const entry of entries) {
        collectNonBranchMembers(
          entry.selections,
          branchParent,
          {
            ...options,
            loading: entry.loading,
            forceConditional: entry.conditional,
          },
          members,
          seenFields,
        );
      }
      pieces.push(`__FlammeBranch<(${branchParent})['__typename'], `);
      emitObjectSelection(pieces, block, members, branchParent, {
        ...options,
        parentTypeName: branchType,
        typenameExpr: '',
      });
      pieces.push('>');
      isFirst = false;
    }

    pieces.push(' | ');
    const otherMembers: CollectedMembers = {
      fields: [],
      maskedSpreads: [],
      aliasedSpreads: [],
      unmaskedSpreads: [],
      untypedInlines: [],
    };
    collectNonBranchMembers(
      commonSelections,
      parentExpr,
      { ...options, mapSpans: false },
      otherMembers,
      new Map(),
    );
    emitObjectSelection(pieces, block, otherMembers, parentExpr, {
      ...options,
      mapSpans: false,
      typenameExpr: '"%other"',
    });
    pieces.push(')');
    return;
  }

  const members: CollectedMembers = {
    fields: [],
    maskedSpreads: [],
    aliasedSpreads: [],
    unmaskedSpreads: [],
    untypedInlines: [],
  };
  collectNonBranchMembers(commonSelections, parentExpr, options, members, new Map());
  emitObjectSelection(pieces, block, members, parentExpr, options);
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

  const { schemaSpecifier, clientName, defaultMasking } = resolveProjectOptions(file.fileName, ctx);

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
        'type __FlammeBranch<T extends string, B> = T extends unknown ? { readonly __typename: T } & B : never;\n',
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
              parentTypeName: owner,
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
              parentTypeName: owner,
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
