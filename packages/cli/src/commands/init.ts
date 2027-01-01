/**
 * `project.init` (`flamme init`): idempotently create `flamme.config.ts`, add
 * `.flamme/tsconfig.json` to `tsconfig.json`'s `extends`, and ignore `.flamme/`.
 */

import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { ConfigError } from '@flamme-graphql/core';

import type {
  FailureConfigError,
  InitChange as CatalogInitChange,
  ProjectInitInput,
  ProjectInitOutput,
} from '../acidcatgen/catalog.js';
import { errorText } from '../errors.js';

/** The config file `init` writes when there is none. */
export const INIT_CONFIG_FILE = 'flamme.config.ts';

/** The app tsconfig file `init` edits. */
export const INIT_TSCONFIG_FILE = 'tsconfig.json';

/** The generated tsconfig every app tsconfig should extend. */
export const INIT_TSCONFIG_EXTENDS = './.flamme/tsconfig.json';

/** The Volar language plugin configured for TypeScript < 7.1 Vue projects. */
export const INIT_VOLAR_PLUGIN = '@flamme-graphql/vue/volar';

/** The `.gitignore` entry `init` adds. */
export const INIT_GITIGNORE_ENTRY = '.flamme/';

/** The default config file contents, with the schema source left to the user. */
export const INIT_CONFIG_TEMPLATE = `import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  // Point at your schema: an SDL file, an introspection JSON file, or a URL.
  // schemaPath: './schema.graphql',
  // schema: './schema.json',
  // url: 'http://localhost:4000/graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
});
`;

/** The tsconfig `init` creates when the project has none. */
export const INIT_TSCONFIG_TEMPLATE = `{
  "extends": ["${INIT_TSCONFIG_EXTENDS}"]
}
`;

/** The tsconfig `init` creates for a TypeScript < 7.1 Vue project when it has none. */
export const INIT_VOLAR_TSCONFIG_TEMPLATE = `{
  "extends": ["${INIT_TSCONFIG_EXTENDS}"],
  "vueCompilerOptions": {
    "plugins": ["${INIT_VOLAR_PLUGIN}"]
  }
}
`;

/** Context lines printed around an edit in the `--dry-run` diff. */
const DIFF_CONTEXT = 2;

/** Matches the `extends` property and captures its string or array value. */
const EXTENDS_PATTERN = /"extends"\s*:\s*(\[[^\]]*\]|"(?:[^"\\]|\\.)*")/;

/** One file `init` creates or updates. */
export interface InitChange {
  /** Project-relative posix path. */
  readonly path: string;
  /** `create` when the file does not exist yet, `update` when it does. */
  readonly kind: 'create' | 'update';
  /** Contents before `init` (`''` for a new file). */
  readonly before: string;
  /** Contents after `init`. */
  readonly after: string;
}

/** Reads a file, or `undefined` when it does not exist. */
async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** The leading whitespace of the line that contains `index`. */
function lineIndent(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index) + 1;
  return text.slice(start, index).replace(/[^ \t].*$/, '');
}

/** The indentation the file uses, taken from its first indented property. */
function detectedIndent(text: string): string {
  return /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
}

/** Appends `entry` to an `extends` array literal, keeping the array's layout. */
function extendArray(value: string, entry: string, indent: string): string {
  const inner = value.slice(1, -1).trim();
  const items =
    inner.length === 0
      ? []
      : inner
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0);
  if (!value.includes('\n')) {
    return `[${[...items, `"${entry}"`].join(', ')}]`;
  }
  const itemIndent = `${indent}  `;
  const body = [...items, `"${entry}"`].map((item) => `${itemIndent}${item}`).join(',\n');
  return `[\n${body}\n${indent}]`;
}

/** Adds an `extends` property as the first member of the tsconfig object. */
function insertExtendsProperty(text: string, entry: string): string {
  const brace = text.indexOf('{');
  if (brace < 0) {
    throw new ConfigError('FLM2001', 'tsconfig.json must contain a JSON object to add "extends".');
  }
  const indent = detectedIndent(text);
  const rest = text.slice(brace + 1);
  if (rest.trimStart().startsWith('}')) {
    return `${text.slice(0, brace + 1)}\n${indent}"extends": ["${entry}"]\n${rest.trimStart()}`;
  }
  return `${text.slice(0, brace + 1)}\n${indent}"extends": ["${entry}"],${rest}`;
}

