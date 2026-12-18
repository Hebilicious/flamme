<script setup lang="ts">
/**
 * The probe the subscription proof mounts: an ordinary `useSubscription` over the app's own frames
 * document, reporting what the handle saw on every change.
 *
 * It declares no document of its own and holds no state of its own, so what the check reads is the
 * handle's: `connected`, the last frame, and the errors. That is exactly what a component would render.
 */
import { useSubscription } from '@flamme-graphql/vue';
import { watch } from 'vue';
import { graphql } from '$flamme';

const props = defineProps<{
  readonly sequence: number;
  readonly record: (values: readonly string[]) => void;
}>();

/**
 * The subscription the probe opens. It is declared inline, in the component that reads it, and it is
 * the app's only subscription: the check is the only thing that ever mounts this probe.
 */
const framesDocument = graphql(`
  subscription ProofFrames($sequence: Int!) {
    proofFrame(sequence: $sequence) {
      sequence
      title
    }
  }
`);

const frames = useSubscription(framesDocument, () => ({ sequence: props.sequence }));

watch(
  [() => frames.connected.value, () => frames.data.value, () => frames.errors.value],
  () => {
    props.record([
      `connected=${String(frames.connected.value)}`,
      `frame=${JSON.stringify(frames.data.value)}`,
      `errors=${JSON.stringify(frames.errors.value)}`,
    ]);
  },
  { immediate: true, flush: 'sync' },
);
</script>

<template>
  <span class="frame-probe" data-testid="frame-probe" />
</template>
