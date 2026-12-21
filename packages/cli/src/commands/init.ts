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

/** Plans the tsconfig edit: created, or extended in place. */
async function planTsconfig(root: string): Promise<InitChange | undefined> {
  const existing = await readOptional(join(root, INIT_TSCONFIG_FILE));
  if (existing === undefined) {
    return {
      path: INIT_TSCONFIG_FILE,
      kind: 'create',
      before: '',
      after: INIT_TSCONFIG_TEMPLATE,
    };
  }
  const after = addExtendsEntry(existing, INIT_TSCONFIG_EXTENDS);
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

    if (changes.length === 0) {
      return ok({ dryRun, changes: [] });
    }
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