/**
 * Adds `entry` to the `extends` field of a tsconfig, switching a string value to
 * the array form and preserving every existing entry.
 */
export function addExtendsEntry(text: string, entry: string): string {
  const match = EXTENDS_PATTERN.exec(text);
  if (match === null) {
    if (!text.trimStart().startsWith('{')) {
      throw new ConfigError(
        'FLM2001',
        'tsconfig.json must contain a JSON object to add "extends".',
      );
    }
    return insertExtendsProperty(text, entry);
  }
  const value = match[1] ?? '';
  if (value.includes(entry)) {
    return text;
  }
  const indent = lineIndent(text, match.index);
  const replacement = value.startsWith('[')
    ? extendArray(value, entry, indent)
    : `[\n${indent}  ${value},\n${indent}  "${entry}"\n${indent}]`;
  const valueStart = match.index + match[0].length - value.length;
  return `${text.slice(0, valueStart)}${replacement}${text.slice(match.index + match[0].length)}`;
}

/** Appends the generated-directory entry to a `.gitignore`, keeping the rest. */
export function addGitignoreEntry(text: string): string {
  const lines = new Set(text.split('\n').map((line) => line.trim()));
  if (lines.has(INIT_GITIGNORE_ENTRY) || lines.has('.flamme')) {
    return text;
  }
  const base = text.length === 0 || text.endsWith('\n') ? text : `${text}\n`;
  return `${base}${INIT_GITIGNORE_ENTRY}\n`;
}

/** Plans the config file: created only when the project has none. */
async function planConfig(root: string): Promise<InitChange | undefined> {
  const existing = await readOptional(join(root, INIT_CONFIG_FILE));
  if (existing !== undefined) {
    return undefined;
  }
  return { path: INIT_CONFIG_FILE, kind: 'create', before: '', after: INIT_CONFIG_TEMPLATE };
}

/** Classifies a TypeScript exact version or semver range as `< 7.1`, `>= 7.1`, or unknown. */
function classifyTypeScriptRange(range: string): 'lt71' | 'gte71' | undefined {
  const trimmed = range.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const upperOnly = /^<(=)?\s*(\d+)(?:\.(\d+))?/u.exec(trimmed);
  if (upperOnly !== null) {
    const inclusive = upperOnly[1] === '=';
    const major = Number(upperOnly[2]);
    const minor = upperOnly[3] === undefined ? 0 : Number(upperOnly[3]);
    if (major < 7 || (major === 7 && (inclusive ? minor === 0 : minor <= 1))) {
      return 'lt71';
    }
    return undefined;
  }
  const lower = /(?:^|[\s~^>=])(\d+)(?:\.(\d+))?/u.exec(trimmed);
  if (lower === null) {
    return undefined;
  }
  const major = Number(lower[1]);
  const minor = lower[2] === undefined ? 0 : Number(lower[2]);
  if (Number.isNaN(major) || Number.isNaN(minor)) {
    return undefined;
  }
  return major > 7 || (major === 7 && minor >= 1) ? 'gte71' : 'lt71';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function dependencyMap(pkg: Record<string, unknown>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const field of ['peerDependencies', 'devDependencies', 'dependencies']) {
    const section = pkg[field];
    if (!isRecord(section)) {
      continue;
    }
    for (const [name, version] of Object.entries(section)) {
      if (typeof version === 'string') {
        merged[name] = version;
      }
    }
  }
  return merged;
}

/**
 * Returns `true` when `pkg`, optional `existingTsconfig`, and optional installed
 * `typescript` version describe a Vue project using `vue-tsc` / TypeScript < 7.1
 * (so `flamme init` should wire `@flamme-graphql/vue/volar`).
 */
