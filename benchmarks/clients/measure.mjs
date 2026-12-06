import { writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exercise } from './scenario.mjs';

const { createApp } = await import(pathToFileURL(resolve(process.argv[2], 'app.ts')));
const journeys = 100;
for (let seed = 0; seed < 25; seed++) await exercise(createApp, seed);
let resolvers = 0;
let verifiedReads = 0;
let cachedMs = 0;
const profilePath = process.argv[3];
const profiler = new Session();
if (profilePath) {
  profiler.connect();
  await profiler.post('Profiler.enable');
  await profiler.post('Profiler.start');
}
const start = performance.now();
for (let seed = 25; seed < journeys + 25; seed++) {
  const { calls, reads, cachedReadMs } = await exercise(createApp, seed);
  resolvers += calls.length;
  verifiedReads += reads.length;
  cachedMs += cachedReadMs;
}
const elapsedMs = performance.now() - start;
if (profilePath) {
  const { profile } = await profiler.post('Profiler.stop');
  profiler.disconnect();
  writeFileSync(profilePath, JSON.stringify(profile));
}
console.log(
  JSON.stringify({
    journeys,
    resolvers,
    verifiedReads,
    msPerCachedRoute: cachedMs / (journeys * 2),
    errors: 0,
    elapsedMs,
    msPerJourney: elapsedMs / journeys,
  }),
);
