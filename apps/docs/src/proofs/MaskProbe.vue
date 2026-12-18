<script setup lang="ts">
/**
 * The probe the masked-read proof mounts: a component that reads a fragment from an object its parent
 * document read, and reports the keys it can see.
 *
 * It is an ordinary component with an ordinary `useFragment`, which is the point: the proof does not
 * reach into the cache, it mounts the same call a page makes. `record` is called on every read, so the
 * check holds the fragment's own view of the object and can compare it with the parent's.
 */
import { useFragment } from '@flamme-graphql/vue';
import { watchEffect } from 'vue';
import { graphql } from '$flamme';
import type { ProofMaskChild$key } from '$flamme';

const props = defineProps<{
  readonly value: ProofMaskChild$key;
  readonly record: (keys: readonly string[]) => void;
}>();

const maskChild = graphql(`
  fragment ProofMaskChild on DocPage {
    slug
  }
`);

const { data } = useFragment(() => props.value, maskChild);

watchEffect(() => {
  const current = data.value;
  props.record(current === null ? [] : Object.keys(current));
});
</script>

<template>
  <span class="mask-probe" data-testid="mask-probe" />
</template>