export function isVolarVueProject(
  pkg: Record<string, unknown> | undefined,
  existingTsconfig?: string,
  installedTsVersion?: string,
): boolean {
  if (existingTsconfig !== undefined && existingTsconfig.includes('@vue/content-mapper')) {
    return false;
  }
  const deps = pkg === undefined ? {} : dependencyMap(pkg);
  const tsClass =
    (installedTsVersion === undefined ? undefined : classifyTypeScriptRange(installedTsVersion)) ??
    (deps['typescript'] === undefined ? undefined : classifyTypeScriptRange(deps['typescript']));
  if (tsClass === 'gte71') {
    return false;
  }
  if (deps['@vue/content-mapper'] !== undefined && deps['vue-tsc'] === undefined) {
    return false;
  }
  const isVueProject =
    deps['vue'] !== undefined ||
    deps['nuxt'] !== undefined ||
    deps['vue-tsc'] !== undefined ||
    deps['@vitejs/plugin-vue'] !== undefined ||
    deps['@vue/tsconfig'] !== undefined ||
    (existingTsconfig !== undefined &&
      (existingTsconfig.includes('vueCompilerOptions') ||
        existingTsconfig.includes('@vue/tsconfig')));
  if (!isVueProject) {
    return false;
  }
  return (
    tsClass === 'lt71' ||
    deps['vue-tsc'] !== undefined ||
    (existingTsconfig !== undefined && existingTsconfig.includes('vueCompilerOptions'))
  );
}

/** Skips JSON/JSONC whitespace and comments starting at `pos`. */
function skipJsonSpace(text: string, pos: number): number {
  let i = pos;
  const len = text.length;
  while (i < len) {
    const ch = text.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i += 1;
      continue;
    }
    if (ch === 47 && i + 1 < len) {
      const next = text.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) {
          i += 1;
        }
        continue;
      }
      if (next === 42) {
        i += 2;
        while (i + 1 < len && !(text.charCodeAt(i) === 42 && text.charCodeAt(i + 1) === 47)) {
          i += 1;
        }
        i = Math.min(len, i + 2);
        continue;
      }
    }
    break;
  }
  return i;
}

/** Advances past a JSON string literal starting at `pos` (opening `"`). */
function skipJsonString(text: string, pos: number): number {
  let i = pos + 1;
  const len = text.length;
  while (i < len) {
    const ch = text.charCodeAt(i);
    if (ch === 92) {
      i += 2;
      continue;
    }
    if (ch === 34) {
      return i + 1;
    }
    i += 1;
  }
  return len;
}

/** Advances past a balanced `{...}` or `[...]` value starting at `pos`. */
function skipJsonBalanced(text: string, pos: number, open: number, close: number): number {
  let i = pos;
  const len = text.length;
  let depth = 0;
  while (i < len) {
    i = skipJsonSpace(text, i);
    if (i >= len) {
      return len;
    }
    const ch = text.charCodeAt(i);
    if (ch === 34) {
      i = skipJsonString(text, i);
      continue;
    }
    i += 1;
    if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth <= 0) {
        return i;
      }
    }
  }
  return len;
}

/** Finds a direct property's value range inside an object, or the end of the last property value. */
function findDirectPropertyValue(
  text: string,
  objectStart: number,
  objectEnd: number,
  propertyName: string,
): {
  readonly found?: { readonly start: number; readonly end: number; readonly keyIndex: number };
  readonly lastValueEnd?: number;
} {
  let i = objectStart + 1;
  let lastValueEnd: number | undefined;
  while (i < objectEnd) {
    i = skipJsonSpace(text, i);
    if (i >= objectEnd || text.charCodeAt(i) === 125) {
      return lastValueEnd === undefined ? {} : { lastValueEnd };
    }
    if (text.charCodeAt(i) === 44) {
      i += 1;
      continue;
    }
    if (text.charCodeAt(i) !== 34) {
      i += 1;
      continue;
    }
    const keyStart = i;
    const keyEnd = skipJsonString(text, i);
    const key = text.slice(keyStart + 1, keyEnd - 1);
    i = skipJsonSpace(text, keyEnd);
    if (i >= objectEnd || text.charCodeAt(i) !== 58) {
      continue;
    }
    i = skipJsonSpace(text, i + 1);
    const valStart = i;
    const ch = text.charCodeAt(valStart);
    let valEnd: number;
    if (ch === 123) {
      valEnd = skipJsonBalanced(text, valStart, 123, 125);
    } else if (ch === 91) {
      valEnd = skipJsonBalanced(text, valStart, 91, 93);
    } else if (ch === 34) {
      valEnd = skipJsonString(text, valStart);
    } else {
      let cursor = valStart;
      while (
        cursor < objectEnd &&
        text.charCodeAt(cursor) !== 44 &&
        text.charCodeAt(cursor) !== 125 &&
        text.charCodeAt(cursor) !== 47
      ) {
        cursor += 1;
      }
      valEnd = cursor;
      while (valEnd > valStart && /[ \t\r\n]/u.test(text[valEnd - 1] ?? '')) {
        valEnd -= 1;
      }
    }
    if (key === propertyName) {
      return { found: { start: valStart, end: valEnd, keyIndex: keyStart } };
    }
    lastValueEnd = valEnd;
    i = valEnd;
  }
  return lastValueEnd === undefined ? {} : { lastValueEnd };
}

