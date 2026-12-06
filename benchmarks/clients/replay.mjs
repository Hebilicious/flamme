import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import { here, read, prepare, products, removeTitle, save, scratch } from './fixtures.mjs';

function command(cwd, bin, args) {
  const result = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  if (result.error) throw result.error;
  return { status: result.status, output: (result.stdout + result.stderr).trim() };
}

function success(result) {
  if (result.status !== 0) throw new Error(result.output);
  return result.output;
}

export function verify(dir) {
  const generate = command(dir, 'pnpm', ['run', 'generate']);
  if (generate.status !== 0) return { failed: 'generate', diagnostic: generate.output };
  const types = command(dir, 'pnpm', [
    'exec',
    'tsc',
    '--strict',
    '--noEmit',
    '-p',
    'tsconfig.json',
  ]);
  if (types.status !== 0) return { failed: 'typecheck', diagnostic: types.output };
  const smoke = command(dir, process.execPath, ['--import', 'tsx', join(here, 'smoke.mjs'), dir]);
  if (smoke.status !== 0) return { failed: 'routes', diagnostic: smoke.output };
  return {
    observed: JSON.parse(smoke.output.split('\n').findLast((line) => line.startsWith('{'))),
  };
}

function replay(measure) {
  mkdirSync(scratch, { recursive: true });
  const work = mkdtempSync(join(scratch, 'card-reference-'));
  const ids = Object.keys(products);
  const results = {
    node: process.version,
    cpu: cpus()[0].model,
    load: loadavg(),
    samples: {},
    verification: {},
    order: [],
  };
  try {
    for (const id of ids) {
      const dir = join(work, id);
      prepare(dir, id);
      const proof = verify(dir);
      if (proof.failed) throw new Error(id + ': ' + proof.diagnostic);
      results.verification[id] = proof;
      results.samples[id] = [];
      console.log(id, 'passed');
    }
    if (measure) {
      for (let i = 0; i < ids.length; i++) {
        const order = ids.slice(i).concat(ids.slice(0, i));
        results.order.push(order);
        for (const id of order) {
          const dir = join(work, id);
          const output = success(
            command(dir, process.execPath, ['--import', 'tsx', join(here, 'measure.mjs'), dir]),
          );
          results.samples[id].push(
            JSON.parse(output.split('\n').findLast((line) => line.startsWith('{'))),
          );
        }
      }
    }
    for (const id of ids) {
      const dir = join(work, 'control', id);
      prepare(dir, id);
      removeTitle(dir, id);
      success(command(dir, 'pnpm', ['run', 'generate']));
      const control = command(dir, 'pnpm', [
        'exec',
        'tsc',
        '--strict',
        '--noEmit',
        '-p',
        'tsconfig.json',
      ]);
      const missing = control.output
        .split('\n')
        .filter((line) => line.includes("Property 'title' does not exist"));
      if (control.status === 0 || !missing.length)
        throw new Error(id + ' missing-title control failed: ' + control.output);
      results.verification[id].missingTitle = missing;
    }
    if (measure) {
      results.profiles = {};
      for (const id of ids) {
        const dir = join(work, 'profile', id);
        prepare(dir, id);
        success(command(dir, 'pnpm', ['run', 'generate']));
        const path = join(dir, 'cpu.json');
        success(
          command(dir, process.execPath, ['--import', 'tsx', join(here, 'measure.mjs'), dir, path]),
        );
        const profile = JSON.parse(read(path));
        const graphQLNodes = new Set(
          profile.nodes
            .filter((node) => node.callFrame.url.includes('/node_modules/graphql/'))
            .map((node) => node.id),
        );
        results.profiles[id] = {
          samples: profile.samples.length,
          graphqlServerAndClientLibrary: profile.samples.filter((node) => graphQLNodes.has(node))
            .length,
        };
      }
      results.loadAtEnd = loadavg();
      const output = join(mkdtempSync(join(scratch, 'card-performance-')), 'performance.json');
      save(output, results);
      console.log(output);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) replay(process.argv.includes('--measure'));
