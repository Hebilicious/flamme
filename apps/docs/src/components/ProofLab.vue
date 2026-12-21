<script setup vapor lang="ts">
import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowReactive,
  shallowRef,
} from 'vue';
import { FLAMME_KEY } from '@flamme-graphql/vue';
import { proofs } from '../content.js';
import { probeGraphqlServer } from '../http-transport.js';
import { CHECK_NAMES } from '../proofs/names.js';
import type { ProofRunResult } from '../proofs/run.js';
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
const live = CHECK_NAMES.filter(
  (name) => !name.startsWith('flamme-check-') && name !== 'every-registered-check-passes',
);
const checks = [...new Set([...Object.keys(names).filter((name) => live.includes(name)), ...live])];
const entries = proofs();
const longest = computed(() =>
  Math.max(1, ...[...results.values()].map((value) => value.durationMs)),
);
const selected = ref('composition-one-request');
const running = ref('');
const completedRuns = ref(0);
const results = shallowReactive(new Map<string, ProofRunResult>());
const focus = computed(() => entries.find(({ proof }) => proof.check === selected.value));
const snapshot = shallowRef<ProofRunResult>();
const result = computed(() => (running.value ? snapshot.value : results.get(selected.value)));
const passed = computed(() => [...results.values()].filter((row) => row.ok && !row.skipped).length);
const failed = computed(
  () => [...results.values()].filter((row) => !row.ok && !row.skipped).length,
);
const skipped = computed(() => results.size - passed.value - failed.value);
const appClient = inject(FLAMME_KEY, null);
const list = ref<HTMLElement>();
const http = ref<boolean>();
async function checkServer() {
  const reachable = await probeGraphqlServer();
  http.value = navigator.onLine && reachable;
}
onMounted(() => {
  window.addEventListener('online', checkServer);
  window.addEventListener('offline', checkServer);
  void checkServer();
});
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener('online', checkServer);
  window.removeEventListener('offline', checkServer);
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
  if (name) {
    selected.value = name;
    const menu = list.value;
    const node = menu?.querySelector<HTMLElement>('[data-proof-name="' + name + '"]');
    if (
      menu &&
      node &&
      (node.offsetTop < menu.scrollTop ||
        node.offsetTop + node.offsetHeight > menu.scrollTop + menu.clientHeight)
    ) {
      menu.scrollTop = node.offsetTop;
    }
  }
  snapshot.value = results.get(selected.value);
  if (!name) results.clear();
  try {
    const { runProof } = await import('../proofs/run.js');
    for (const id of batch) {
      if (disposed) return;
      running.value = id;
      // oxlint-disable-next-line eslint/no-await-in-loop
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (disposed) return;
      // oxlint-disable-next-line eslint/no-await-in-loop
      const outcome = await runProof(id, undefined, appClient ?? undefined);
      http.value = navigator.onLine && outcome.transportMode === 'http-server';
      results.set(id, outcome);
    }
  } finally {
    running.value = '';
    completedRuns.value++;
    snapshot.value = undefined;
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
                '--strength': 0.12 + (0.88 * (results.get(name)?.durationMs ?? 0)) / longest,
                '--i': i,
              }"
            />
          </div>
        </PrismConsole>
        <div role="status" class="counts">
          <b v-if="!running && results.size === 0">{{ checks.length }} browser checks</b>
          <b v-else>{{ passed }} / {{ checks.length }} passed</b>
          <span v-if="failed" class="bad"> · {{ failed }} failed</span>
          <span v-if="skipped"> · {{ skipped }} skipped</span>
          <small>{{
            running
              ? 'Running · ' + (names[running] ?? running)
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
    <div class="execution" :class="{ offline: http === false }">
      <strong
        ><i class="beacon" />
        {{
          http === undefined
            ? 'Checking GraphQL server…'
            : http
              ? 'Live HTTP GraphQL server'
              : 'Offline · Local executor'
        }}
      </strong>
      <span v-if="http">
        Inspect responses from <code>/api/graphql</code> and <code>/api/graphql/sse</code> in
        <b>DevTools → Network → Response</b>.
      </span>
      <span v-else-if="http === false"
        >Proofs run on this device. No requests go to the GraphQL server.</span
      >
    </div>
    <div class="bench">
      <div ref="list" class="choices" aria-label="Choose a proof">
        <button
          v-for="(name, i) in checks"
          :key="name"
          type="button"
          class="facet"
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
          <a v-if="focus" class="label" :href="'/' + focus.page.slug + '#proof-' + focus.proof.id">
            <i class="beacon" :class="{ pulse: !!running }" />
            {{ focus.page.title }} ↗
          </a>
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
        <div :key="selected + completedRuns" class="report">
          <h3>{{ names[selected] ?? selected }}</h3>
          <ProofResult v-if="result" :result="result" data-testid="live-proof-result" />
          <template v-else>
            <p><ProofText v-if="focus" :text="focus.proof.claim" /></p>
            <div class="expected">
              <b>What to look for</b>
              <p><ProofText v-if="focus" :text="focus.proof.expected" /></p>
            </div>
          </template>
        </div>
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
  min-width: 0;
  flex-wrap: nowrap;
}
.counts {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}
.counts small {
  overflow: hidden;
  text-overflow: ellipsis;
}
.execution {
  display: grid;
  grid-template-columns: 14rem minmax(0, 1fr);
  min-height: 4.9rem;
  overflow-wrap: anywhere;
  align-items: center;
  gap: 1rem 1.4rem;
  padding: 0.9rem 2rem;
  font: 500 0.84rem/1.55 var(--sans);
  color: var(--text-soft);
  border-bottom: 1px solid var(--border);
  background: linear-gradient(90deg, var(--wash), transparent 70%), var(--code-bg);
}
.execution strong {
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
  color: var(--ok);
  flex: none;
}
.execution.offline strong {
  color: var(--sky);
}
.execution code {
  background: transparent;
  color: var(--accent);
}
.execution i {
  width: 0.42rem;
  height: 0.42rem;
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
  height: 100%;
  transform-origin: bottom;
  transform: scaleY(var(--strength));
  background: linear-gradient(0deg, #ad390c, #fd8019 43%, #ffdc80 87%, #fff5c2);
  box-shadow: 0 0 8px #ff8c194f;
  border-radius: 2px 2px 0 0;
  transition: transform 0.25s;
}
.spectrum-bars i[data-state='Ready'] {
  transform: scaleY(calc(0.4 + 0.22 * sin(var(--i) * 0.8) + 0.17 * cos(var(--i) * 0.4)));
  opacity: 0.75;
}
.spectrum-bars i:nth-child(n + 9):nth-child(-n + 16):not([data-state='Failed']) {
  background: linear-gradient(0deg, #653c9c, #967fed 38%, #77e4ff 85%, #f1fbff);
  box-shadow: 0 0 8px #95a4ff44;
}
.spectrum-bars i[data-state='Passed'] {
  border-top: 2px solid #fff8da;
}
.spectrum-bars i[data-state='Failed'] {
  background: var(--danger);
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
  grid-template-rows: 40rem;
}
.choices {
  position: relative;
  overflow: auto;
  scrollbar-width: thin;
  background: var(--code-bg);
  border-right: 1px solid var(--border);
  min-height: 0;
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
  background: var(--facet);
  color: var(--text-strong);
}
.choices button[aria-pressed='true'] {
  background:
    linear-gradient(#ff9124, #ffda8f 44%, #70eaff 76%, #c693ff) left / 3px 100% no-repeat,
    var(--lit);
  box-shadow: var(--glint);
  color: var(--accent-strong);
}
.inspection {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  padding: clamp(1rem, 2cqw, 1.65rem) clamp(1rem, 2.7cqw, 2.3rem) 0;
  min-width: 0;
  overflow-wrap: anywhere;
  background: var(--glass);
}
.report {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  padding: 0 0.85rem 1.6rem 0;
  overflow-anchor: none;
}
.command .action {
  width: 8.5rem;
  white-space: nowrap;
  padding: 0.6rem 1rem;
  font-size: 0.84rem;
}
.label {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  gap: 0.72rem;
  color: var(--metal);
  font-size: 0.86rem;
  text-decoration: none;
  font-weight: 700;
}
.label i {
  flex-shrink: 0;
}
.label:hover {
  text-decoration: underline;
}
h3 {
  font-size: clamp(1.6rem, 3cqw, 2.35rem);
  letter-spacing: -0.047em;
  margin: 0.6rem 0 0.85rem;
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
  background: var(--lit);
  font-size: 0.9rem;
}
.expected p {
  margin-top: 0.25rem;
  font-size: 0.89rem;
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
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 11rem 36rem;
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
  .execution {
    min-height: 6.9rem;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.4rem;
    padding: 1rem 1.2rem;
  }
  .inspection {
    padding: 1.1rem 1.1rem 0;
  }
  .spectrum {
    width: 8rem;
  }
  .command {
    gap: 0.5rem;
    min-height: 3rem;
  }
}
@container (max-width:28rem) {
  .execution {
    min-height: 8.2rem;
    font-size: 0.79rem;
    padding: 0.8rem 1rem;
    align-content: start;
    padding-block: 1.15rem;
  }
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
    width: 30%;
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
    font-size: 0.76rem;
    gap: 0.45rem;
  }
  .command .action {
    font-size: 0.78rem;
    width: 7rem;
    gap: 0.45rem;
    padding: 0.55rem 0.7rem;
  }
}
</style>
