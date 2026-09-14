/**
 * Regenerates the frozen oracle snapshots the validation parity test reads.
 *
 *   node crates/flamme-core/tests/fixtures/make_validate_oracle.mjs
 *
 * For every `validate_*` fixture project it runs the real compiler oracle
 * (`crates/flamme-core/tests/oracle.mjs`, which resolves the config, indexes the
 * schema, extracts and validates exactly like `flamme check`) and writes the
 * diagnostics, verbatim and in order, to `<fixture>/expected.json`.
 *
 * `expected.json` is what `crates/flamme-core/tests/validate_parity.rs` compares the
 * Rust port against, so the parity run needs no Node. The oracle's build banner can
 * share stdout with the JSON when `packages/core/dist` is stale, so the JSON is
 * taken from the last top-level `{` line.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const oracle = join(here, '..', 'oracle.mjs');

const projects = readdirSync(here, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith('validate_'))
  .map((entry) => entry.name)
  .sort();

for (const name of projects) {
  const project = join(here, name);
  const run = spawnSync(process.execPath, [oracle, project], { encoding: 'utf8' });
  if (run.status !== 0) {
    process.stderr.write(`oracle failed for ${name}:\n${run.stderr}\n`);
    process.exit(1);
  }
  const lines = run.stdout.split('\n');
  const start = lines.lastIndexOf('{');
  if (start < 0) {
    process.stderr.write(`no JSON for ${name}:\n${run.stdout}\n`);
    process.exit(1);
  }
  const parsed = JSON.parse(lines.slice(start).join('\n'));
  writeFileSync(
    join(project, 'expected.json'),
    `${JSON.stringify(parsed.diagnostics, null, 1)}\n`,
  );
  process.stdout.write(`${name}: ${parsed.diagnostics.length} diagnostics\n`);
}
