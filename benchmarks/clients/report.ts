import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { here, products, read } from './fixtures.ts';
import type { Run, Sample } from './replay.ts';

type Attempt = {
  id: string;
  version: string;
  model: string;
  effort: string;
  elapsedSeconds: number;
  exitCode: number | string;
  reason: { kind: string; error?: { code?: string } } | null;
  inputTokens?: number | null;
  cacheReadTokens?: number | null;
  outputTokens?: number | null;
  verification: { failed?: string; observed?: { requests: number } };
};

const { values } = parseArgs({
  options: {
    check: { type: 'boolean' },
    performance: { type: 'string' },
    agents: { type: 'string' },
  },
});
const page = join(here, '../../apps/docs/content/client-benchmarks.md');
const timingPath = join(here, 'results/performance.json');
const agentPath = join(here, 'results/agents.json');
const timingSource = read(values.performance ?? timingPath);
const agentSource = read(values.agents ?? agentPath);
const run: Run = JSON.parse(timingSource);
const agents: Record<string, Attempt> = JSON.parse(agentSource);
const ids = Object.keys(products);
assert.equal(run.order.length, ids.length, 'Incomplete rotation');
for (const [index, order] of run.order.entries()) {
  assert.deepEqual(order, ids.slice(index).concat(ids.slice(0, index)), 'Invalid batch order');
}
const stacks = ids.map((id) => {
  const samples = run.samples[id];
  const agent = agents[id];
  assert(
    agent && agent.id === id && Number.isFinite(agent.elapsedSeconds),
    'Invalid attempt for ' + id,
  );
  assert(
    agent.verification.failed || agent.verification.observed?.requests === 3,
    'Missing replay for ' + id,
  );
  assert(
    samples && samples.length === ids.length && run.verification[id]?.missingTitle.length,
    'Incomplete run for ' + id,
  );
  for (const sample of samples) {
    for (const key of ['detail', 'collection'] as const) {
      const { cards, updates, journeys } = run.workloads[key];
      const batch = sample[key];
      assert.equal(batch.journeys, journeys);
      assert.equal(batch.resolvers, journeys * (cards + updates.length));
      assert.equal(
        batch.cachedReads,
        journeys * (cards + (updates.length > 1 ? updates.length : 0)),
      );
      assert.equal(batch.verifiedReads, journeys * cards + batch.cachedReads);
    }
  }
  return { id, name: products[id]!.name, samples, agent };
});

function table(label: string, headings: string[], rows: string[][]) {
  const lines = [headings, headings.map(() => '---'), ...rows].map(
    (row) => '| ' + row.join(' | ') + ' |',
  );
  return [
    '<div class="benchmark-table" role="region" aria-label="' + label + '" tabindex="0">',
    '',
    ...lines,
    '',
    '</div>',
  ].join('\n');
}

function range(samples: Sample[], select: (sample: Sample) => number, digits = 2) {
  const numbers = samples.map(select).toSorted((a, b) => a - b);
  assert(
    numbers.every((n) => Number.isFinite(n) && n >= 0),
    'Invalid timing',
  );
  const middle = Math.floor(numbers.length / 2);
  const median = (numbers[middle]! + numbers[numbers.length - 1 - middle]!) / 2;
  const low = numbers[0]!.toFixed(digits);
  const high = numbers.at(-1)!.toFixed(digits);
  return `**${median.toFixed(digits)}** (${low}–${high})`;
}

const count = (value?: number | null) =>
  value === null || value === undefined ? 'Unavailable' : value.toLocaleString('en-US');
const all = stacks.flatMap(({ samples }) => samples.flatMap((s) => [s.detail, s.collection]));
const total = (key: 'journeys' | 'resolvers' | 'cachedReads') =>
  count(all.reduce((sum, batch) => sum + batch[key], 0));
