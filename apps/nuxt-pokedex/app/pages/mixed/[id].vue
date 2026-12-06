<script lang="ts">
import { useTrainerNote } from '~/loaders/trainer';

export { useTrainerNote };
</script>

<script setup lang="ts">
/**
 * A page with two loaders on one navigation: the Flamme loader generated from `[id].gql` (exported
 * by the build) and the `defineBasicLoader` loader exported above, the way the guide exports one.
 */
import type { MixedSpecies$result } from '$flamme';

const { data } = usePageQuery<MixedSpecies$result>();
const { data: note } = useTrainerNote();
</script>

<template>
  <article data-test="mixed">
    <h2 data-test="mixed-name">{{ data?.species?.name }}</h2>
    <p data-test="trainer-note">{{ note?.note }}</p>
  </article>
</template>
