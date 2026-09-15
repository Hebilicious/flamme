/**
 * The shared compile harness for the core suites.
 *
 * Every suite that used to drive the TypeScript pipeline (`loadSchema` →
 * `extractProject` → `validateProject` → `buildIr` → `emitTree`) compiles through
 * this instead: one call to `generate()` writes the tree the Rust compiler returned
 * and one call to `compileDocuments()` returns the compiler's own IR and
 * diagnostics. The facts the old helpers asserted (the IR fields, the emitted
 * bytes, the diagnostics) are the same facts; the compiler that produces them is the
 * only one there is.
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import {
  compileDocuments,
  generate,
  type CompiledArtifact,
  type GenerateOptions,
} from '../src/generate.js';
import type { IrDocument } from '../src/ir.js';
import type { SchemaIndex } from '../src/schema.js';
import { createFixtureProject } from './fixtures.js';

/** One compiled fixture project: the compiler's documents plus the tree it wrote. */
export interface CompiledFixture {
  /** The resolved config, whose `runtimeDir` holds the generated tree. */
  readonly config: ResolvedConfig;
  /** The compiler's IR documents, in extraction order. */
  readonly documents: readonly IrDocument[];
  /** The artifact metadata `manifest.json` and the drivers describe. */
  readonly artifacts: readonly CompiledArtifact[];
  readonly diagnostics: readonly Diagnostic[];
  /**
   * The schema surface the compiler indexed, as the read-only inspectors read it
   * (`keyFieldsForType` and friends). `undefined` when the schema never indexed.
   */
  readonly schema: SchemaIndex | undefined;
  /** The generated tree, keyed by path relative to `runtimeDir`. */
  readonly tree: ReadonlyMap<string, string>;
  /** One generated file's bytes; throws when the run wrote none. */
  file(path: string): string;
  /** One artifact module's bytes (`artifacts/Info.ts`). */
  artifact(name: string): string;
  /** One compiled document, by name. */
  document(name: string): IrDocument;
  dispose(): Promise<void>;
}

/** The options the harness passes through to `generate`. */
export interface FixtureOptions {
  /** Extra entries of the generated tree to compare, e.g. `persisted: true`. */
  readonly generate?: GenerateOptions;
  /**
   * The project-relative schema path the resolved config points at. Default
   * `schema.graphql`; the file itself comes from `files`, like every other source.
   */
  readonly schemaFile?: string;
  /** The fixture directory prefix, for a readable failure. */
  readonly prefix?: string;
}

/**
 * Compiles one fixture project: `files` (posix relative path → text), plus the
 * schema, with `extra` merged into the resolved config.
 */
export async function compileFixture(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
  options: FixtureOptions = {},
): Promise<CompiledFixture> {
  const schemaFile = options.schemaFile ?? 'schema.graphql';
  const project = await createFixtureProject(files, options.prefix);
  const config = resolveConfig(
    {
      include: ['src/**/*.{gql,graphql,ts,tsx,vue}'],
      ...extra,
      schemaPath: extra.schemaPath ?? `./${schemaFile}`,
    },
    project.root,
  );
  const generated = await generate(config, options.generate ?? {});
  const compiled = await compileDocuments(config);
  const tree = await readTree(config.runtimeDir);
  const documents = new Map(compiled.documents.map((document) => [document.name, document]));
  const file = (path: string): string => {
    const contents = tree.get(path);
    if (contents === undefined) {
      throw new Error(
        `the generated tree has no "${path}"; it has: ${[...tree.keys()].toSorted().join(', ')}`,
      );
    }
    return contents;
  };
  return {
    config,
    documents: compiled.documents,
    artifacts: generated.artifacts,
    diagnostics: compiled.diagnostics,
    schema: compiled.schema,
    tree,
    file,
    artifact(name: string): string {
      return file(`artifacts/${name}.ts`);
    },
    document(name: string): IrDocument {
      const document = documents.get(name);
      if (document === undefined) {
        throw new Error(
          `no compiled document "${name}"; the run compiled: ${[...documents.keys()].join(', ')}`,
        );
      }
      return document;
    },
    dispose: () => project.dispose(),
  };
}

/** One generated tree, keyed by path relative to its root. */
async function readTree(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the walk recurses one entry at a time
        await visit(absolute);
      } else if (entry.isFile()) {
        files.set(
          absolute.slice(root.length + 1).replaceAll('\\', '/'),
          // oxlint-disable-next-line eslint/no-await-in-loop -- the walk reads one file at a time
          await readFile(absolute, 'utf8'),
        );
      }
    }
  };
  await visit(root);
  return files;
}
