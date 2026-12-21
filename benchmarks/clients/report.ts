import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { here, products, read, stackVersion } from './fixtures.ts';
import type { LifecycleRun } from './lifecycle.ts';
import type { Run } from './replay.ts';

type Attempt = {
  id: string;
  version: string;
  stackVersion: string;
  model: string;
  effort: string;
  elapsedSeconds: number;
  modelCalls?: number;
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
    lifecycle: { type: 'string' },
    'guide-dsh': { type: 'string' },
    'guide-muse': { type: 'string' },
    muse: { type: 'string' },
    agents: { type: 'string' },
  },
});
const page = join(here, '../../apps/docs/content/client-benchmarks.md');
const chartDataPath = join(here, '../../apps/docs/src/benchmarks-data.json');
const lifePath = join(here, 'results/lifecycle.json');
const lifeSource = read(values.lifecycle ?? lifePath);
const life: LifecycleRun = JSON.parse(lifeSource);
const timingPath = join(here, 'results/performance.json');
const agentPath = join(here, 'results/agents.json');
const musePath = join(here, 'results/muse.json');
const museSource = read(values.muse ?? musePath);
const timingSource = read(values.performance ?? timingPath);
const agentSource = read(values.agents ?? agentPath);
const run: Run = JSON.parse(timingSource);

const ids = Object.keys(products);
assert.equal(run.order.length, ids.length, 'Incomplete rotation');
for (const [index, order] of run.order.entries()) {
  assert.deepEqual(order, ids.slice(index).concat(ids.slice(0, index)), 'Invalid batch order');
}
assert.equal(life.order.length, ids.length * 7, 'Incomplete lifecycle rotations');
for (const [index, order] of life.order.entries()) {
  assert.deepEqual(order, run.order[index % ids.length], 'Invalid lifecycle order');
}
const lifecycle = ids.map((id) => {
  const samples = life.samples[id];
  assert(samples && samples.length === life.order.length);
  assert.equal(new Set(samples.map((row) => row.target)).size, life.order.length);
  for (const sample of samples) {
    assert.equal(sample.cards, 128);
    assert(sample.visibleMs <= sample.commitMs);
    assert.equal(sample.hydrationRequests, 0);
    assert.equal(sample.requests, 3);
    assert.equal(sample.subscribers, 159);
    assert.equal(sample.notified, 32);
    assert(Number.isInteger(sample.callbacks) && sample.callbacks >= sample.notified);
    assert(Number.isInteger(sample.bytes) && sample.bytes > 0);
  }
  return { name: products[id]!.name, samples };
});
const keys = ['detail', 'collection', 'warm', 'large', 'hot'] as const;
const stacks = ids.map((id) => {
  const samples = run.samples[id];
  assert(
    samples &&
      samples.length === ids.length &&
      run.verification[id]?.missingTitle.some((line) =>
        line.includes("Property 'title' does not exist"),
      ) &&
      run.verification[id]?.missingClientTitle.some((line) =>
        line.includes("Property 'title' is missing"),
      ),
    'Incomplete run for ' + id,
  );
  for (const sample of samples) {
    const workload = run.workloads.collection;
    const { direct } = sample;
    assert.equal(direct.journeys, workload.journeys);
    assert.equal(direct.requests, workload.journeys * (workload.cards + workload.updates.length));
    assert.equal(direct.reads, workload.journeys * (2 * workload.cards + workload.updates.length));
    for (const timing of [
      direct.loadMs,
      direct.renameMs,
      direct.readMs,
      sample.generateMs,
      sample.typecheckMs,
      sample.clientTypecheckMs,
    ])
      assert(Number.isFinite(timing) && timing > 0, 'Invalid batch timing');
    for (const key of keys) {
      const { cards, updates, journeys, warmup, sweeps } = run.workloads[key];
      const batch = sample[key];
      if (key === 'large' || key === 'warm' || key === 'hot') {
        assert(Number.isInteger(batch.validated) && batch.validated > 0);
        assert(batch.validated <= warmup * (cards + updates.length));
      } else {
        assert.equal(batch.validated, 0);
      }
      assert.equal(batch.journeys, journeys);
      assert.equal(batch.msPerJourney, batch.elapsedMs / journeys);
      assert.equal(batch.resolvers, journeys * (cards + updates.length));
      assert.equal(
        batch.cachedReads,
        journeys * (cards * sweeps + (updates.length > 1 ? updates.length : 0)),
      );
      assert.equal(batch.verifiedReads, journeys * cards + batch.cachedReads);
    }
  }
  return { id, name: products[id]!.name, samples };
});

