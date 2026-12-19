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
import ProofText from './ProofText.vue';
import ProofResult from './ProofResult.vue';
import { computed, inject, ref } from 'vue';
import { graphql } from '$flamme';
import type { ProofCard$key } from '$flamme';

import { FLAMME_KEY, useFragment } from '@flamme-graphql/vue';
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

const appClient = inject(FLAMME_KEY, null);
const result = ref<ProofRunResult | null>(null);
const running = ref(false);

async function run(): Promise<void> {
  const value = card.value;
  if (value === null || running.value) return;
  result.value = null;
  running.value = true;
  try {
    result.value = await runProof(value.check, undefined, appClient ?? undefined);
  } finally {
    running.value = false;
  }
}
</script>

<template>
  <section v-if="card" class="proof instrument" :data-proof="card.id">
    <div class="control">
      <p class="eyebrow"><i class="beacon" :class="{ pulse: running }" /> Live proof</p>
      <button
        class="action primary"
        type="button"
        :disabled="running"
        :data-check="card.check"
        @click="run"
      >
        {{ running ? 'Running…' : '▶  Run check' }}
      </button>
    </div>
    <p class="claim" data-testid="proof-claim"><ProofText :text="card.claim" /></p>
    <p class="expected"><ProofText :text="card.expected" /></p>
    <ProofResult v-if="result" class="readout" :result="result" />
  </section>
</template>
<style scoped>
.proof {
  padding: clamp(1.1rem, 2vw, 2rem);
  margin: 1.4rem 0;
  overflow-wrap: anywhere;
}
.control {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
.eyebrow::before {
  display: none;
}
.action {
  font-size: 0.82rem;
  padding: 0.6rem 1rem;
}
.claim {
  font-weight: 700;
  font-size: 1.13rem;
  line-height: 1.45;
  color: var(--text-strong);
  margin: 1rem 0 0.35rem;
}
.expected {
  color: var(--text-soft);
  margin: 0;
  font-size: 0.92rem;
}
.readout {
  margin-top: 1.3rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
}
</style>
