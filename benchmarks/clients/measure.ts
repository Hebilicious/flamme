/* oxlint-disable no-await-in-loop */
import assert from 'node:assert/strict';
import type { DocumentNode } from 'graphql';
import { writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exercise, workloads, type CreateApp } from './scenario.ts';

async function measure(createApp: CreateApp, key: keyof typeof workloads) {
  const workload = workloads[key];
  const documents =
    key === 'warm' || key === 'large' || key === 'hot'
      ? new Map<string, DocumentNode>()
      : undefined;
  const { journeys, warmup, cards, updates } = workload;
  for (let seed = 0; seed < warmup; seed++) await exercise(createApp, seed, workload, documents);
  let resolvers = 0;
  let verifiedReads = 0;
  let cachedMs = 0;
  let loadMs = 0;
  let renameMs = 0;
  const validated = documents?.size ?? 0;
  const start = performance.now();
  for (let seed = warmup; seed < journeys + warmup; seed++) {
    const result = await exercise(createApp, seed, workload, documents);
    resolvers += result.calls.length;
    verifiedReads += result.reads.length;
    cachedMs += result.cachedReadMs;
    loadMs += result.loadMs;
    renameMs += result.renameMs;
  }
  const elapsedMs = performance.now() - start;
  assert.equal(documents?.size ?? 0, validated, 'Unexpected new document after warmup');
  const cachedReads = verifiedReads - cards * journeys;
  return {
    validated,
    journeys,
    resolvers,
    verifiedReads,
    cachedReads,
    elapsedMs,
    msPerJourney: elapsedMs / journeys,
    msPerLoad: loadMs / (cards * journeys),
    msPerRename: renameMs / (updates.length * journeys),
    msPerCachedRoute: cachedMs / cachedReads,
  };
}

export type Batch = Awaited<ReturnType<typeof measure>>;

const { createApp } = await import(pathToFileURL(resolve(process.argv[2]!, 'app.ts')).href);
const profilePath = process.argv[3];
const profiler = new Session();
if (profilePath) {
  profiler.connect();
  await profiler.post('Profiler.enable');
  await profiler.post('Profiler.start');
}
const detail = await measure(createApp, 'detail');
const collection = await measure(createApp, 'collection');
if (profilePath) {
  const { profile } = await profiler.post('Profiler.stop');
  profiler.disconnect();
  writeFileSync(profilePath, JSON.stringify(profile));
}
if (!profilePath) {
  const warm = await measure(createApp, 'warm');
  const large = await measure(createApp, 'large');
  const hot = await measure(createApp, 'hot');
  console.log(JSON.stringify({ detail, collection, warm, large, hot }));
}