function table(
  label: string,
  headings: string[],
  rows: string[][],
  versionFor = (id: string) => stackVersion(id, run),
) {
  const labelled = rows.map(([name, ...cells]) => {
    const stack = stacks.find((entry) => entry.name === name);
    if (!stack) return [name, ...cells];
    const version = versionFor(stack.id);
    assert(version, 'Missing version for ' + name);
    return [
      `<span data-stack="${stack.id}"><img class="stack-icon" src="/icons/stacks/${stack.id}.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">${name}<small>${version}</small></span></span>`,
      ...cells,
    ];
  });
  const lines = [headings, headings.map(() => '---'), ...labelled].map(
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

function stats<T>(samples: T[], select: (sample: T) => number) {
  const numbers = samples.map(select).toSorted((a, b) => a - b);
  assert(
    numbers.every((n) => Number.isFinite(n) && n >= 0),
    'Invalid timing',
  );
  const middle = Math.floor(numbers.length / 2);
  const median = (numbers[middle]! + numbers[numbers.length - 1 - middle]!) / 2;
  return { median, low: numbers[0]!, high: numbers.at(-1)! };
}

let tooltipId = 0;
function range<T>(samples: T[], select: (sample: T) => number, digits = 2) {
  const { median, low, high } = stats(samples, select);
  if (low === high) return count(median);
  const id = `range-${++tooltipId}`;
  return `<span class="bench-median" tabindex="0" aria-describedby="${id}">${median.toFixed(digits)}<span role="tooltip" id="${id}">${low.toFixed(digits)}–${high.toFixed(digits)}</span></span>`;
}

const count = (value?: number | null) =>
  value === null || value === undefined ? 'Unavailable' : value.toLocaleString('en-US');
function encodingResult(key: 'plain' | 'compact') {
  const samples = life.encoding[key];
  assert.equal(samples.length, life.order.length);
  assert(samples.every(({ bytes }) => Number.isInteger(bytes) && bytes > 0));
  return [
    range(samples, (sample) => sample.bytes, 0) + ' bytes',
    range(samples, (sample) => sample.renderMs) + ' ms to render',
    range(samples, (sample) => sample.hydrationMs) + ' ms to restore',
  ].join(', ');
}

const all = stacks.flatMap(({ samples }) =>
  samples.flatMap((sample) => keys.map((key) => sample[key])),
);
const total = (key: 'journeys' | 'resolvers' | 'cachedReads') =>
  count(all.reduce((sum, batch) => sum + batch[key], 0));
const profiles = stacks.map(({ id }) => {
  const profile = run.profiles[id];
  assert(profile && profile.samples > 0, 'Missing CPU profile for ' + id);
  return (100 * profile.graphqlServerAndClientLibrary) / profile.samples;
});
const { detail, collection, warm, large, hot } = run.workloads;
function cohort(label: string, source: string, model: string) {
  const agents: Record<string, Attempt> = JSON.parse(source);
  const first = agents[ids[0]!]!;
  const rows = stacks.map(({ id, name }) => {
    const agent = agents[id];
    assert(
      agent && agent.id === id && Number.isFinite(agent.elapsedSeconds),
      'Invalid attempt for ' + id,
    );
    assert(
      agent.verification.failed || agent.verification.observed?.requests === 3,
      'Missing replay for ' + id,
    );

    assert.deepEqual(
      [agent.version, agent.model, agent.effort],
      [first.version, model, first.effort],
    );
    return [
      name,
      agent.verification.failed ?? 'Passed',
      agent.reason?.error?.code ?? agent.reason?.kind ?? String(agent.exitCode),
      count(agent.modelCalls),
      agent.elapsedSeconds.toFixed(1),
      count(agent.inputTokens),
      count(agent.cacheReadTokens),
      count(agent.outputTokens),
    ];
  });
  const passed = ids.filter((id) => !agents[id]!.verification.failed).length;
  return [
    '#### ' + label,
    '**' +
      passed +
      ' of ' +
      ids.length +
      ' submissions passed** clean generation, strict typechecking and the two-card replay. ' +
      first.version +
      ' ran ' +
      first.model +
      ' at ' +
      first.effort +
      ' effort.',
    table(
      label + ' outcomes and tokens',
      ['Stack', 'Replay', 'Run', 'Calls', 'Seconds', 'Input', 'Cache read', 'Output'],
      rows,
      (id) => agents[id]!.stackVersion,
    ),
  ];
}
const guides = ['guide-dsh', 'guide-muse'] as const;
const trials = guides.map((key, index) => {
  const path = join(here, 'results', key + '.json');
  const source = read(values[key] ?? path);
  const { flamme: trial }: Record<string, Attempt> = JSON.parse(source);
  const { flamme: control }: Record<string, Attempt> = JSON.parse(
    index === 0 ? agentSource : museSource,
  );
  assert(trial && control && trial.id === 'flamme' && trial.stackVersion);
  assert.deepEqual(
    [trial.model, trial.version, trial.effort],
    [control.model, control.version, control.effort],
  );
  assert(trial.verification.failed || trial.verification.observed?.requests === 3);
  return { key, path, source, trial };
});
const versions = run.packages;
type Sample = (typeof stacks)[number]['samples'][number];

type MetricGroup = 'Client' | 'HTTP' | 'SSR & Reactive' | 'Build & Size';

type ChartRow = {
  id: string;
  median: number;
  low: number;
  high: number;
  detail?: string;
};

type ChartWorkload = {
  id: string;
  label: string;
  group: MetricGroup;
  description: string;
  unit: string;
  digits: number;
  hasRange: boolean;
  rows: ChartRow[];
};

type Metric = {
  id: string;
  label: string;
  group: MetricGroup;
  description: string;
  select: (sample: Sample) => number;
  digits?: number;
  unit?: string;
};

type LifeSample = (typeof lifecycle)[number]['samples'][number];

type LifeMetric = {
  id: string;
  label: string;
  group: MetricGroup;
  description: string;
  select: (sample: LifeSample) => number;
  digits?: number;
  unit?: string;
};

function stackShortName(id: string): string {
  switch (id) {
    case 'flamme':
      return 'Flamme';
    case 'relay':
      return 'Relay';
    case 'houdini':
      return 'Houdini';
    case 'fate':
      return 'Fate';
    case 'apollo':
      return 'Apollo Client';
    case 'tada':
      return 'gql.tada + urql';
    default:
      throw new Error('Unknown stack ' + id);
  }
}

function stackPackages(id: string): { name: string; version: string }[] {
  const pkg = (name: string) => {
    const value = versions[name];
    assert(value, 'Missing benchmark version for ' + name);
    return { name, version: value };
  };
  switch (id) {
    case 'flamme':
      return [
        { name: '@flamme-graphql/runtime', version: `commit ${run.revision}` },
        { name: '@flamme-graphql/core', version: `commit ${run.revision}` },
        pkg('typescript'),
      ];
    case 'relay':
      return [pkg('relay-compiler'), pkg('relay-runtime'), pkg('@types/relay-runtime')];
    case 'houdini':
      return [pkg('houdini')];
    case 'fate':
      return [pkg('@nkzw/fate'), pkg('graphql-sock'), pkg('graphql')];
    case 'apollo':
      return [
        pkg('@apollo/client'),
        pkg('@graphql-codegen/cli'),
        pkg('@graphql-codegen/client-preset'),
        pkg('rxjs'),
      ];
    case 'tada':
      return [pkg('gql.tada'), pkg('@urql/core'), pkg('@urql/exchange-graphcache'), pkg('wonka')];
    default:
      throw new Error('Unknown stack ' + id);
  }
}

function buildWorkload({
  id,
  label,
  group,
  description,
  select,
  unit = 'ms',
  digits = 2,
}: Metric): ChartWorkload {
  const rows = stacks
    .map(({ id: stackId, samples }) => ({ id: stackId, ...stats(samples, select) }))
    .toSorted((a, b) => a.median - b.median);
  return { id, label, group, description, unit, digits, hasRange: true, rows };
}

function buildLifeWorkload({
  id,
  label,
  group,
  description,
  select,
  unit = 'ms',
  digits = 2,
}: LifeMetric): ChartWorkload {
  const rows = stacks
    .map(({ id: stackId }, idx) => {
      const entry = lifecycle[idx]!;
      return { id: stackId, ...stats(entry.samples, select) };
    })
    .toSorted((a, b) => a.median - b.median);
  const hasRange = rows.some((row) => row.low !== row.high);
  return { id, label, group, description, unit, digits, hasRange, rows };
}

const largeJourney = (sample: Sample) => sample.large.msPerJourney;
const load = (s: Sample) => (1000 * s.direct.loadMs) / (collection.cards * s.direct.journeys);
const rename = (s: Sample) =>
  (1000 * s.direct.renameMs) / (collection.updates.length * s.direct.journeys);
const readCache = (s: Sample) => (1000 * s.direct.readMs) / (collection.cards * s.direct.journeys);
const clientMetrics: Metric[] = [
  {
    id: 'client-load',
    label: 'Client load',
    group: 'Client',
    description:
      'Mean time to load one card from a recorded GraphQL response into the client cache.',
    select: load,
    unit: 'µs',
  },
  {
    id: 'client-rename',
    label: 'Client rename',
    group: 'Client',
    description: 'Mean time to apply one mutation and update the cache using a recorded response.',
    select: rename,
    unit: 'µs',
  },
  {
    id: 'cache-read',
    label: 'Cache read',
    group: 'Client',
    description: 'Mean time to read the ID and title of one cached card after all edits.',
    select: readCache,
    unit: 'µs',
  },
];
const httpMetrics: Metric[] = [
  {
    id: 'http-large',
    label: count(large.cards) + ' cards',
    group: 'HTTP',
    description: `Load ${count(large.cards)} cards, make ${large.updates.length} edits and reread every card on a warm server.`,
    select: largeJourney,
  },
  {
    id: 'http-two',
    label: 'Two cards',
    group: 'HTTP',
    description: 'Load two cards, rename one and reread both from cache.',
    select: (s) => s.detail.msPerJourney,
  },
  {
    id: 'http-repeated',
    label: 'Repeated edits',
    group: 'HTTP',
    description: 'Load 32 cards, rename four twice each and verify every cached title.',
    select: (s) => s.collection.msPerJourney,
  },
  {
    id: 'sustained-get',
    label: 'Sustained GET',
    group: 'HTTP',
    description: `Time per cached HTTP read across ${hot.sweeps} sweeps of ${count(hot.cards)} cards.`,
    select: (s) => s.hot.msPerCachedRoute * 1000,
    unit: 'µs',
    digits: 1,
  },
];
const lifeMetrics: LifeMetric[] = [
  {
    id: 'ssr-render',
    label: 'SSR render',
    group: 'SSR & Reactive',
    description: 'Read 128 cached cards, render HTML, and serialize the hydration payload.',
    select: (s) => s.renderMs,
    unit: 'ms',
    digits: 2,
  },
  {
    id: 'ssr-state',
    label: 'SSR state',
    group: 'SSR & Reactive',
    description: 'Serialized hydration state size embedded in SSR HTML for 128 cards.',
    select: (s) => s.bytes / 1024,
    unit: 'kB',
    digits: 1,
  },
  {
    id: 'ssr-restore',
    label: 'SSR restore',
    group: 'SSR & Reactive',
    description:
      'Hydrate a fresh client from embedded JSON and restore all 128 cards with zero network requests.',
    select: (s) => s.hydrationMs,
    unit: 'ms',
    digits: 2,
  },
  {
    id: 'reactive-fanout',
    label: 'Fan-out',
    group: 'SSR & Reactive',
    description: 'Notify 32 affected subscribers out of 159 mounted watchers on one card mutation.',
    select: (s) => s.fanoutMs * 1000,
    unit: 'µs',
    digits: 0,
  },
  {
    id: 'optimistic-rollback',
    label: 'Rollback',
    group: 'SSR & Reactive',
    description:
      'Apply an optimistic edit, receive a server error, and roll back all 128 cards cleanly.',
    select: (s) => s.rollbackMs * 1000,
    unit: 'µs',
    digits: 0,
  },
];
const buildMetrics: Metric[] = [
  {
    id: 'generate',
    label: 'Generate',
    group: 'Build & Size',
    description: 'Generate client artifacts in a clean copy of each application.',
    select: (s) => s.generateMs,
    digits: 0,
  },
  {
    id: 'client-tsc',
    label: 'Client tsc',
    group: 'Build & Size',
    description: 'Strict TypeScript check of the client adapter without Hono.',
    select: (s) => s.clientTypecheckMs,
    digits: 0,
  },
  {
    id: 'app-tsc',
    label: 'App tsc',
    group: 'Build & Size',
    description: 'Run strict TypeScript checks on each generated application.',
    select: (s) => s.typecheckMs,
    digits: 0,
  },
];
const bundleRows = stacks.map(({ id, name }) => {
  const bundle = run.bundles[id];
  assert(
    bundle &&
      Number.isInteger(bundle.minifiedBytes) &&
      bundle.minifiedBytes > 0 &&
      Number.isInteger(bundle.gzipBytes) &&
      bundle.gzipBytes > 0,
    'Missing bundle size for ' + id,
  );
  return { id, name, ...bundle };
});
const bundleWorkload: ChartWorkload = {
  id: 'bundle-gz',
  label: 'Bundle (gz)',
  group: 'Build & Size',
  description: 'Tree-shaken, minified browser ESM bundle of each client adapter (level-9 gzip).',
  unit: 'kB',
  digits: 1,
  hasRange: false,
  rows: [...bundleRows]
    .toSorted((a, b) => a.gzipBytes - b.gzipBytes)
    .map(({ id, minifiedBytes, gzipBytes }) => ({
      id,
      median: Number((gzipBytes / 1024).toFixed(2)),
      low: Number((gzipBytes / 1024).toFixed(2)),
      high: Number((gzipBytes / 1024).toFixed(2)),
      detail: `${(minifiedBytes / 1024).toFixed(1)} kB min`,
    })),
};
const chartData = {
  revision: run.revision,
  node: run.node,
  cpu: run.cpu,
  batches: run.order.length,
  lifecyclePasses: life.order.length,
  typescript: versions.typescript,
  hono: versions.hono,
  stacks: stacks.map(({ id, name }) => ({
    id,
    name,
    shortName: stackShortName(id),
    icon: `/icons/stacks/${id}.svg`,
    summaryVersion: stackVersion(id, run),
    packages: stackPackages(id),
  })),
  workloads: [
    ...clientMetrics.map(buildWorkload),
    ...httpMetrics.map(buildWorkload),
    ...lifeMetrics.map(buildLifeWorkload),
    ...buildMetrics.map(buildWorkload),
    bundleWorkload,
  ],
};
const chartDataSource = JSON.stringify(chartData, null, 2) + '\n';

const generated = [
  [
    '::: note Methodology and scope caveats',
    '- **Node-only execution:** Every timing below runs in Node with an in-process GraphQL server and Hono routes, excluding browser network latency and Vue, React, or Svelte DOM rendering.',
    '- **Scalar-only fast path:** The card workload selects unconditional scalar fields (`id`, `title`), where Flamme uses its compiled `scalarKeys` fast path; nested selections, aliases, and field arguments fall back to general traversal.',
    '- **Transport harness difference:** Apollo Client and Fate run through Fetch adapters, while Flamme, Relay, Houdini, and urql invoke the in-process GraphQL service directly.',
    '- **Bundle size trade-off:** Client bundle size is measured directly on the same adapter below ([Client bundle size](#client-bundle-size)). Built-in features (normalized cache, runtime masking, incremental delivery, compact hydration) make Flamme larger than minimal document-cache clients (`urql + Graphcache`, `Houdini`) and smaller than `Relay`, `Apollo Client`, and `Fate`.',
    ':::',
  ].join('\n'),
  `[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/${run.revision}/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/${run.revision}/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)`,
  `Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use ${run.order.length} rotated batches at Flamme commit \`${run.revision}\` (matching the SSR and reactive lifecycle measurements below). Operation times are batch averages. Overlapping ranges make close rankings unreliable.`,
  '### Direct client operations',
  `Each batch records a real GraphQL exchange, then replays the responses with ${collection.journeys} fresh clients. Each client loads ${collection.cards} cards and makes ${collection.updates.length} edits. The harness verifies every request, checks each edit and times the final sweep of ${collection.cards} cached cards. No cache read can issue a request.`,
  'The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.',
  table(
    'Direct client operations',
    ['Stack', 'Load (µs)', 'Rename (µs)', 'Cache read (µs)'],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, load),
      range(samples, rename),
      range(samples, readCache),
    ]),
  ),
  '### HTTP applications',
  `All **${stacks.length} stacks** passed five HTTP workloads using Hono ${versions.hono} and an in-process GraphQL server. Across ${total('journeys')} journeys, the server handled ${total('resolvers')} resolver calls. The apps served **${total('cachedReads')} cached reads** without a transport request. These timings include routing and response handling.`,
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
  '### Warm server and larger caches',
  `The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes ${large.updates.length} edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers ${count(large.cards + large.updates.length)} reads per large journey. A separate sustained run uses ${hot.warmup} warmup journey and ${hot.journeys} timed journey per batch, with ${hot.sweeps} full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.`,
  table(
    'Warm server workloads',
    [
      'Stack',
      count(warm.cards) + ' cards (ms)',
      count(large.cards) + ' cards (ms)',
      'Cached GET (µs)',
      'Sustained GET (µs)',
      'Documents',
    ],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.warm.msPerJourney),
      range(samples, (s) => s.large.msPerJourney),
      range(samples, (s) => s.large.msPerCachedRoute * 1000, 1),
      range(samples, (s) => s.hot.msPerCachedRoute * 1000, 1),
      range(samples, (s) => s.large.validated, 0),
    ]),
  ),
  '### Server rendering and hydration',
  'After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.',
  'Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.',
  table(
    'SSR and hydration',
    ['Stack', 'Render (ms)', 'State (bytes)', 'Restore (ms)'],
    lifecycle.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.renderMs),
      range(samples, (s) => s.bytes, 0),
      range(samples, (s) => s.hydrationMs),
    ]),
    (id) => stackVersion(id, life),
  ),
  'The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over ' +
    life.order.length +
    ' pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used ' +
    encodingResult('plain') +
    '. Compact JSON used ' +
    encodingResult('compact') +
    '. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.',
  '### Reactive updates and optimistic edits',
  'Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.',
  table(
    'Reactive and optimistic mutations',
    ['Stack', 'Fan-out (µs)', 'Callbacks', 'Pending (µs)', 'Commit (µs)', 'Rollback (µs)'],
    lifecycle.map(({ name, samples }) => [
      name,
      range(samples, (s) => 1000 * s.fanoutMs, 0),
      range(samples, (s) => s.callbacks, 0),
      range(samples, (s) => 1000 * s.visibleMs, 0),
      range(samples, (s) => 1000 * s.commitMs, 0),
      range(samples, (s) => 1000 * s.rollbackMs, 0),
    ]),
    (id) => stackVersion(id, life),
  ),
  'Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on ' +
    life.cpu +
    ' with Node ' +
    life.node +
    ' at ' +
    life.revision +
    '.',
  '### Clean builds',
  `Each batch generates artifacts in a clean app, then runs \`pnpm exec tsc --strict --noEmit\` with TypeScript ${versions.typescript} in separate processes, app first. App tsc checks Hono ${versions.hono} routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.`,
  table(
    'Clean build timings',
    ['Stack', 'Generate (ms)', 'Client tsc (ms)', 'App tsc (ms)'],
    stacks.map(({ name, samples }) => [
      name,
      range(samples, (s) => s.generateMs, 0),
      range(samples, (s) => s.clientTypecheckMs, 0),
      range(samples, (s) => s.typecheckMs, 0),
    ]),
  ),
  '### Client bundle size',
  'Each stack’s `adapter.ts` (including its generated documents, normalized cache, subscriptions, optimistic rollback, and SSR snapshot helpers, with Hono and the GraphQL server excluded) is bundled for the browser (`es2022`, `NODE_ENV=production`, tree-shaken and minified via Vite/Rolldown) and compressed with level-9 gzip.',
  table(
    'Client bundle size',
    ['Stack', 'Minified (kB)', 'Gzip (kB)', 'Minified (bytes)', 'Gzip (bytes)'],
    [...bundleRows]
      .toSorted((a, b) => a.gzipBytes - b.gzipBytes)
      .map(({ name, minifiedBytes, gzipBytes }) => [
        name,
        (minifiedBytes / 1024).toFixed(1),
        (gzipBytes / 1024).toFixed(1),
        count(minifiedBytes),
        count(gzipBytes),
      ]),
  ),
  '### Coding-agent results',
  `These archived runs were captured in an earlier coding-agent cohort (Flamme \`107a7d1\`) against the same competitor package versions and gave each agent one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.`,
  ...cohort('DeepSeek Harness', agentSource, 'opencode-go/deepseek-v4.1-flash'),
  ...cohort('Muse Code', museSource, 'muse-spark-1.3'),
  '#### Flamme runtime guide',
  'In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups used the same starter and a revised README. They ran later and could benefit from provider caches. They cannot isolate the effect of the guide.',
  table(
    'Flamme with runtime guide',
    ['Model', 'Replay', 'Calls', 'Seconds', 'Input', 'Cache read', 'Output'],
    trials.map(({ trial }) => [
      `${trial.model}<small>${trial.version} · Flamme ${trial.stackVersion}</small>`,
      trial.verification.failed ?? 'Passed',
      count(trial.modelCalls),
      trial.elapsedSeconds.toFixed(1),
      count(trial.inputTokens),
      count(trial.cacheReadTokens),
      count(trial.outputTokens),
    ]),
  ),
  '### Run details',
  `Each batch warmed up on ${detail.warmup} two-card journeys and timed ${detail.journeys}. For repeated edits it warmed up on ${collection.warmup} and timed ${collection.journeys}. With a warm server, the ${warm.cards}-card workload used ${warm.warmup} warmups and ${warm.journeys} timed journeys. The ${count(large.cards)}-card workload used ${large.warmup} warmup and ${large.journeys} timed journeys. Node ${run.node} ran on an ${run.cpu}. The one-minute load average went from ${run.load[0]} to ${run.loadAtEnd[0]}. In separate CPU profiles of the first two workloads, graphql-js accounted for ${Math.min(...profiles).toFixed(0)}–${Math.max(...profiles).toFixed(0)}% of samples across the shared server and clients.`,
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
const details = after[1]!.replaceAll(
  /<small data-version="([a-z]+)">[^<]*<\/small>/g,
  (_, id: string) => `<small data-version="${id}">${stackVersion(id, run)}</small>`,
);
const updated = before[0] + start + generated + end + details;
if (values.check) {
  assert(
    source === updated && read(chartDataPath) === chartDataSource,
    'Run pnpm exec moon run client-benchmark:report to refresh the results page',
  );
} else {
  if (values.lifecycle) writeFileSync(lifePath, lifeSource);
  if (values.performance) writeFileSync(timingPath, timingSource);
  for (const trial of trials) if (values[trial.key]) writeFileSync(trial.path, trial.source);
  if (values.muse) writeFileSync(musePath, museSource);
  if (values.agents) writeFileSync(agentPath, agentSource);
  writeFileSync(page, updated);
  writeFileSync(chartDataPath, chartDataSource);
}
