import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

export const here = import.meta.dirname;
export type Product = { name: string; fragment: string; mutation: string; docs: string };
export const products: Record<string, Product> = JSON.parse(
  readFileSync(join(here, 'products.json'), 'utf8'),
);
export const scratch = resolve(here, '../../.tmp');
export const read = (path: string) => readFileSync(path, 'utf8');
export const save = (path: string, value: unknown) =>
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

export function benchmarkVersions(): { revision: string; packages: Record<string, string> } {
  return {
    revision: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(),
    packages: Object.fromEntries(
      Object.keys(JSON.parse(read(join(here, 'package.json'))).dependencies)
        .filter((name) => !name.startsWith('@flamme/'))
        .map((name) => [
          name,
          JSON.parse(read(join(here, 'node_modules', name, 'package.json'))).version,
        ]),
    ),
  };
}

export function stackVersion(
  id: string,
  { revision, packages }: ReturnType<typeof benchmarkVersions>,
) {
  const version = (name: string) => {
    const value = packages[name];
    if (!value) throw new Error('Missing benchmark version for ' + name);
    return value;
  };
  switch (id) {
    case 'flamme':
      return revision;
    case 'relay':
      return `Compiler ${version('relay-compiler')} · Runtime ${version('relay-runtime')}`;
    case 'houdini':
      return version('houdini');
    case 'fate':
      return version('@nkzw/fate');
    case 'apollo':
      return `CLI ${version('@graphql-codegen/cli')} · Preset ${version('@graphql-codegen/client-preset')} · Apollo ${version('@apollo/client')}`;
    case 'tada':
      return `tada ${version('gql.tada')} · urql ${version('@urql/core')} · Graphcache ${version('@urql/exchange-graphcache')}`;
    default:
      throw new Error('Unknown stack ' + id);
  }
}

export const generateCommands: Record<string, readonly string[]> = {
  apollo: ['graphql-codegen', '--config', 'codegen.yml'],
  fate: ['fate', 'generate'],
  flamme: ['flamme-static'],
  houdini: ['houdini', 'generate'],
  relay: ['relay-compiler', '--noWatchman'],
  tada: ['gql-tada', 'generate', 'output'],
};

export function generateCommand(id: string): readonly string[] {
  const args = generateCommands[id];
  if (!args) throw new Error('Unknown stack ' + id);
  return args;
}

export function prepare(dir: string, id: string) {
  mkdirSync(dir, { recursive: true });
  cpSync(join(here, 'solutions', id), dir, { recursive: true });
  for (const file of ['schema.graphql', 'contract.ts'])
    cpSync(join(here, 'starter', file), join(dir, file));
  symlinkSync(join(here, 'node_modules'), join(dir, 'node_modules'), 'dir');
}

export function prepareAdapter(dir: string, id: string) {
  cpSync(join(here, 'starter/api.ts'), join(dir, 'api.ts'));
  cpSync(join(here, 'adapters', id + '.ts'), join(dir, 'adapter.ts'));
  const config: { files: string[] } = JSON.parse(read(join(dir, 'tsconfig.json')));
  save(join(dir, 'tsconfig.client.json'), {
    extends: './tsconfig.json',
    files: ['adapter.ts', ...config.files.filter((file) => file.endsWith('.d.ts'))],
  });
}

export function removeAdapterTitle(dir: string, id: string) {
  if (id === 'fate') replace(dir, 'adapter.ts', /id: true, title: true/, 'id: true');
}

function replace(dir: string, file: string, pattern: RegExp, value: string) {
  const path = join(dir, file);
  const source = read(path);
  const changed = source.replace(pattern, value);
  if (changed === source) throw new Error('Missing starter edit in ' + path);
  writeFileSync(path, changed);
}

export function removeTitle(dir: string, id: string) {
  const { fragment } = products[id]!;
  if (id === 'fate') replace(dir, fragment, /id: true, title: true/, 'id: true');
  else replace(dir, fragment, /(fragment Card_summary on Card\s*\{\s*id)\s+title\b/, '$1');
}

export function startTask(dir: string, id: string) {
  prepare(dir, id);
  removeTitle(dir, id);
  replace(dir, 'app.ts', /c\.req\.param\('id'\)/, "'1'");
  const { mutation } = products[id]!;
  if (id === 'fate')
    replace(dir, mutation, /(client\.mutations\.card\.rename\([^\n]*?), view: cardView/, '$1');
  else
    replace(
      dir,
      mutation,
      /(mutation \w+[\s\S]*?renameCard\([^)]*\)\s*\{\s*)\.\.\.Card_summary/,
      '$1id',
    );
  cpSync(join(here, 'smoke.ts'), join(dir, 'smoke.ts'));
  cpSync(join(here, 'scenario.ts'), join(dir, 'scenario.ts'));
  mkdirSync(join(dir, 'starter'));
  cpSync(join(here, 'starter/schema.graphql'), join(dir, 'starter/schema.graphql'));
}