/** Appends `entry` to a JSON/JSONC array using token boundaries so comments and commas in strings stay valid. */
function appendJsonArrayEntry(
  text: string,
  arrayStart: number,
  arrayEnd: number,
  entry: string,
  arrayIndent: string,
  indentUnit: string,
): string {
  const closeBracket = arrayEnd - 1;
  let i = arrayStart + 1;
  let lastElemEnd: number | undefined;
  while (i < closeBracket) {
    i = skipJsonSpace(text, i);
    if (i >= closeBracket) {
      break;
    }
    const ch = text.charCodeAt(i);
    if (ch === 44) {
      i += 1;
      continue;
    }
    let elemEnd: number;
    if (ch === 34) {
      elemEnd = skipJsonString(text, i);
      if (text.slice(i + 1, elemEnd - 1) === entry) {
        return text;
      }
    } else if (ch === 123) {
      elemEnd = skipJsonBalanced(text, i, 123, 125);
    } else if (ch === 91) {
      elemEnd = skipJsonBalanced(text, i, 91, 93);
    } else {
      let cursor = i;
      while (
        cursor < closeBracket &&
        text.charCodeAt(cursor) !== 44 &&
        text.charCodeAt(cursor) !== 47
      ) {
        cursor += 1;
      }
      elemEnd = cursor;
      while (elemEnd > i && /[ \t\r\n]/u.test(text[elemEnd - 1] ?? '')) {
        elemEnd -= 1;
      }
    }
    lastElemEnd = elemEnd;
    i = elemEnd;
  }

  const literal = `"${entry}"`;
  const multiline = text.slice(arrayStart, arrayEnd).includes('\n');
  if (lastElemEnd === undefined) {
    const interior = text.slice(arrayStart + 1, closeBracket);
    if (interior.trim().length === 0) {
      return multiline
        ? `${text.slice(0, arrayStart + 1)}\n${arrayIndent}${indentUnit}${literal}\n${arrayIndent}${text.slice(closeBracket)}`
        : `${text.slice(0, arrayStart + 1)}${literal}${text.slice(closeBracket)}`;
    }
    if (multiline) {
      const prefix = interior.endsWith('\n') ? interior : `${interior.trimEnd()}\n`;
      return `${text.slice(0, arrayStart + 1)}${prefix}${arrayIndent}${indentUnit}${literal}\n${arrayIndent}${text.slice(closeBracket)}`;
    }
    return `${text.slice(0, arrayStart + 1)}${interior.trimEnd()} ${literal}${text.slice(closeBracket)}`;
  }

  const afterLast = skipJsonSpace(text, lastElemEnd);
  const hasTrailingComma = afterLast < closeBracket && text.charCodeAt(afterLast) === 44;
  const insertPos = hasTrailingComma ? afterLast + 1 : lastElemEnd;
  if (!multiline) {
    const separator = hasTrailingComma ? ' ' : ', ';
    return `${text.slice(0, insertPos)}${separator}${literal}${text.slice(insertPos)}`;
  }
  const itemIndent = `${arrayIndent}${indentUnit}`;
  return `${text.slice(0, insertPos)}${hasTrailingComma ? '' : ','}\n${itemIndent}${literal}${text.slice(insertPos)}`;
}

