<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue';
import { proofs } from '../content.js';
import { checkNames } from '../proofs/registry.js';
import { runProof, type ProofRunResult } from '../proofs/run.js';
import PrismConsole from './PrismConsole.vue';
import ProofText from './ProofText.vue';
import ProofResult from './ProofResult.vue';

const names: Record<string, string> = {
  'composition-one-request': 'One request per route',
  'warm-cache-paints': 'Warm cache, zero requests',
  'offline-write-replays-once': 'Replay an offline edit',
  'optimistic-write-visible-first': 'Show an edit immediately',
  'fragment-sees-cache-write': 'Refresh a fragment',
  'defer-renders-fallback-first': 'Stream deferred fields',
  'persisted-query-sends-id-first': 'Send a query by ID',
  'when-filter-mismatch-keeps-list': 'Keep filtered lists intact',
  'masked-read-hides-parent-fields': 'Hide parent fields',
  'masked-read-is-compile-error': 'Inspect masked types',
  'partial-read-reports-partial': 'Detect a partial read',
  'direct-selection-drops-optional-field': 'Skip an optional field',
  'fragment-page-joins-the-read': 'Load the next page',
  'subscription-receives-frame': 'Receive a subscription',
  'subscription-runs-over-graphql-sse': 'Stream events over SSE',
  'ssr-renders-a-route': 'Render a route on the server',
  'hydration-keeps-the-cache': 'Hydrate the cache',
  'client-plugin-sees-request': 'Observe a plugin request',
  'transport-failure-is-network-error': 'Handle a network error',
  'effect-program-runs-a-query': 'Run a query with Effect',
  'one-request-per-navigation': 'Revisit a page',
  'component-query-owns-its-request': 'Isolate a component query',
  'graphql-document-is-typed': 'Inspect a .graphql document',
};
const live = checkNames().filter(
  (name) => !name.startsWith('flamme-check-') && name !== 'every-registered-check-passes',
);
const checks = [...new Set([...Object.keys(names).filter((name) => live.includes(name)), ...live])];
const entries = proofs();
const longest = computed(() =>
  Math.max(1, ...[...results.values()].map((value) => value.durationMs)),
);
const selected = ref('composition-one-request');
const running = ref('');
const results = shallowReactive(new Map<string, ProofRunResult>());
const focus = computed(() => entries.find(({ proof }) => proof.check === selected.value));
const result = computed(() => results.get(selected.value));
const passed = computed(() => [...results.values()].filter((row) => row.ok && !row.skipped).length);
const failed = computed(
  () => [...results.values()].filter((row) => !row.ok && !row.skipped).length,
);
const skipped = computed(() => results.size - passed.value - failed.value);
const list = ref<HTMLElement>();
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
});

function status(name: string) {
  if (running.value === name) return 'Running';
  const row = results.get(name);
  if (!row) return 'Ready';
  return row.skipped ? 'Skipped' : row.ok ? 'Passed' : 'Failed';
}

