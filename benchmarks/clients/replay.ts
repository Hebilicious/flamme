import assert from 'node:assert/strict';
import type { BundleSize } from './bundle.ts';
import { measureBundle } from './bundle.ts';
import type { Direct } from './direct.ts';
import type { Profiler } from 'node:inspector';
import type { Batch } from './measure.ts';
import { workloads, type exercise } from './scenario.ts';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import {
  benchmarkVersions,
  here,
  read,
  prepare,
  prepareAdapter,
  removeAdapterTitle,
  products,
  removeTitle,
  save,
  scratch,
} from './fixtures.ts';

function command(cwd: string, bin: string, args: string[]) {
  const start = performance.now();
  const result = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  if (result.error) throw result.error;
  return {
    ms: performance.now() - start,
    status: result.status,
    output: (result.stdout + result.stderr).trim(),
  };
}

function success(result: ReturnType<typeof command>) {
  if (result.status !== 0) throw new Error(result.output);
  return result.output;
}

export function verify(dir: string) {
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
  const smoke = command(dir, process.execPath, ['--import', 'tsx', join(here, 'smoke.ts'), dir]);
  if (smoke.status !== 0) return { failed: 'routes', diagnostic: smoke.output };
  const observed: Awaited<ReturnType<typeof exercise>> = JSON.parse(
    smoke.output.split('\n').findLast((line) => line.startsWith('{'))!,
  );
  return {
    generateMs: generate.ms,
    typecheckMs: types.ms,
    observed,
  };
}

const clientArgs = ['exec', 'tsc', '--strict', '--noEmit', '-p', 'tsconfig.client.json'];

function directRun(dir: string, id: string, audit: boolean) {
  prepareAdapter(dir, id);
  const check = command(dir, 'pnpm', clientArgs);
  success(check);
  if (audit) {
    const files = success(command(dir, 'pnpm', [...clientArgs, '--listFilesOnly'])).split('\n');
    assert(files.includes(join(dir, 'adapter.ts')));
    assert(!files.includes(join(dir, 'app.ts')));
    assert(!files.some((file) => file.includes('/node_modules/hono/')), 'Hono in client program');
  }
  const output = success(
    command(dir, process.execPath, ['--import', 'tsx', join(here, 'direct.ts'), dir]),
  );
  const direct: Direct = JSON.parse(output.split('\n').findLast((line) => line.startsWith('{'))!);
  return { direct, clientTypecheckMs: check.ms };
}

export type Sample = {
  direct: Direct;
  clientTypecheckMs: number;
  hot: Batch;
  warm: Batch;
  large: Batch;
  detail: Batch;
  collection: Batch;
  generateMs: number;
  typecheckMs: number;
};
export type Run = {
  workloads: typeof workloads;
  node: string;
  cpu: string;
  revision: string;
  packages: Record<string, string>;
  load: number[];
  loadAtEnd: number[];
  samples: Record<string, Sample[]>;
  order: string[][];
  verification: Record<
    string,
    {
      observed: Awaited<ReturnType<typeof exercise>>;
      missingTitle: string[];
      missingClientTitle: string[];
    }
  >;
  profiles: Record<string, { samples: number; graphqlServerAndClientLibrary: number }>;
  bundles: Record<string, BundleSize>;
};

async function replay(measure: boolean) {
  mkdirSync(scratch, { recursive: true });
  const work = mkdtempSync(join(scratch, 'card-reference-'));
  const ids = Object.keys(products);
  const results: Run = {
    workloads,
    ...benchmarkVersions(),
    profiles: {},
    bundles: {},
    loadAtEnd: [],
    node: process.version,
    cpu: cpus()[0]!.model,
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
      directRun(dir, id, true);
      results.verification[id] = {
        observed: proof.observed!,
        missingTitle: [],
        missingClientTitle: [],
      };
      results.samples[id] = [];
      console.log(id, 'passed');
    }
    if (measure) {
      for (let i = 0; i < ids.length; i++) {
        const order = ids.slice(i).concat(ids.slice(0, i));
        results.order.push(order);
        for (const id of order) {
          const dir = join(work, String(i), id);
          prepare(dir, id);
          const proof = verify(dir);
          if (proof.failed) throw new Error(id + ': ' + proof.diagnostic);
          const output = success(
            command(dir, process.execPath, ['--import', 'tsx', join(here, 'measure.ts'), dir]),
          );
          results.samples[id]!.push({
            ...JSON.parse(output.split('\n').findLast((line) => line.startsWith('{'))!),
            ...directRun(dir, id, false),
            generateMs: proof.generateMs,
            typecheckMs: proof.typecheckMs,
          });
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
      results.verification[id]!.missingTitle = missing;
      prepareAdapter(dir, id);
      removeAdapterTitle(dir, id);
      const negative = command(dir, 'pnpm', clientArgs);
      const diagnostic = negative.output
        .split('\n')
        .filter((line) => line.includes("Property 'title' is missing"));
      if (negative.status === 0 || !diagnostic.length)
        throw new Error(id + ' missing client title control failed: ' + negative.output);
      results.verification[id]!.missingClientTitle = diagnostic;
    }
    if (measure) {
      for (const id of ids) {
        const dir = join(work, 'profile', id);
        prepare(dir, id);
        success(command(dir, 'pnpm', ['run', 'generate']));
        const path = join(dir, 'cpu.json');
        success(
          command(dir, process.execPath, ['--import', 'tsx', join(here, 'measure.ts'), dir, path]),
        );
        const profile: Profiler.Profile = JSON.parse(read(path));
        const graphQLNodes = new Set(
          profile.nodes
            .filter((node) => node.callFrame.url.includes('/node_modules/graphql/'))
            .map((node) => node.id),
        );
        results.profiles[id] = {
          samples: profile.samples!.length,
          graphqlServerAndClientLibrary: profile.samples!.filter((node) => graphQLNodes.has(node))
            .length,
        };
        prepareAdapter(dir, id);
      }
      const bundleEntries = await Promise.all(
        ids.map(async (id) => [id, await measureBundle(join(work, 'profile', id))] as const),
      );
      results.bundles = Object.fromEntries(bundleEntries);
      results.loadAtEnd = loadavg();
      const output = join(mkdtempSync(join(scratch, 'card-performance-')), 'performance.json');
      save(output, results);
      console.log(output);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) await replay(process.argv.includes('--measure'));
