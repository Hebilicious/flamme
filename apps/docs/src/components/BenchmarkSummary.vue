<script setup vapor lang="ts">
import { computed, ref } from 'vue';

interface BenchmarkRow {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly display: string;
  readonly highlight?: boolean;
}

interface BenchmarkWorkload {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly rows: readonly BenchmarkRow[];
}

const workloads: readonly BenchmarkWorkload[] = [
  {
    id: 'cache-read',
    label: 'Cache read',
    summary: 'Mean time to read one cached card after mutations (lower is faster).',
    rows: [
      { id: 'flamme', label: 'Flamme', value: 1.77, display: '1.77 µs', highlight: true },
      { id: 'fate', label: 'Fate', value: 2.94, display: '2.94 µs' },
      { id: 'houdini', label: 'Houdini', value: 3.41, display: '3.41 µs' },
      { id: 'relay', label: 'Relay', value: 4.95, display: '4.95 µs' },
      { id: 'apollo', label: 'Apollo Client', value: 7.11, display: '7.11 µs' },
      { id: 'tada', label: 'urql + Graphcache', value: 26.05, display: '26.05 µs' },
    ],
  },
  {
    id: 'client-load',
    label: 'Client load',
    summary: 'Mean time to normalize and store a GraphQL query response (lower is faster).',
    rows: [
      { id: 'flamme', label: 'Flamme', value: 41.94, display: '41.94 µs', highlight: true },
      { id: 'relay', label: 'Relay', value: 59.53, display: '59.53 µs' },
      { id: 'tada', label: 'urql + Graphcache', value: 75.32, display: '75.32 µs' },
      { id: 'houdini', label: 'Houdini', value: 132.54, display: '132.54 µs' },
      { id: 'fate', label: 'Fate', value: 178.6, display: '178.60 µs' },
      { id: 'apollo', label: 'Apollo Client', value: 352.31, display: '352.31 µs' },
    ],
  },
  {
    id: 'http-1000',
    label: '1,000-card HTTP',
    summary:
      'Load 1,000 cards, apply 8 mutations, and reread every card from cache (lower is faster).',
    rows: [
      { id: 'flamme', label: 'Flamme', value: 53.76, display: '53.76 ms', highlight: true },
      { id: 'tada', label: 'urql + Graphcache', value: 85.85, display: '85.85 ms' },
      { id: 'fate', label: 'Fate', value: 115.63, display: '115.63 ms' },
      { id: 'houdini', label: 'Houdini', value: 142.81, display: '142.81 ms' },
      { id: 'relay', label: 'Relay', value: 175.43, display: '175.43 ms' },
      { id: 'apollo', label: 'Apollo Client', value: 452.97, display: '452.97 ms' },
    ],
  },
  {
    id: 'clean-build',
    label: 'Clean build',
    summary:
      'Cold schema validation and artifact compilation from a clean checkout (lower is faster).',
    rows: [
      { id: 'flamme', label: 'Flamme (Rust)', value: 46, display: '46 ms', highlight: true },
      { id: 'relay', label: 'Relay (Rust)', value: 51, display: '51 ms' },
      { id: 'tada', label: 'gql.tada', value: 114, display: '114 ms' },
      { id: 'fate', label: 'Fate', value: 256, display: '256 ms' },
      { id: 'apollo', label: 'GraphQL Codegen', value: 448, display: '448 ms' },
      { id: 'houdini', label: 'Houdini', value: 471, display: '471 ms' },
    ],
  },
];

const selectedId = ref<string>(workloads[0]!.id);
const active = computed(
  () => workloads.find((entry) => entry.id === selectedId.value) ?? workloads[0]!,
);
const maxVal = computed(() => Math.max(...active.value.rows.map((row) => row.value)));
</script>

<template>
  <div class="instrument bench-summary">
    <div class="toolbar">
      <div class="tabs" role="group" aria-label="Benchmark workload">
        <button
          v-for="workload in workloads"
          :key="workload.id"
          type="button"
          class="facet"
          :aria-pressed="active.id === workload.id"
          @click="selectedId = workload.id"
        >
          {{ workload.label }}
        </button>
      </div>
      <span class="note">Shared card workload · Node 22 · median timings</span>
    </div>

    <div class="body">
      <p class="desc">{{ active.summary }}</p>
      <div class="rows">
        <div
          v-for="row in active.rows"
          :key="row.id"
          class="row"
          :class="{ flamme: row.highlight }"
        >
          <span class="label">{{ row.label }}</span>
          <span class="track" aria-hidden="true">
            <span class="bar" :style="{ width: `${Math.max(4, (row.value / maxVal) * 100)}%` }" />
          </span>
          <strong class="value">{{ row.display }}</strong>
        </div>
      </div>
    </div>

    <div class="footer">
      <span>Zero GraphQL parser in the browser. Fastest median on 16 of 17 benchmark metrics.</span>
      <div class="links">
        <a href="/client-benchmarks">Full benchmark report ↗</a>
        <a href="/parity">Compare with Apollo, urql &amp; Relay ↗</a>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bench-summary {
  display: grid;
  overflow: hidden;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.9rem 1.2rem;
  border-bottom: 1px solid var(--border);
  background: var(--wash);
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.facet {
  font: 600 0.82rem/1 var(--sans);
  padding: 0.5rem 0.85rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-soft);
  cursor: pointer;
}
.facet[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--text-strong);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}
.note {
  font-size: 0.78rem;
  color: var(--text-faint);
}
.body {
  padding: 1.35rem 1.2rem;
}
.desc {
  margin: 0 0 1.2rem;
  font-size: 0.92rem;
  color: var(--text-soft);
}
.rows {
  display: grid;
  gap: 0.75rem;
}
.row {
  display: grid;
  grid-template-columns: minmax(9.5rem, 12rem) minmax(0, 1fr) 5.5rem;
  align-items: center;
  gap: 0.9rem;
  font-size: 0.88rem;
}
.label {
  color: var(--text-soft);
  font-weight: 500;
}
.row.flamme .label,
.row.flamme .value {
  color: var(--text-strong);
  font-weight: 700;
}
.track {
  height: 0.6rem;
  border-radius: 999px;
  background: var(--wash);
  overflow: hidden;
}
.bar {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--metal);
  transition: width 0.2s ease;
}
.row.flamme .bar {
  background: var(--accent);
}
.value {
  text-align: right;
  font-family: var(--mono);
  font-size: 0.82rem;
  color: var(--text-soft);
}
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  padding: 0.9rem 1.2rem;
  border-top: 1px solid var(--border);
  background: var(--wash);
  font-size: 0.84rem;
  color: var(--text-soft);
}
.links {
  display: flex;
  flex-wrap: wrap;
  gap: 1.1rem;
  font-weight: 650;
}
.links a {
  color: var(--accent);
  text-decoration: none;
}
.links a:hover {
  text-decoration: underline;
}
@media (max-width: 40rem) {
  .row {
    grid-template-columns: minmax(7rem, 8.5rem) minmax(0, 1fr) 4.6rem;
    gap: 0.6rem;
    font-size: 0.8rem;
  }
}
</style>
