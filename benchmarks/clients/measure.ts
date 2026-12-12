/* oxlint-disable no-await-in-loop */
import { writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exercise, workloads, type CreateApp } from './scenario.ts';

async function measure(createApp: CreateApp, workload: typeof workloads.detail) {
  const { journeys, warmup, cards, updates } = workload;
  for (let seed = 0; seed < warmup; seed++) await exercise(createApp, seed, workload);
  let resolvers = 0;
  let verifiedReads = 0;
  let cachedMs = 0;
  let loadMs = 0;
  let renameMs = 0;
  const start = performance.now();
  for (let seed = warmup; seed < journeys + warmup; seed++) {
    const result = await exercise(createApp, seed, workload);
    resolvers += result.calls.length;
    verifiedReads += result.reads.length;
    cachedMs += result.cachedReadMs;
    loadMs += result.loadMs;
    renameMs += result.renameMs;
  }
  const elapsedMs = performance.now() - start;
  const cachedReads = verifiedReads - cards * journeys;
  return {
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
const detail = await measure(createApp, workloads.detail);
const collection = await measure(createApp, workloads.collection);
if (profilePath) {
  const { profile } = await profiler.post('Profiler.stop');
  profiler.disconnect();
  writeFileSync(profilePath, JSON.stringify(profile));
}
console.log(JSON.stringify({ detail, collection }));
