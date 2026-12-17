<script setup lang="ts">
/**
 * One proof, as the reader meets it: the claim, a button, and what the check observed.
 *
 * The card renders the claim from the content and nothing else until the reader presses **Run check**.
 * Running it calls `runProof`, which is the same entry point `test/checks.test.ts` uses, with a
 * browser host instead of the CI host: the same function, the same app transport, the same schema. A
 * reader can therefore falsify the claim, and CI can falsify it too, from one source line.
 *
 * The result is kept in this component, not in the content, so the prerendered HTML and the first
 * client render are identical: nothing has run until a click happens.
 */
import { computed, ref } from 'vue';
import { graphql } from '$flamme';
import type { ProofCard$key } from '$flamme';

import { useFragment } from '@flamme-graphql/vue';
import { runProof, type ProofRunResult } from '../proofs/run.js';

const props = defineProps<{
  readonly proof: ProofCard$key;
}>();

const proofCard = graphql(`
	fragment ProofCard on Proof {
		id
		claim
		check
		expected
	}
`);

const { data } = useFragment(() => props.proof, proofCard);

/** The claim's own fields; the fragment has no loading frame (no `@loading` in the document). */
const card = computed(() => data.value);

const result = ref<ProofRunResult | null>(null);
const running = ref(false);

async function run(): Promise<void> {
  const value = card.value;
  if (value === null || running.value) return;
  running.value = true;
  try {
    result.value = await runProof(value.check);
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section v-if="card" class="proof" :id="`proof-${card.id}`" :data-proof="card.id">
    <p class="claim" data-testid="proof-claim">{{ card.claim }}</p>
    <p class="expected">
      Expected: <span>{{ card.expected }}</span>
    </p>
    <div class="control">
      <button
        class="run"
        type="button"
        :disabled="running"
        :data-check="card.check"
        @click="run"
      >
        {{ running ? 'Running…' : 'Run check' }}
      </button>
      <code class="check-name">{{ card.check }}</code>
    </div>
    <p
      v-if="result"
      class="result"
      :data-ok="result.ok"
      :data-skipped="result.skipped"
      data-testid="proof-result"
      role="status"
    >
      <strong>{{ result.skipped ? 'Not run here' : result.ok ? 'Passed' : 'Failed' }}</strong>
      <span class="observed">{{ result.observed }}</span>
      <span class="duration">{{ result.durationMs }} ms</span>
    </p>
  </section>
</template>

<style scoped>
.proof {
  margin: 1.4rem 0;
  padding: 1rem 1.15rem;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent-bright);
  border-radius: var(--radius);
  background: var(--bg-raised);
}
.claim {
  margin: 0 0 0.4rem;
  font-weight: 650;
  color: var(--text-strong);
}
.expected {
  margin: 0 0 0.85rem;
  color: var(--text-soft);
  font-size: 0.9rem;
}
.control {
  display: flex;
  gap: 0.6rem;
  align-items: center;
  flex-wrap: wrap;
}
.run {
  font: inherit;
  font-weight: 600;
  font-size: 0.88rem;
  padding: 0.3rem 0.9rem;
  border: 1px solid var(--accent-bright);
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
  cursor: pointer;
}
.run:hover:not(:disabled) {
  background: var(--accent-bright);
  color: var(--accent-on);
}
.run:disabled {
  opacity: 0.65;
  cursor: progress;
}
.check-name {
  font-size: 0.78rem;
  color: var(--text-faint);
}
.result {
  display: flex;
  gap: 0.6rem;
  align-items: baseline;
  flex-wrap: wrap;
  margin: 0.9rem 0 0;
  padding-top: 0.7rem;
  border-top: 1px solid var(--border);
  font-size: 0.88rem;
}
.result strong {
  color: var(--text-soft);
}
.result[data-ok='true'] strong {
  color: var(--ok);
}
.result[data-ok='false'] strong {
  color: var(--danger);
}
.observed {
  font-family: var(--mono);
  font-size: 0.8rem;
  color: var(--text-soft);
}
.duration {
  color: var(--text-faint);
  font-size: 0.78rem;
}
</style>
