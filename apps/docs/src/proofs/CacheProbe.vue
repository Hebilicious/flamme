<script setup lang="ts">
/**
 * The probe the fragment proofs mount: a `useFragment` over a value a **parent document** read, and
 * every value it has reported since the mount.
 *
 * It is an ordinary component with an ordinary fragment read, which is the point: the check does not
 * reach into the cache, it mounts the same call a page mounts, and `record` collects what the
 * component saw. Two proofs share it. The masked-read proof compares the child's keys with the
 * parent's; the cache-write proof writes the parent's record and reads the last value the child
 * reported, which is what "the child re-rendered, with no request" means.
 */
import { useFragment } from '@flamme-graphql/vue';
import { watch } from 'vue';
import { graphql } from '$flamme';
import type { ProofChildCache$key } from '$flamme';

const props = defineProps<{
  readonly value: ProofChildCache$key;
  readonly record: (values: readonly string[]) => void;
}>();

/**
 * The fragment the probe reads. It is declared inline, in the component that reads it, so the document
 * belongs to the operation that spreads it (`DocPage`, the parent the check reads) and nothing here
 * depends on a file of its own.
 */
const childCache = graphql(`
  fragment ProofChildCache on DocPage {
    title
  }
`);

const { data } = useFragment(() => props.value, childCache);

watch(
  () => data.value,
  (current) => {
    props.record(current === null ? [] : [JSON.stringify(current)]);
  },
  { immediate: true, flush: 'sync' },
);
</script>

<template>
  <span class="cache-probe" data-testid="cache-probe" />
</template>
