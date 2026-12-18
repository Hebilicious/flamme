<script setup lang="ts">
import { computed } from 'vue';
import { PROOF_ENDPOINT_PREFIX } from '../sw-protocol.js';
import type { ProofRunResult } from '../proofs/run.js';

const props = defineProps<{ result: ProofRunResult }>();
const traceTitle = computed(() =>
  props.result.transportMode === 'service-worker-http' &&
  props.result.trace.some((entry) => entry.transport === 'http-sw')
    ? 'HTTP wire trace'
    : 'In-browser wire trace',
);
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
        <span>{{ entry.rootType }}</span><b>{{ entry.operationName }}</b>
        <samp>{{ JSON.stringify(entry.variables) }}</samp
        ><small v-if="entry.transport === 'http-sw'" class="endpoint"
          >POST {{ PROOF_ENDPOINT_PREFIX
          }}{{ entry.rootType === 'Subscription' ? 'sse' : 'graphql' }}</small
        >
        <small v-else>{{ entry.transport }}</small>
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
  margin: 0.85rem 0;
  padding: 0.75rem 1rem;
  border: 1px solid var(--border);
  background:
    linear-gradient(120deg, color-mix(in srgb, var(--sky) 6%, transparent), transparent),
    var(--code-bg);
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
  display: flex;
  align-items: baseline;
  gap: 0.25rem 0.7rem;
  flex-wrap: wrap;
  padding-top: 0.55rem;
  font: 0.79rem/1.5 var(--mono);
  color: var(--accent);
}
.operation b {
  color: var(--text-strong);
}
.operation samp {
  color: var(--ok);
  font: inherit;
}
.operation small {
  margin: 0 0 0 auto;
  font-size: 0.7rem;
}
.operation .endpoint {
  color: var(--sky);
  background: color-mix(in srgb, var(--sky) 9%, transparent);
  border: 1px solid color-mix(in srgb, var(--sky) 23%, transparent);
  padding: 0.16rem 0.45rem;
  border-radius: 5px;
  font-size: 0.75rem;
}
.trace p {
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