async function verify(name?: string) {
  if (running.value) return;
  const batch = name ? [name] : checks;
  if (!name) results.clear();
  const original = name ?? selected.value;
  try {
    for (const id of batch) {
      if (disposed) return;
      selected.value = id;
      running.value = id;
      results.delete(id);
      const node = list.value?.querySelector<HTMLElement>('[data-proof-name="' + id + '"]');
      if (node && list.value) {
        const menu = list.value;
        if (
          node.offsetTop < menu.scrollTop ||
          node.offsetTop + node.offsetHeight > menu.scrollTop + menu.clientHeight
        )
          menu.scrollTop = node.offsetTop;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (disposed) return;
      // oxlint-disable-next-line eslint/no-await-in-loop
      results.set(id, await runProof(id));
    }
    selected.value = batch.find((id) => !results.get(id)?.ok) ?? original;
  } finally {
    running.value = '';
    const current = list.value?.querySelector<HTMLElement>(
      '[data-proof-name="' + selected.value + '"]',
    );
    if (list.value && current)
      list.value.scrollTop = current.offsetTop - list.value.clientHeight / 3;
  }
}
defineExpose({ verify });
</script>

<template>
  <div class="lab instrument" data-testid="live-proof">
    <div class="summary">
      <div class="meter">
        <PrismConsole class="spectrum">
          <div class="spectrum-bars" aria-hidden="true">
            <i
              v-for="(name, i) in checks"
              :key="name"
              :data-state="status(name)"
              :style="{
                '--strength': 12 + (88 * (results.get(name)?.durationMs ?? 0)) / longest + '%',
                '--i': i,
              }"
            />
          </div>
        </PrismConsole>
        <div role="status">
          <b v-if="!running && results.size === 0">{{ checks.length }} browser checks</b>
          <b v-else>{{ passed }} / {{ checks.length }} passed</b>
          <span v-if="failed" class="bad"> · {{ failed }} failed</span>
          <span v-if="skipped"> · {{ skipped }} skipped</span>
          <small>{{
            running
              ? 'Running ' + (names[running] ?? running)
              : results.size
                ? 'Tallest bar · ' + longest + ' ms'
                : 'Choose one or run the full suite'
          }}</small>
        </div>
      </div>
      <button type="button" class="action primary" :disabled="!!running" @click="verify()">
        <span aria-hidden="true">▶</span> Run all live proofs
      </button>
    </div>
    <div class="bench">
      <div ref="list" class="choices" aria-label="Choose a proof">
        <button
          v-for="(name, i) in checks"
          :key="name"
          type="button"
          :data-proof-name="name"
          :aria-pressed="name === selected"
          :disabled="!!running"
          @click="selected = name"
        >
          <small>{{ String(i + 1).padStart(2, '0') }}</small>
          {{ names[name] ?? name }}
          <span :data-state="status(name)" :aria-label="status(name)">{{
            status(name) === 'Passed'
              ? '✓'
              : status(name) === 'Failed'
                ? '×'
                : status(name) === 'Skipped'
                  ? '–'
                  : '○'
          }}</span>
        </button>
      </div>
      <div class="inspection" :aria-busy="!!running">
        <div class="command">
          <span class="label"
            ><i class="beacon" :class="{ pulse: !!running }" />
            {{ running ? 'Running' : 'Browser proof' }}</span
          >
          <button
            class="action"
            type="button"
            :data-check="selected"
            :disabled="!!running"
            @click="verify(selected)"
          >
            {{ running ? 'Running…' : result ? 'Run again' : 'Run proof' }}
            <span aria-hidden="true">▶</span>
          </button>
        </div>
        <h3>{{ names[selected] ?? selected }}</h3>
        <ProofResult
          v-if="result"
          :key="selected"
          :result="result"
          data-testid="live-proof-result"
        />
        <template v-else>
          <p><ProofText v-if="focus" :text="focus.proof.claim" /></p>
          <div class="expected">
            <b>What to look for</b>
            <p><ProofText v-if="focus" :text="focus.proof.expected" /></p>
          </div>
        </template>
        <a v-if="focus" :href="'/' + focus.page.slug + '#proof-' + focus.proof.id"
          >Read about {{ focus.page.title }} ↗</a
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
.lab {
  container-type: inline-size;
  overflow: hidden;
}
.summary,
.meter,
.command {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  flex-wrap: wrap;
}
.summary {
  padding: 1.55rem 2rem;
  border-bottom: 1px solid var(--border);
  background: var(--plate);
}
.meter {
  justify-content: start;
  flex: 1;
}
.meter b {
  font-size: 1.08rem;
  color: var(--text-strong);
}
.meter small {
  display: block;
  font-size: 0.79rem;
  color: var(--text-faint);
}
.meter .bad {
  color: var(--danger);
}
.spectrum {
  width: clamp(11rem, 23cqw, 19rem);
  border-radius: 7px;
  box-shadow: none;
}
.spectrum-bars {
  display: flex;
  align-items: end;
  gap: 3px;
  height: 3.85rem;
  padding: 0.6rem 0.7rem;
  background: var(--code-bg);
}
.spectrum-bars i {
  flex: 1;
  height: var(--strength);
  background: linear-gradient(transparent, currentColor);
  color: var(--metal);
  transition: height 0.25s;
  border-top: 2px solid currentColor;
}
.spectrum-bars i[data-state='Ready'] {
  height: calc(35% + 22% * sin(var(--i) * 0.8) + 17% * cos(var(--i) * 0.4));
  opacity: 0.65;
}
[data-state='Passed'] {
  color: var(--ok) !important;
}
[data-state='Failed'] {
  color: var(--danger) !important;
}
[data-state='Running'] {
  animation: ignite 0.55s linear infinite;
  color: var(--accent) !important;
}
.bench {
  display: grid;
  grid-template-columns: clamp(18rem, 30%, 23rem) minmax(0, 1fr);
  grid-template-rows: minmax(30rem, auto);
}
.choices {
  position: relative;
  overflow: auto;
  scrollbar-width: thin;
  background: var(--code-bg);
  border-right: 1px solid var(--border);
  height: 0;
  min-height: 100%;
}
.choices button {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 1rem;
  font: 650 0.87rem/1.45 var(--sans);
  padding: 0.95rem 1.3rem;
  border: none;
  background: transparent;
  color: var(--text-soft);
  width: 100%;
  border-bottom: 1px solid var(--border);
}
.choices small,
.choices span {
  font: 0.75rem var(--mono);
  color: var(--text-faint);
}
.choices span {
  margin-left: auto;
  font-size: 1rem;
}
.choices button:hover {
  color: var(--text-strong);
  background: var(--wash);
}
.choices button[aria-pressed='true'] {
  background: linear-gradient(100deg, var(--accent-soft), var(--wash));
  box-shadow: inset 3px 0 var(--accent-bright);
  color: var(--accent);
}
.inspection {
  padding: clamp(1.3rem, 3.3cqw, 3rem);
  min-width: 0;
  overflow-wrap: anywhere;
  background: radial-gradient(ellipse at 100% 0, var(--wash), transparent 54%), var(--bg-raised);
}
.command .action {
  padding: 0.6rem 1rem;
  font-size: 0.84rem;
}
.label {
  display: flex;
  align-items: center;
  gap: 0.72rem;
  color: var(--metal);
  font: 0.71rem var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.1em;
}
h3 {
  font-size: clamp(1.6rem, 3cqw, 2.35rem);
  letter-spacing: -0.047em;
  margin: 1.15rem 0 0.85rem;
  line-height: 1.18;
}
p {
  font-size: 1rem;
  line-height: 1.7;
  margin: 0;
  color: var(--text-soft);
}
.expected {
  padding: 1rem 1.3rem;
  margin-top: 1.3rem;
  border-left: 2px solid var(--accent-bright);
  background: var(--wash);
  font-size: 0.9rem;
}
.expected p {
  margin-top: 0.25rem;
  font-size: 0.89rem;
}
a {
  display: inline-block;
  font-size: 0.86rem;
  text-decoration: none;
  margin-top: 1.7rem;
  font-weight: 700;
}
@container (max-width:52rem) {
  .summary {
    gap: 1rem;
    padding: 1.1rem;
  }
  .meter {
    gap: 0.9rem;
    flex: 1 1 20rem;
  }
  .bench {
    grid-template-columns: 1fr;
    grid-template-rows: auto auto;
  }
  .choices {
    height: 11rem;
    min-height: 0;
    border-bottom: 1px solid var(--border);
    border-right: 0;
  }
  .choices button {
    padding: 0.7rem 1rem;
  }
  .inspection {
    padding: 1.2rem;
  }
  .spectrum {
    width: 8rem;
  }
  .command {
    gap: 0.5rem;
  }
}
@container (max-width:28rem) {
  .meter {
    flex-wrap: nowrap;
    gap: 0.75rem;
  }
  .meter b {
    font-size: 0.95rem;
  }
  .meter small {
    font-size: 0.72rem;
  }
  .spectrum {
    width: 33%;
  }
  .spectrum-bars {
    gap: 1px;
    padding: 0.4rem;
    height: 3rem;
  }
  .summary .action {
    width: 100%;
    font-size: 0.87rem;
  }
  .label {
    font-size: 0.63rem;
    letter-spacing: 0.04em;
  }
  .command .action {
    font-size: 0.78rem;
    padding: 0.55rem 0.7rem;
  }
}
</style>
