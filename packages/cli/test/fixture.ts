/**
 * Temporary-project helpers for the CLI tests. Every fixture lives under
 * `fs.mkdtemp(tmpdir())` and is removed by {@link CliFixture.dispose}, so a test
 * never writes into the repository.
 */

import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CliIo } from '../src/index.js';

/** Minimal SDL: one query field returning a type with a usable key field. */
export const FIXTURE_SCHEMA = `type Query {
  species(id: Int!): Species
}

type Species {
  id: ID!
  name: String!
}
`;

/** The config file every fixture project starts with. */
export const FIXTURE_CONFIG = `export default {
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
};
`;

/** The one valid document every fixture project starts with. */
export const FIXTURE_QUERY = 'query Info { species(id: 1) { id name } }\n';

/** Files written into a fresh fixture unless the test overrides them. */
export const DEFAULT_FIXTURE_FILES: Readonly<Record<string, string>> = {
  'server/schema.graphql': FIXTURE_SCHEMA,
  'flamme.config.ts': FIXTURE_CONFIG,
  'src/Info.gql': FIXTURE_QUERY,
};

/**
 * Overrides for {@link createFixture}: a path maps to new contents, or to
 * `null` to leave the default file out of the project entirely.
 */
export type FixtureOverrides = Readonly<Record<string, string | null>>;

/** Absolute path of `packages/core`, the workspace dependency of the CLI. */
export const CORE_ROOT = fileURLToPath(new URL('../../core', import.meta.url));

/**
 * True when core has been built. A temp project can only import the config file
 * `init` writes (which imports `@flamme-graphql/core`) once core's `dist` exists.
 */
export function coreIsBuilt(): boolean {
  return existsSync(join(CORE_ROOT, 'dist', 'index.js'));
}

/** A temporary project directory plus the recording {@link CliIo} for it. */
export interface CliFixture {
  /** Absolute project directory the CLI runs in (passed as `io.cwd`). */
  readonly root: string;
  /** Every line the CLI wrote to stdout, in order. */
  readonly out: string[];
  /** Every line the CLI wrote to stderr, in order. */
  readonly err: string[];
  /** IO handed to `run`/`main` by the test. */
  readonly io: CliIo;
  /** Writes one project-relative file, creating parent directories. */
  write(relativePath: string, contents: string): Promise<void>;
  /** Reads one project-relative file as UTF-8 text. */
  read(relativePath: string): Promise<string>;
  /**
   * True when the project-relative path exists, file **or** directory. This is
   * a real filesystem check (`stat`), not a `readFile` probe: a directory that
   * should not be there must still be reported as existing, otherwise a
   * `check` that wrongly wrote a tree would look like it wrote nothing.
   */
  exists(relativePath: string): Promise<boolean>;
  /** Every file below `relativeDirectory`, as sorted project-relative posix paths. */
  tree(relativeDirectory?: string): Promise<string[]>;
  /** Every file below `relativeDirectory` with its exact bytes. */
  snapshot(relativeDirectory?: string): Promise<Record<string, string>>;
  /** Makes `@flamme-graphql/core` resolvable inside the fixture, as a real install would. */
  linkCore(): Promise<void>;
  /** Forgets the output recorded so far. */
  clear(): void;
  /** Removes the temporary directory. */
  dispose(): Promise<void>;
}

/** Converts a platform path to posix separators. */
export function toPosixPath(path: string): string {
  return path.split('\\').join('/');
}

async function walk(root: string, directory: string): Promise<string[]> {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? walk(root, path) : Promise.resolve([toPosixPath(path)]);
    }),
  );
  return nested.flat().toSorted();
}

/** Creates a temp project with the default fixture files plus `overrides`. */
export async function createFixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const root = await mkdtemp(join(tmpdir(), 'flamme-cli-'));
  const out: string[] = [];
  const err: string[] = [];

  const write = async (relativePath: string, contents: string): Promise<void> => {
    const absolute = join(root, relativePath);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, contents, 'utf8');
  };

  const files: Record<string, string | null> = { ...DEFAULT_FIXTURE_FILES, ...overrides };
  await Promise.all(
    Object.entries(files)
      .filter((entry): entry is [string, string] => entry[1] !== null)
      .map(([path, contents]) => write(path, contents)),
  );

  return {
    root,
    out,
    err,
    io: {
      cwd: root,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    },
    write,
    read: (relativePath) => readFile(join(root, relativePath), 'utf8'),
    exists: async (relativePath) => {
      try {
        await stat(join(root, relativePath));
        return true;
      } catch {
        return false;
      }
    },
    tree: (relativeDirectory = '') => walk(root, relativeDirectory),
    snapshot: async (relativeDirectory = '') => {
      const paths = await walk(root, relativeDirectory);
      const contents = await Promise.all(
        paths.map(async (file) => [file, await readFile(join(root, file), 'utf8')] as const),
      );
      return Object.fromEntries(contents);
    },
    linkCore: async () => {
      await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
      await symlink(CORE_ROOT, join(root, 'node_modules/@flamme-graphql/core'), 'dir');
    },
    clear: () => {
      out.length = 0;
      err.length = 0;
    },
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}

/** A project-relative posix path for a fixture tree entry. */
export function relativeTo(root: string, absolute: string): string {
  return toPosixPath(relative(root, absolute));
}
