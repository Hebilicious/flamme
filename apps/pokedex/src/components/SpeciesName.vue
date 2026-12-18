<script setup lang="ts">
/**
 * The nameplate's name: the display name (`Mr. Mime`) as the LCD readout, with the API slug
 * (`mr-mime`) as its tooltip.
 *
 * Both spellings come from one fragment that takes the spelling as a variable,
 * `fragment SpeciesName($format: NameFormat! = Display)` (the GraphQL fragment-arguments syntax),
 * and the species page reads it **twice on the same record**: its document spreads
 * `...SpeciesName @as(name: "displayName")` (the default, `Display`) and
 * `...SpeciesName(format: Slug) @as(name: "slug")`, so the page's masked species carries two
 * references, each with its own binding. This component reads each through its own `useFragment`
 * and never rebuilds the argument: the reference carries it, and each binding is its own cache
 * subscription, so a write to one spelling re-renders only its reader.
 *
 * The tooltip is a `title` attribute, the app's pattern for supplementary text (the generation chips
 * and the dex filters use it too).
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { graphql } from '$flamme';
import type { SpeciesName$key } from '$flamme';
import { computed } from 'vue';

import Display from './Display.vue';

const props = defineProps<{
  /** The reference of the display-name spread, or nothing while the species is absent. */
  readonly name: SpeciesName$key | null | undefined;
  /** The reference of the slug spread, which only supplies the tooltip. */
  readonly slug: SpeciesName$key | null | undefined;
}>();

const document = graphql(`
  fragment SpeciesName($format: NameFormat! = Display) on Species {
    name(format: $format)
  }
`);

const display = useFragment(() => props.name, document);
const spelling = useFragment(() => props.slug, document);

/** One spelling's text, or `''` while it is not known yet. */
function textOf(value: unknown): string {
  return typeof value === 'string' && !isPending(value) ? value : '';
}

const text = computed(() => textOf(display.data.value?.name));
const tooltip = computed(() => textOf(spelling.data.value?.name));
</script>

<template>
  <Display
    class="settles"
    :message="text"
    :title="tooltip || undefined"
    data-testid="species-name"
  />
</template>
