<script setup vapor lang="ts">
/**
 * The probe the subscription proof mounts: an ordinary `useSubscription` over the app's own frames
 * document, reporting what the handle saw on every change.
 *
 * It declares no document of its own and holds no state of its own, so what the check reads is the
 * handle's: `connected`, the last frame, and the errors. That is exactly what a component would render.
 */
import { useSubscription } from '@flamme-graphql/vue';
import { watch } from 'vue';
import ProofFrames from './ProofFrames.gql';

const props = defineProps<{
  readonly sequence: number;
  readonly record: (values: readonly string[]) => void;
}>();

const frames = useSubscription(ProofFrames, () => ({ sequence: props.sequence }));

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
