<script setup lang="ts">
/**
 * One spelling of a species' name: the display name (`Mr. Mime`) or the API slug (`mr-mime`).
 *
 * The fragment takes the spelling as an argument (`@arguments(format:)`), and the species page reads
 * it **twice on the same record**: its document spreads `...SpeciesName @as(name: "displayName")`
 * (the default, `Display`) and `...SpeciesName @with(format: Slug) @as(name: "slug")`, so the page's
 * masked species carries two references, `displayName` and `slug`, each with its own binding. This
 * component is handed one of them and never rebuilds the argument: the reference carries it, and
 * each binding is its own cache subscription, so a write to one spelling re-renders only its reader.
 *
 * `variant` picks the look: `plate` is the nameplate's LCD readout (`Display`), `slug` the small
 * caption beside it.
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpeciesName$key } from '$flamme';
import { computed } from 'vue';

import Display from './Display.vue';

const props = defineProps<{
  /** The reference one aliased spread hands out, or nothing while the species is absent. */
  readonly name: SpeciesName$key | null | undefined;
  readonly variant: 'plate' | 'slug';
}>();

const document = graphql(`
	fragment SpeciesName on Species @arguments(format: { type: "NameFormat!", default: Display }) {
		name(format: $format)
	}
`);

const { data } = useFragment(() => props.name, document);

/** The name in the bound spelling, or `''` while it is not known yet. */
const text = computed(() => {
  const value = data.value?.name;
  return value === undefined || isPending(value) ? '' : value;
});
</script>

<template>
  <Display v-if="props.variant === 'plate'" class="settles" :message="text" />
  <span v-else class="species-slug" data-testid="species-slug">{{ text }}</span>
</template>

<style scoped>
.species-slug {
  flex: 0 1 auto;
  min-width: 0;
  margin-right: auto;
  overflow: hidden;
  font-family: var(--readout);
  font-size: 1rem;
  opacity: 0.65;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
