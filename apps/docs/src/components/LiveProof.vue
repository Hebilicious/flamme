<script setup lang="ts">
/**
 * The landing page's live element: one registered check, run in the reader's browser.
 *
 * It is the same entry point the proof cards and the CI suite use (`runProof`), with the same
 * browser host, so what the reader sees here is the check and not a screenshot of one. Nothing runs
 * until the button is pressed, which is what keeps the prerendered HTML and the first client render
 * identical.
 */
import { ref } from 'vue';

import { runProof, type ProofRunResult } from '../proofs/run.js';

const props = defineProps<{
  /** The claim, as the reader reads it. */
  readonly label: string;
  /** A name in `src/proofs/registry.ts`. */
  readonly check: string;
}>();

const result = ref<ProofRunResult | null>(null);
const running = ref(false);

async function run(): Promise<void> {
  if (running.value) return;
  running.value = true;
  try {
    result.value = await runProof(props.check);
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section class="live" data-testid="live-proof">
    <div class="live-body">
      <p class="live-label">{{ label }}</p>
      <p class="live-note">
        Runs here, against this app's own router and transport. The same check runs in CI.
      </p>
    </div>
    <button class="live-run" type="button" :data-check="check" :disabled="running" @click="run">
      {{ running ? 'Running…' : 'Run check' }}
    </button>
    <p
      v-if="result"
      class="live-result"
      :data-ok="result.ok"
      data-testid="live-proof-result"
      role="status"
    >
      <strong>{{ result.ok ? 'Passed' : 'Failed' }}</strong>
      <span class="live-observed">{{ result.observed }}</span>
      <span class="live-time">{{ result.durationMs }} ms</span>
    </p>
  </section>
</template>

<style scoped>
.live {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.75rem 1.25rem;
  align-items: center;
  margin: 2.5rem 0 0;
  padding: 1.1rem 1.25rem;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent-bright);
  border-radius: var(--radius);
  background: var(--bg-raised);
}
.live-label {
  margin: 0;
  font-weight: 650;
  color: var(--text-strong);
}
.live-note {
  margin: 0.2rem 0 0;
  font-size: 0.88rem;
  color: var(--text-soft);
}
.live-run {
  font: inherit;
  font-weight: 600;
  font-size: 0.9rem;
  padding: 0.45rem 1rem;
  border: 1px solid var(--accent-bright);
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent-ink);
  cursor: pointer;
}
.live-run:hover:not(:disabled) {
  background: var(--accent-bright);
  color: var(--accent-on-bright);
}
.live-run:disabled {
  opacity: 0.65;
  cursor: progress;
}
.live-result {
  grid-column: 1 / -1;
  display: flex;
  gap: 0.6rem;
  align-items: baseline;
  flex-wrap: wrap;
  margin: 0.35rem 0 0;
  padding-top: 0.7rem;
  border-top: 1px solid var(--border);
  font-size: 0.88rem;
}
.live-result strong {
  color: var(--text-soft);
}
.live-result[data-ok='true'] strong {
  color: var(--ok);
}
.live-result[data-ok='false'] strong {
  color: var(--danger);
}
.live-observed {
  font-family: var(--mono);
  font-size: 0.8rem;
  color: var(--text-soft);
}
.live-time {
  color: var(--text-faint);
  font-size: 0.78rem;
}
@media (max-width: 40rem) {
  .live {
    grid-template-columns: 1fr;
  }
}
</style>
