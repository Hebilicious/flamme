<script setup lang="ts">
/**
 * The page's proofs, as a route group: `src/pages/[slug]/(body)/(proofs)/+page.vue`.
 *
 * A section of its own, with its own document (`DocProofs`) and its own loader, issued in the same
 * navigation as the prose. It nests inside the `(body)` section, which renders it through its own
 * `<RouterView />` after the prose: a page has one `<RouterView />` per level, so two sibling groups
 * would be one group and one silently unreachable record. The page's `page.proofs` is a list, so each
 * entry is handed to `ProofCard`, which declares the `ProofCard` fragment and is the only place that
 * knows how a claim is rendered or how a check is run.
 *
 * A page with no proofs renders nothing here: the section is the reader's, not a banner. Every proof
 * the content declares is listed on the `/proofs` page, which is where the harness explains itself.
 */
import { usePageQuery } from '@flamme/router/auto';
import { computed } from 'vue';
import type { DocProofs$result } from '$flamme';

import ProofCard from '../../../../components/ProofCard.vue';

const { data } = usePageQuery<DocProofs$result>();

/** The proofs, or `[]`. The document declares no `@loading`, so a list is a list. */
const proofs = computed(() => {
  const value = data.value?.page;
  return value === null || value === undefined ? [] : value.proofs;
});
</script>

<template>
  <section v-if="proofs.length > 0" class="proofs" aria-label="Proofs" data-testid="page-proofs">
    <h2 class="proofs-title">Proofs</h2>
    <ProofCard v-for="(proof, index) in proofs" :key="index" :proof="proof" />
  </section>
</template>

<style scoped>
.proofs {
  margin-top: 2rem;
}
.proofs-title {
  font-size: 1.1rem;
}
</style>
