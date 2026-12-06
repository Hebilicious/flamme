import { deepStrictEqual } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { here, products, read, scratch, startTask } from './fixtures.mjs';
import { verify } from './replay.mjs';

function submitFiles(id) {
  return [
    ...readdirSync(join(here, 'solutions', id)),
    'schema.graphql',
    'starter/schema.graphql',
    'contract.ts',
    'scenario.mjs',
    'smoke.mjs',
  ];
}

function judge(clean, id, edits) {
  const allowed = new Set([
    'app.ts',
    products[id].fragment,
    products[id].mutation,
    ...readdirSync(join(here, 'solutions', id)).filter((file) => file.endsWith('.graphql')),
  ]);
  for (const [file, source] of Object.entries(edits)) {
    if (source === null) return { failed: 'missing file', file };
    if (!allowed.has(file)) return { failed: 'modified input', file };
    writeFileSync(join(clean, file), source);
  }
  return verify(clean);
}

export function score(dir, id, output) {
  const clean = join(output, 'judged', id);
  startTask(clean, id);
  const edits = {};
  for (const file of submitFiles(id)) {
    const path = join(dir, file);
    const source = existsSync(path) ? read(path) : null;
    if (source !== read(join(clean, file))) edits[file] = source;
  }
  return { edits, ...judge(clean, id, edits) };
}

if (process.argv[1] === import.meta.filename) {
  const records = JSON.parse(read(join(here, 'results/agents.json')));
  mkdirSync(scratch, { recursive: true });
  const output = mkdtempSync(join(scratch, 'card-submissions-'));
  try {
    for (const id of Object.keys(products)) {
      const expected = records[id].verification;
      const clean = join(output, id);
      startTask(clean, id);
      const actual = judge(clean, id, expected.edits);
      deepStrictEqual(actual.failed, expected.failed);
      deepStrictEqual(actual.file, expected.file);
      if (actual.observed) {
        for (const key of ['calls', 'reads', 'requests'])
          deepStrictEqual(actual.observed[key], expected.observed[key]);
      }
      console.log(id, actual.failed ?? 'passed');
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}
