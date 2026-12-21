<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import SourceCode from './SourceCode.vue';
import type { ProofRunResult } from '../proofs/run.js';
import type { ProofTraceEntry } from '../proofs/types.js';

const props = defineProps<{ result: ProofRunResult }>();
const traceTitle = computed(() =>
  props.result.transportMode === 'http-server' &&
  props.result.trace.some((entry) => entry.transport === 'http')
    ? 'HTTP wire trace'
    : 'Local wire trace',
);
const expanded = ref(new Set<number>());
function toggle(index: number) {
  if (!expanded.value.delete(index)) expanded.value.add(index);
}
function pretty(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
function frames(body: string) {
  return body
    .trim()
    .split(/\r?\n\r?\n/)
    .map((frame) => {
      const lines = frame.split(/\r?\n/);
      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      return {
        event: lines.find((line) => line.startsWith('event:')),
        data: data && pretty(data),
      };
    });
}
function requestMetaJson(entry: ProofTraceEntry): string {
  return JSON.stringify(
    {
      operationName: entry.operationName,
      variables: entry.variables,
      ...(entry.extensions === undefined ? {} : { extensions: entry.extensions }),
    },
    null,
    2,
  );
}
function bytes(body: string) {
  return new TextEncoder().encode(body).byteLength;
}
</script>

<template>
  <div
    class="result"
    :data-ok="result.ok"
    :data-skipped="result.skipped"
    data-testid="proof-result"
    role="status"
  >
    <div class="verdict">
      <i class="beacon" />{{ result.skipped ? 'Requires CI' : result.ok ? 'Passed' : 'Failed' }}
      <span v-if="!result.skipped">{{ result.durationMs }} ms</span>
    </div>
    <section v-if="!result.skipped" class="trace" :aria-label="traceTitle">
      <header>
        <svg
          viewBox="0 0 26 16"
          width="26"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M0 8h6l3-6 5 12 3-9 2 3h7" />
        </svg>
        {{ traceTitle }}
      </header>
      <div v-for="(entry, i) in result.trace" :key="i" class="operation">
        <div class="signature">
          <span>{{ entry.rootType }}</span><b>{{ entry.operationName }}</b>
          <samp>{{ JSON.stringify(entry.variables) }}</samp>
        </div>
        <div class="transport">
          <template v-if="entry.transport === 'http'">
            <span class="endpoint"
              >POST
              {{
                entry.endpoint ??
                (entry.rootType === 'Subscription' ? '/api/graphql/sse' : '/api/graphql')
              }}</span
            >
            <span
              v-if="entry.status !== undefined"
              class="status"
              :class="{ bad: !entry.status || entry.status >= 400 }"
              >{{
                entry.status === 0 ? 'ERR_FAILED' : entry.status === 200 ? '200 OK' : entry.status
              }}</span
            >
          </template>
          <span v-else class="origin" :class="entry.transport">
            {{ entry.transport === 'local' ? 'Offline · local' : 'In-memory harness' }}
          </span>
        </div>
        <button
          v-if="entry.transport === 'http' || entry.query || entry.responseBody"
          type="button"
          :aria-expanded="expanded.has(i)"
          @click="toggle(i)"
        >
          {{ expanded.has(i) ? 'Hide' : 'Inspect' }}
          {{ entry.rootType === 'Subscription' ? 'stream' : 'payload' }}
          <span aria-hidden="true">{{ expanded.has(i) ? '−' : '+' }}</span>
        </button>
        <div v-if="expanded.has(i)" class="payloads">
          <section>
            <h4>GraphQL document</h4>
            <SourceCode
              v-if="entry.query"
              :source="entry.query.trimEnd()"
              lang="graphql"
              tabindex="0"
            />
            <p v-else-if="entry.extensions?.['persistedQuery']" class="omitted">
              Document omitted (APQ hash-only)
            </p>
            <p v-else>No document recorded.</p>
          </section>
          <section>
            <h4>Request metadata</h4>
            <SourceCode :source="requestMetaJson(entry)" lang="json" tabindex="0" />
          </section>
          <section class="response">
            <h4>
              Response body<small v-if="entry.responseBody !== undefined"
                >{{ bytes(entry.responseBody) }} B</small
              >
            </h4>
            <div
              v-if="entry.responseBody && entry.rootType === 'Subscription'"
              class="stream"
              tabindex="0"
            >
              <div v-for="(frame, index) in frames(entry.responseBody)" :key="index">
                <b>{{ frame.event }}</b>
                <template v-if="frame.data">
                  <span>data:</span>
                  <SourceCode :source="frame.data" lang="json" />
                </template>
              </div>
            </div>
            <SourceCode
              v-else-if="entry.responseBody"
              :source="pretty(entry.responseBody)"
              lang="json"
              tabindex="0"
            />
            <p v-else>
              {{
                entry.status === 0 ? 'Network error. No response received.' : 'No body recorded.'
              }}
            </p>
          </section>
        </div>
      </div>
      <p v-if="!result.trace.length">0 transport requests recorded</p>
    </section>
    <p>{{ result.observed }}</p>
    <dl v-if="result.metrics.length">
      <div v-for="metric in result.metrics" :key="metric.label">
        <dt>{{ metric.label }}</dt>
        <dd>{{ metric.value }}</dd>
      </div>
    </dl>
    <ol v-if="result.steps.length">
      <li
        v-for="(step, i) in result.steps"
        :key="step.label"
        :style="{ animationDelay: i * 60 + 'ms' }"
      >
        <span :class="{ failed: !step.ok }" :aria-label="step.ok ? 'Passed' : 'Failed'">{{
          step.ok ? '✓' : '×'
        }}</span>
        <b>{{ step.label }}</b><small>{{ step.detail }}</small>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.result {
  --tone: var(--danger);
  overflow-wrap: anywhere;
  font-size: 0.93rem;
  line-height: 1.6;
}
.result[data-ok='true'] {
  --tone: var(--ok);
}
.result[data-skipped='true'] {
  --tone: var(--metal);
}
.trace {
  container-type: inline-size;
  margin: 0.85rem 0;
  padding: 0.8rem 0.95rem;
  border: 1px solid transparent;
  background:
    linear-gradient(var(--code-bg) 0 0) padding-box,
    var(--edge) border-box;
  border-radius: var(--radius-sm);
}
.trace header {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  color: var(--sky);
  font: 600 0.69rem/1.5 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.1em;
}
.operation {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.36rem 0.75rem;
  padding-top: 0.75rem;
  font: 0.79rem/1.5 var(--mono);
  color: var(--accent);
}
.signature,
.transport {
  display: flex;
  align-items: baseline;
  gap: 0.3rem 0.65rem;
  flex-wrap: wrap;
  grid-column: 1;
}
.signature b {
  color: var(--text-strong);
}
.signature samp {
  color: var(--text-soft);
  font: inherit;
}
.operation + .operation {
  margin-top: 0.9rem;
  border-top: 1px solid var(--border);
}
.endpoint {
  color: var(--text-soft);
  font-size: 0.74rem;
}
.status,
.origin {
  padding: 0.1rem 0.48rem;
  font-weight: 700;
  font-size: 0.72rem;
  border-radius: 6px;
  color: var(--accent);
  background: var(--wash);
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
}
.status {
  color: var(--ok);
  background: var(--ok-soft);
}
.harness {
  color: var(--violet);
}
.local {
  color: var(--sky);
}
.bad {
  color: var(--danger);
  background: var(--danger-soft);
}
.operation button {
  grid-column: 2;
  grid-row: 1 / 3;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  color: var(--accent-strong);
  background: var(--glass);
  font: 700 0.8rem var(--sans);
  padding: 0.48rem 0.75rem;
  box-shadow: var(--glint);
}
.operation button:is(:hover, [aria-expanded='true']) {
  background: var(--lit);
  border-color: var(--accent);
}
.operation button span {
  margin-left: 0.45rem;
}
.payloads {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.7rem;
  margin-top: 0.5rem;
}
.payloads section {
  background: var(--bg-raised);
  border-radius: 8px;
  border: 1px solid var(--border);
  min-width: 0;
}
.payloads h4 {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  margin: 0;
  border-bottom: 1px solid var(--border);
  padding: 0.5rem 0.75rem;
  color: var(--text-strong);
  font: 750 0.8rem var(--sans);
  border-radius: 7px 7px 0 0;
  background: var(--glass);
}
.payloads h4::before {
  content: '';
  width: 0.5rem;
  height: 0.5rem;
  background: var(--prism);
  transform: rotate(45deg);
  margin-right: 0.35rem;
}
.payloads small {
  margin: 0 0 0 auto;
  font: 0.72rem var(--mono);
  color: var(--metal);
}
.payloads .source,
.stream,
.payloads p {
  margin-block: 0.6rem;
  padding-inline: 0.75rem;
  font: 0.76rem/1.5 var(--mono);
  max-height: 7lh;
  overflow: auto;
  scrollbar-width: thin;
  color: var(--text-soft);
}
.payloads .omitted {
  color: var(--metal);
  background: var(--wash);
}
.response {
  grid-column: 2;
  grid-row: 1 / 3;
}
.response > .source,
.stream {
  max-height: 16lh;
}
.stream b {
  color: var(--accent);
}
.stream span {
  display: block;
  color: var(--sky);
  margin-top: 0.2rem;
}
.stream .source {
  max-height: none;
  padding: 0;
  margin-top: 0.2rem;
}
.stream div + div {
  padding-top: 0.65rem;
  border-top: 1px solid var(--border);
}
@container (max-width: 35rem) {
  .operation,
  .payloads {
    grid-template-columns: minmax(0, 1fr);
  }
  .operation button,
  .response {
    grid-column: 1;
    grid-row: auto;
  }
  .operation button {
    margin-top: 0.3rem;
  }
  .payloads section > .source {
    max-height: 11lh;
  }
}
.trace > p {
  font: 0.8rem/1.5 var(--mono);
  color: var(--text-soft);
}
.verdict {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  font-weight: 800;
  color: var(--tone);
}
.verdict span {
  color: var(--text-faint);
  font: 0.78rem var(--mono);
  margin-left: auto;
}
p {
  margin: 0.7rem 0 0;
}
dl {
  display: flex;
  gap: 0.55rem;
  flex-wrap: wrap;
  margin: 1.15rem 0 0;
}
dl div {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0.55rem 0.78rem;
  flex: auto;
  min-width: 0;
}
dt {
  color: var(--text-faint);
  font-size: 0.74rem;
}
dd {
  margin: 0.18rem 0 0;
  font: 600 0.8rem/1.5 var(--mono);
  color: var(--text-strong);
}
ol {
  margin: 1.5rem 0 0;
  padding: 0;
  list-style: none;
}
li {
  position: relative;
  padding: 0 0 1.05rem 2.1rem;
  animation: arrive 0.3s both;
}
li:last-child {
  padding-bottom: 0;
}
li:not(:last-child)::before {
  content: '';
  position: absolute;
  inset: 1.1rem auto -0.15rem 0.65rem;
  border-left: 1px dashed var(--border-strong);
}
li span {
  display: grid;
  place-items: center;
  position: absolute;
  left: 0;
  top: 0.1rem;
  width: 1.33rem;
  height: 1.33rem;
  background: var(--ok-soft);
  border: 1px solid currentColor;
  border-radius: 50%;
  font: 0.82rem var(--mono);
  color: var(--ok);
}
li .failed {
  background: var(--danger-soft);
  color: var(--danger);
}
li b {
  color: var(--text-strong);
  font-size: 0.9rem;
}
small {
  display: block;
  color: var(--text-soft);
  font-size: 0.84rem;
  margin-top: 0.1rem;
}
@keyframes arrive {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}
</style>
