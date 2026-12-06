import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

export const here = import.meta.dirname;
export const products = JSON.parse(readFileSync(join(here, 'products.json'), 'utf8'));
export const scratch = resolve(here, '../../.tmp');
export const read = (path) => readFileSync(path, 'utf8');
export const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

export function prepare(dir, id) {
  mkdirSync(dir, { recursive: true });
  cpSync(join(here, 'solutions', id), dir, { recursive: true });
  for (const file of ['schema.graphql', 'contract.ts'])
    cpSync(join(here, 'starter', file), join(dir, file));
  symlinkSync(join(here, 'node_modules'), join(dir, 'node_modules'), 'dir');
}

function replace(dir, file, pattern, value) {
  const path = join(dir, file);
  const source = read(path);
  const changed = source.replace(pattern, value);
  if (changed === source) throw new Error('Missing starter edit in ' + path);
  writeFileSync(path, changed);
}

export function removeTitle(dir, id) {
  const { fragment } = products[id];
  if (id === 'fate') replace(dir, fragment, /id: true, title: true/, 'id: true');
  else replace(dir, fragment, /(fragment Card_summary on Card\s*\{\s*id)\s+title\b/, '$1');
}

export function startTask(dir, id) {
  prepare(dir, id);
  removeTitle(dir, id);
  replace(dir, 'app.ts', /c\.req\.param\('id'\)/, "'1'");
  const { mutation } = products[id];
  if (id === 'fate')
    replace(dir, mutation, /(client\.mutations\.card\.rename\([^\n]*?), view: cardView/, '$1');
  else
    replace(
      dir,
      mutation,
      /(mutation \w+[\s\S]*?renameCard\([^)]*\)\s*\{\s*)\.\.\.Card_summary/,
      '$1id',
    );
  const pkg = JSON.parse(read(join(dir, 'package.json')));
  pkg.scripts.smoke = 'node --import tsx smoke.mjs .';
  save(join(dir, 'package.json'), pkg);
  cpSync(join(here, 'smoke.mjs'), join(dir, 'smoke.mjs'));
  cpSync(join(here, 'scenario.mjs'), join(dir, 'scenario.mjs'));
  mkdirSync(join(dir, 'starter'));
  cpSync(join(here, 'starter/schema.graphql'), join(dir, 'starter/schema.graphql'));
}