/**
 * Adds `plugin` to `vueCompilerOptions.plugins` in a tsconfig, creating the
 * `vueCompilerOptions` block or its `plugins` array when missing, and leaving
 * `compilerOptions.plugins` untouched.
 */
export function addVolarPluginEntry(text: string, plugin = INIT_VOLAR_PLUGIN): string {
  const rootStart = skipJsonSpace(text, 0);
  if (rootStart >= text.length || text.charCodeAt(rootStart) !== 123) {
    throw new ConfigError(
      'FLM2001',
      'tsconfig.json must contain a JSON object to add "vueCompilerOptions".',
    );
  }
  const rootEnd = skipJsonBalanced(text, rootStart, 123, 125);
  const indent = detectedIndent(text);
  const vueOptionsResult = findDirectPropertyValue(text, rootStart, rootEnd, 'vueCompilerOptions');
  const vueOptions = vueOptionsResult.found;

  if (vueOptions === undefined) {
    const closeBrace = rootEnd - 1;
    const block = `"vueCompilerOptions": {\n${indent}${indent}"plugins": ["${plugin}"]\n${indent}}`;
    if (vueOptionsResult.lastValueEnd === undefined) {
      return `${text.slice(0, rootStart + 1)}\n${indent}${block}\n${text.slice(closeBrace)}`;
    }
    const afterLast = skipJsonSpace(text, vueOptionsResult.lastValueEnd);
    const hasTrailingComma = afterLast < closeBrace && text.charCodeAt(afterLast) === 44;
    const insertPos = hasTrailingComma ? afterLast + 1 : vueOptionsResult.lastValueEnd;
    return `${text.slice(0, insertPos)}${hasTrailingComma ? '' : ','}\n${indent}${block}${text.slice(insertPos)}`;
  }

  if (text.charCodeAt(vueOptions.start) !== 123) {
    return text;
  }

  const plugins = findDirectPropertyValue(text, vueOptions.start, vueOptions.end, 'plugins').found;
  if (plugins !== undefined) {
    if (text.charCodeAt(plugins.start) !== 91) {
      return text;
    }
    const arrayIndent = lineIndent(text, plugins.keyIndex);
    return appendJsonArrayEntry(text, plugins.start, plugins.end, plugin, arrayIndent, indent);
  }

  const blockIndent = lineIndent(text, vueOptions.keyIndex);
  const propIndent = `${blockIndent}${indent}`;
  const rest = text.slice(vueOptions.start + 1);
  if (rest.trimStart().startsWith('}')) {
    return `${text.slice(0, vueOptions.start + 1)}\n${propIndent}"plugins": ["${plugin}"]\n${blockIndent}${rest.trimStart()}`;
  }
  return `${text.slice(0, vueOptions.start + 1)}\n${propIndent}"plugins": ["${plugin}"],${rest}`;
}

