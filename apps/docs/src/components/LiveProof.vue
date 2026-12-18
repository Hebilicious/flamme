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
    result.value = null;
    result.value = await runProof(props.check);
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section class="live instrument" data-testid="live-proof">
    <div class="live-body">
      <div class="eyebrow"><span class="lamp" /> Live verification</div>
      <p class="live-label">{{ label }}</p>
      <p class="live-note">
        Runs here, against this app's own router and transport. The same check runs in CI.
      </p>
    </div>
    <button
      class="action primary"
      type="button"
      :data-check="check"
      :disabled="running"
      @click="run"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="m3 1 11 7-11 7z" />
      </svg>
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
  align-items: center;
  gap: 1rem;
  position: relative;
  overflow: hidden;
  padding: clamp(1.25rem, 3vw, 2.5rem);
  margin-top: 1.5rem;
  border-color: var(--border-strong);
  background:
    repeating-radial-gradient(
      ellipse 24rem 15rem at 87% 50%,
      transparent 5%,
      var(--border) 5.15%,
      transparent 5.4%,
      transparent 10%
    ),
    var(--plate);
}
.live-label {
  margin: 0.85rem 0 0.2rem;
  font-size: 1.32rem;
  color: var(--text-strong);
  font-weight: 700;
  letter-spacing: -0.024em;
}
.live-note {
  font-size: 0.92rem;
  color: var(--text-soft);
  margin: 0;
}
.eyebrow::before {
  display: none;
}
.lamp {
  width: 0.55rem;
  height: 0.55rem;
  background: var(--accent-bright);
  border-radius: 50%;
  box-shadow: 0 0 12px var(--accent-bright);
  animation: ignite 2s infinite;
}
.live:has(:disabled)::after,
.live-result::before {
  content: '';
  pointer-events: none;
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    transparent 45%,
    #ffb30020 49%,
    #fffbe688 50%,
    #67e8f940 50.12%,
    transparent 55%
  );
  animation: pulse 1s ease-out both;
}
@keyframes pulse {
  from {
    transform: translateX(-70%);
  }
  to {
    transform: translateX(70%);
  }
}
.live-result {
  grid-column: 1/-1;
  overflow-wrap: anywhere;
  background: var(--code-bg);
  padding: 1.25rem;
  border-radius: var(--radius-sm);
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
  font-family: var(--mono);
  color: var(--metal);
  font-size: 0.78rem;
}
@media (max-width: 40rem) {
  .live {
    grid-template-columns: 1fr;
  }
}
</style>
