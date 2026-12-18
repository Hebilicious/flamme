import { deepStrictEqual } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { here, products, read, scratch, startTask } from './fixtures.ts';
import { verify } from './replay.ts';

type Edits = Record<string, string | null>;
function submitFiles(id: string) {
  return [
    ...readdirSync(join(here, 'solutions', id)),
    'schema.graphql',
    'starter/schema.graphql',
    'contract.ts',
    'scenario.ts',
    'smoke.ts',
  ];
}

function judge(clean: string, id: string, edits: Edits) {
  const allowed = new Set([
    'app.ts',
    products[id]!.fragment,
    products[id]!.mutation,
    ...readdirSync(join(here, 'solutions', id)).filter((file) => file.endsWith('.graphql')),
  ]);
  for (const [file, source] of Object.entries(edits)) {
    if (source === null) return { failed: 'missing file', file };
    if (!allowed.has(file)) return { failed: 'modified input', file };
    writeFileSync(join(clean, file), source);
  }
  return verify(clean, id);
}

export function score(dir: string, id: string, output: string) {
  const clean = join(output, 'judged', id);
  startTask(clean, id);
  const edits: Edits = {};
  for (const file of submitFiles(id)) {
    const path = join(dir, file);
    const source = existsSync(path) ? read(path) : null;
    if (source !== read(join(clean, file))) edits[file] = source;
  }
  return { edits, ...judge(clean, id, edits) };
}

function replayCohort(file: string, ids = Object.keys(products)) {
  const records = JSON.parse(read(join(here, 'results', file)));
  mkdirSync(scratch, { recursive: true });
  const output = mkdtempSync(join(scratch, 'card-submissions-'));
  try {
    for (const id of ids) {
      const expected = records[id].verification;
      const clean = join(output, id);
      startTask(clean, id);
      const actual = judge(clean, id, expected.edits);
      deepStrictEqual(actual.failed, expected.failed);
      if ('file' in actual) deepStrictEqual(actual.file, expected.file);
      if ('observed' in actual && actual.observed) {
        for (const key of ['calls', 'reads', 'requests'] as const)
          deepStrictEqual(actual.observed[key], expected.observed[key]);
      }
      console.log(file, id, actual.failed ?? 'passed');
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) {
  replayCohort('agents.json');
  replayCohort('muse.json');
  replayCohort('guide-dsh.json', ['flamme']);
  replayCohort('guide-muse.json', ['flamme']);
}