/** Reads and parses a JSON object from `path`, returning `undefined` when absent or invalid. */
async function readJsonObject(path: string): Promise<Record<string, unknown> | undefined> {
  const raw = await readOptional(path);
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Plans the tsconfig edit: created, or extended in place (plus Volar plugin for TS < 7.1 Vue). */
async function planTsconfig(root: string): Promise<InitChange | undefined> {
  const [existing, pkg, installedTsPkg] = await Promise.all([
    readOptional(join(root, INIT_TSCONFIG_FILE)),
    readJsonObject(join(root, 'package.json')),
    readJsonObject(join(root, 'node_modules/typescript/package.json')),
  ]);
  const installedTsVersion =
    installedTsPkg !== undefined && typeof installedTsPkg['version'] === 'string'
      ? installedTsPkg['version']
      : undefined;
  const useVolar = isVolarVueProject(pkg, existing, installedTsVersion);
  if (existing === undefined) {
    return {
      path: INIT_TSCONFIG_FILE,
      kind: 'create',
      before: '',
      after: useVolar ? INIT_VOLAR_TSCONFIG_TEMPLATE : INIT_TSCONFIG_TEMPLATE,
    };
  }
  let after = addExtendsEntry(existing, INIT_TSCONFIG_EXTENDS);
  if (useVolar) {
    after = addVolarPluginEntry(after, INIT_VOLAR_PLUGIN);
  }
  if (after === existing) {
    return undefined;
  }
  return { path: INIT_TSCONFIG_FILE, kind: 'update', before: existing, after };
}

/** Plans the `.gitignore` edit. */
async function planGitignore(root: string): Promise<InitChange | undefined> {
  const existing = await readOptional(join(root, '.gitignore'));
  const before = existing ?? '';
  const after = addGitignoreEntry(before);
  if (after === before) {
    return undefined;
  }
  return { path: '.gitignore', kind: existing === undefined ? 'create' : 'update', before, after };
}

/** A minimal `+`/`-`/context diff of one planned change. */
export function diffLines(change: InitChange): readonly string[] {
  const before = change.before === '' ? [] : change.before.replace(/\n$/, '').split('\n');
  const after = change.after.replace(/\n$/, '').split('\n');
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    head += 1;
  }
  let tailBefore = before.length;
  let tailAfter = after.length;
  while (tailBefore > head && tailAfter > head && before[tailBefore - 1] === after[tailAfter - 1]) {
    tailBefore -= 1;
    tailAfter -= 1;
  }

  const lines = [
    before.length === 0 ? '--- /dev/null' : `--- a/${change.path}`,
    `+++ b/${change.path}`,
  ];
  for (let index = Math.max(0, head - DIFF_CONTEXT); index < head; index += 1) {
    lines.push(` ${before[index] ?? ''}`);
  }
  for (let index = head; index < tailBefore; index += 1) {
    lines.push(`-${before[index] ?? ''}`);
  }
  for (let index = head; index < tailAfter; index += 1) {
    lines.push(`+${after[index] ?? ''}`);
  }
  for (
    let index = tailBefore;
    index < Math.min(before.length, tailBefore + DIFF_CONTEXT);
    index += 1
  ) {
    lines.push(` ${before[index] ?? ''}`);
  }
  return lines;
}

/** Reverts one already-applied change; `false` when the file could not be restored. */
async function revertChange(root: string, change: InitChange): Promise<boolean> {
  try {
    if (change.kind === 'create') {
      await rm(join(root, change.path), { force: true });
    } else {
      await writeFile(join(root, change.path), change.before, 'utf8');
    }
    return true;
  } catch {
    return false;
  }
}

/** Runs `project.init` and returns its AcidCat outcome. */
export async function executeInit(
  cwd: string,
  input: ProjectInitInput,
): Promise<Result<ProjectInitOutput, FailureConfigError>> {
  try {
    const planned = await Promise.all([planConfig(cwd), planTsconfig(cwd), planGitignore(cwd)]);
    const changes = planned.filter((change): change is InitChange => change !== undefined);
    const dryRun = input.dryRun === true;

    if (dryRun) {
      const entries: CatalogInitChange[] = changes.map((change) => ({
        path: change.path,
        kind: change.kind,
        diff: [...diffLines(change)],
      }));
      return ok({ dryRun: true, changes: entries });
    }

    const attempts = await Promise.all(
      changes.map(async (change) => {
        try {
          await writeFile(join(cwd, change.path), change.after, 'utf8');
          return { change, ok: true as const, error: undefined };
        } catch (error) {
          return { change, ok: false as const, error };
        }
      }),
    );
    const failed = attempts.find((attempt) => !attempt.ok);
    if (failed !== undefined) {
      const applied = attempts.filter((attempt) => attempt.ok).map((attempt) => attempt.change);
      const reverted = await Promise.all(applied.map((change) => revertChange(cwd, change)));
      let suffix = 'a partial write could not be restored';
      if (applied.length === 0) {
        suffix = 'nothing was written';
      } else if (reverted.every(Boolean)) {
        suffix = 'the files this run changed were restored';
      }
      return fail({
        _tag: 'ConfigError',
        code: 'FLM2001',
        message: `cannot write "${failed.change.path}": ${errorText(failed.error)} (${suffix})`,
      });
    }

    return ok({
      dryRun: false,
      changes: changes.map((change) => ({ path: change.path, kind: change.kind })),
    });
  } catch (error) {
    if (error instanceof ConfigError) {
      return fail({ _tag: 'ConfigError', code: error.code, message: error.message });
    }
    throw error;
  }
}
