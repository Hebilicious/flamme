/**
 * Shared fixtures for the `@flamme/vite` tests: in-memory artifact indexes
 * and throwaway projects created under the test's temp directory.
 */

import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import {
  createArtifactIndex,
  type ArtifactIndex,
  type ArtifactRecord,
} from '../../src/indexes.js';

/** Builds one artifact record from the two fields the transform needs. */
export function record(
  name: string,
  overrides: Partial<Omit<ArtifactRecord, 'name'>> = {},
): ArtifactRecord {
  return {
    name,
    artifactFile: `artifacts/${name}.ts`,
    file: `/app/src/routes/${name}.gql`,
    source: `src/routes/${name}.gql`,
    ...overrides,
  };
}

/** Builds an index from short-hand records. */
export function index(...names: readonly string[]): ArtifactIndex {
  return createArtifactIndex(names.map((name) => record(name)));
}

/** One file written into a temp project. */
export interface FixtureFile {
  readonly path: string;
  readonly content: string;
}

/** A temporary project on disk. */
export interface TempProject {
  /** Absolute directory of the project root. */
  readonly dir: string;
  /** Absolute directory of the generated runtime tree. */
  readonly runtimeDir: string;
  /** Reads a project-relative file. */
  read(path: string): Promise<string>;
  /** Writes a project-relative file, creating directories. */
  write(path: string, content: string): Promise<void>;
  /** True when a project-relative path exists. */
  exists(path: string): Promise<boolean>;
  /** Every file in the project as project-relative posix path -> content. */
  tree(): Promise<Map<string, string>>;
  /** Removes the project. */
  cleanup(): Promise<void>;
}

/** Creates a temporary project directory with the given files. */
export async function createTempProject(files: readonly FixtureFile[]): Promise<TempProject> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-vite-'));
  const project: TempProject = {
    dir,
    runtimeDir: join(dir, '.flamme'),
    async read(path) {
      return readFile(join(dir, path), 'utf8');
    },
    async write(path, content) {
      const absolute = join(dir, path);
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, content, 'utf8');
    },
    async exists(path) {
      try {
        await readFile(join(dir, path));
        return true;
      } catch {
        return false;
      }
    },
    async tree() {
      const out = new Map<string, string>();
      const walk = async (directory: string): Promise<void> => {
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
        await Promise.all(
          entries.map(async (entry) => {
            const absolute = join(directory, entry.name);
            if (entry.isDirectory()) {
              await walk(absolute);
              return;
            }
            out.set(
              relative(dir, absolute).replaceAll('\\', '/'),
              await readFile(absolute, 'utf8'),
            );
          }),
        );
      };
      await walk(dir);
      return out;
    },
    async cleanup() {
      await rm(dir, { recursive: true, force: true });
    },
  };
  // One write per path, with the last entry winning: a caller that overrides a fixture by appending a
  // second entry for the same path must not race two `writeFile` calls against each other, which can
  // interleave and leave a corrupted document behind. Deduplicating first makes the parallel writes
  // safe, because no two of them touch the same file.
  const byPath = new Map<string, string>();
  for (const file of files) {
    byPath.set(file.path, file.content);
  }
  await Promise.all([...byPath].map(([path, content]) => project.write(path, content)));
  return project;
}

/** The SDL every temp project uses; small but representative. */
export const FIXTURE_SCHEMA = `type Query {
  species(id: Int!): Species
  favorites: [Species!]!
}

type Mutation {
  favorite(id: ID!): Species
}

type Species {
  id: ID!
  name: String!
  flavorText: String
}
`;

/**
 * A schema-relative config with no imports, so a temp project does not need the
 * workspace's `node_modules` to be resolvable from `/tmp`.
 */
export const FIXTURE_CONFIG = `export default {
  schema: './schema.graphql',
}
`;