const profiles = stacks.map(({ id }) => {
  const profile = run.profiles[id];
  assert(profile && profile.samples > 0, 'Missing CPU profile for ' + id);
  return (100 * profile.graphqlServerAndClientLibrary) / profile.samples;
});
const { detail, collection } = run.workloads;
const first = stacks[0]!.agent;
const passed = stacks.filter(({ agent }) => !agent.verification.failed).length;
const versions = run.packages;
const generated = [
  `All **${stacks.length} stacks** passed both workloads. Removing the title selection caused a type error in every app. Across ${total('journeys')} journeys, the server handled ${total('resolvers')} resolver calls. The apps served **${total('cachedReads')} cached reads** without a transport request.`,
  `Each timing shows the **median** and range of ${run.order.length} rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.`,
  table(
    'Complete workflows',
    ['Stack', 'Two cards (ms)', 'Repeated edits (ms)'],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.detail.msPerJourney),
      range(samples, (s) => s.collection.msPerJourney),
    ]),
  ),
  '### Route costs with ' + collection.cards + ' cards',
  'The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.',
  table(
    'Costs by route',
    ['Stack', 'Load (µs)', 'Rename (µs)', 'Cached GET (µs)'],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.collection.msPerLoad * 1000, 0),
      range(samples, (s) => s.collection.msPerRename * 1000, 0),
      range(samples, (s) => s.collection.msPerCachedRoute * 1000, 0),
    ]),
  ),
  '### Clean builds',
  'Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.',
  table(
    'Clean build timings',
    ['Stack', 'Generate (ms)', 'Typecheck (ms)'],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.generateMs, 0),
      range(samples, (s) => s.typecheckMs, 0),
    ]),
  ),
  '### Coding-agent results',
  `**${passed} of ${stacks.length} submissions passed** clean generation, strict typechecking and the two-card replay. DSH ${first.version} ran ${first.model} at ${first.effort} reasoning with one attempt per stack. Token counts separate uncached input, cache reads and output.`,
  table(
    'Agent outcomes and tokens',
    ['Stack', 'Replay', 'DSH', 'Seconds', 'Input', 'Cache read', 'Output'],
    stacks.map(({ name, agent }) => {
      assert.deepEqual(
        [agent.version, agent.model, agent.effort],
        [first.version, first.model, first.effort],
      );
      return [
        name,
        agent.verification.failed ?? 'Passed',
        agent.reason?.error?.code ?? agent.reason?.kind ?? String(agent.exitCode),
        agent.elapsedSeconds.toFixed(1),
        count(agent.inputTokens),
        count(agent.cacheReadTokens),
        count(agent.outputTokens),
      ];
    }),
  ),
  '### Run details',
  `Each batch warmed up on ${detail.warmup} two-card journeys and timed ${detail.journeys}. For the larger workload it warmed up on ${collection.warmup} and timed ${collection.journeys}. Node ${run.node} ran on an ${run.cpu}. The one-minute load average went from ${run.load[0]} to ${run.loadAtEnd[0]}. In separate CPU profiles, graphql-js accounted for ${Math.min(...profiles).toFixed(0)}–${Math.max(...profiles).toFixed(0)}% of samples across the shared server and clients.`,
  `The timing run used Flamme at ${run.revision}, Relay Compiler ${versions['relay-compiler']} and Runtime ${versions['relay-runtime']}, Houdini ${versions.houdini}, Fate ${versions['@nkzw/fate']}, Codegen CLI ${versions['@graphql-codegen/cli']} with client preset ${versions['@graphql-codegen/client-preset']} and Apollo Client ${versions['@apollo/client']}, and gql.tada ${versions['gql.tada']} with urql core ${versions['@urql/core']} and Graphcache ${versions['@urql/exchange-graphcache']}.`,
].join('\n\n');

const source = read(page);
const start = '## Measurements\n\n';
const end = '\n\n## How the comparison works';
const before = source.split(start);
const after = source.split(end);
assert(
  before.length === 2 && after.length === 2 && source.indexOf(start) < source.indexOf(end),
  'Expected one measurements section',
);
const updated = before[0] + start + generated + end + after[1];
if (values.check) {
  assert(
    source === updated,
    'Run pnpm exec moon run client-benchmark:report to refresh the results page',
  );
} else {
  if (values.performance) writeFileSync(timingPath, timingSource);
  if (values.agents) writeFileSync(agentPath, agentSource);
  writeFileSync(page, updated);
}
