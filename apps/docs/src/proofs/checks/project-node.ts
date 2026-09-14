/**
 * The filesystem and process half of the CLI proofs: a temporary project, and the child process that
 * runs `flamme check` in it.
 *
 * This module is imported lazily, and only by a check that already knows it is in Node, so the browser
 * bundle never contains a `node:fs` import. `project.ts` holds the shapes the checks read and the one
 * function that uses this one.
 */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { Finished, Project } from './project.js';

/** The schema both projects compile against: one type, one key field, nothing else. */
const SCHEMA = `type Query {
  page(slug: String!): Page
}

type Page {
  slug: String!
  title: String!
}
`;

/** The config both projects use. `compiler: 'ts'` keeps the run independent of the native backend. */
const CONFIG = `export default {
  compiler: 'ts',
  schemaPath: './schema.graphql',
  include: ['src/**/*.gql'],
};
`;

/** Writes a project with the given document, in a fresh temporary directory. */
export async function writeProject(document: string): Promise<Project> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-docs-check-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await Promise.all([
    writeFile(join(root, 'schema.graphql'), SCHEMA, 'utf8'),
    writeFile(join(root, 'flamme.config.ts'), CONFIG, 'utf8'),
    writeFile(join(root, 'src/Page.gql'), document, 'utf8'),
  ]);
  return {
    root,
    dispose: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** The executable `@flamme/cli` publishes, resolved from the package the app depends on. */
function executable(): string {
  return new URL('bin.js', import.meta.resolve('@flamme/cli')).pathname;
}

/** Splits one stream into lines, dropping the trailing empty one. */
function splitLines(text: string): string[] {
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return trimmed === '' ? [] : trimmed.split('\n');
}

/** The exit code a failed `execFile` call carries, or `4` (the CLI's internal error) when it has none. */
function exitCodeOf(error: unknown): number {
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'number' ? code : 4;
}

/** One stream of a failed `execFile` call, or `''` when the error carries none. */
function streamOf(error: unknown, name: 'stdout' | 'stderr'): string {
  const value: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, name) : null;
  return typeof value === 'string' ? value : '';
}

/** Runs `flamme check` in one project through the published binary. */
export async function runCheck(root: string, json: boolean): Promise<Finished> {
  const execFileAsync = promisify(execFile);
  const args = json ? [executable(), 'check', '--json'] : [executable(), 'check'];
  try {
    const result = await execFileAsync(process.execPath, args, { cwd: root, env: process.env });
    return { code: 0, out: splitLines(result.stdout), err: splitLines(result.stderr) };
  } catch (error) {
    // A non-zero exit is `execFile`'s rejection, and both streams are on the error.
    return {
      code: exitCodeOf(error),
      out: splitLines(streamOf(error, 'stdout')),
      err: splitLines(streamOf(error, 'stderr')),
    };
  }
}
