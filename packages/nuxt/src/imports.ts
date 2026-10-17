/**
 * The generated barrel, auto-imported: every document the project declares, by the name the
 * barrel exports it under (`$flamme` for one schema, `$flamme/<client>` for each client of a
 * multi-client project), read from the manifest codegen writes beside it.
 *
 * Only the document values are auto-imported. `graphql()` is not: the compiler binds a `graphql`
 * tag through its `$flamme` import, so a component that declares a fragment imports `graphql`
 * itself. The composed route documents the generator adds are not part of the barrel and are left
 * out.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** One auto-import, in the shape Nuxt's `imports:extend` hook takes. */
export interface BarrelImport {
  readonly name: string;
  readonly from: string;
}

/** The documents a manifest lists that the barrel exports: every one but the composed ones. */
function barrelDocuments(manifest: unknown): readonly string[] {
  const documents: unknown =
    typeof manifest === 'object' && manifest !== null
      ? Reflect.get(manifest, 'documents')
      : undefined;
  if (!Array.isArray(documents)) {
    return [];
  }
  const names: string[] = [];
  for (const entry of documents) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const name: unknown = Reflect.get(entry, 'name');
    const sources: unknown = Reflect.get(entry, 'sources');
    const composed =
      Array.isArray(sources) &&
      sources.some((source) => typeof source === 'string' && source.includes('/composed/'));
    if (typeof name === 'string' && name.length > 0 && !composed) {
      names.push(name);
    }
  }
  return names;
}

/** The manifest of one generated tree, or `undefined` when codegen has not written it yet. */
async function manifestOf(directory: string): Promise<unknown> {
  const text = await readFile(join(directory, 'manifest.json'), 'utf8').catch(() => undefined);
  return text === undefined ? undefined : JSON.parse(text);
}

/**
 * The barrel's auto-imports for a generated directory, or `undefined` when a manifest it needs is
 * missing (codegen has not run yet).
 */
export async function barrelImports(
  runtimeDir: string,
  clients: readonly string[] | undefined,
): Promise<readonly BarrelImport[] | undefined> {
  const trees =
    clients === undefined
      ? [{ directory: runtimeDir, from: '$flamme' }]
      : clients.map((client) => ({
          directory: join(runtimeDir, client),
          from: `$flamme/${client}`,
        }));
  const imports: BarrelImport[] = [];
  for (const tree of trees) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one manifest per client, read in declaration order
    const manifest = await manifestOf(tree.directory);
    if (manifest === undefined) {
      return undefined;
    }
    for (const name of barrelDocuments(manifest)) {
      imports.push({ name, from: tree.from });
    }
  }
  return imports;
}
