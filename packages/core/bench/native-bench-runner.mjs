/**
 * One benchmark child: loads the built compiler, resolves a project, runs one
 * `generate` and prints `{ms, maxRssKb, files, diagnostics}`.
 *
 * Run by `native-bench.mjs`; not useful on its own except for debugging:
 *
 *   node packages/core/bench/native-bench-runner.mjs '{"project":{"root":"apps/pokedex"},"backend":"rust","mode":"full"}'
 *
 * A one-edit run warms the runtime directory and (for the TypeScript backend) the
 * incremental cache with an untimed full run first, because that is the state the
 * edit run actually starts from; only the second run is measured.
 */

import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const spec = JSON.parse(process.argv[2]);

const { loadConfig, resolveConfig, generate } = await import('../dist/index.js');

const root = spec.project.root.startsWith('/')
  ? spec.project.root
  : join(REPO, spec.project.root);

const config = spec.project.configFile
  ? await loadConfig(root)
  : resolveConfig(JSON.parse(await readFile(join(root, 'flamme.config.json'), 'utf8')), root);

// A scratch generated directory per backend and corpus: gitignored, on the same
// filesystem as the checkout, and identical for the two backends being compared.
const runtimeDir = join(REPO, 'target/bench-runtime', `${spec.corpus}-${spec.backend}`);
const cache = spec.cache === true ? {} : undefined;
const resolved = { ...config, runtimeDir, compiler: spec.backend };

if (spec.mode === 'one-edit') {
  await generate(resolved, { update: true, ...(cache === undefined ? {} : { cache }) });
} else {
  // A full run starts from an empty generated directory: both backends then pay
  // the same write cost and the comparison is not about what is already on disk.
  await rm(runtimeDir, { recursive: true, force: true });
}

/** Every phase the driver reported, so the table can explain the total. */
const phases = {};
const started = performance.now();
const result = await generate(
  resolved,
  {
    update: true,
    ...(spec.mode === 'one-edit' ? { files: [spec.project.changed] } : {}),
    ...(cache === undefined ? {} : { cache }),
    onPhase: (timing) => {
      phases[timing.phase] = (phases[timing.phase] ?? 0) + timing.ms;
    },
  },
);
const ms = performance.now() - started;

process.stdout.write(
  `${JSON.stringify({
    ms,
    maxRssKb: process.resourceUsage().maxRSS,
    files: await countFiles(runtimeDir),
    written: result.written.length,
    phases,
    diagnostics: result.diagnostics.length,
  })}\n`,
);

/** The generated tree's file count. */
async function countFiles(directory) {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the walk recurses one entry at a time
      count += await countFiles(`${directory}/${entry.name}`);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}
