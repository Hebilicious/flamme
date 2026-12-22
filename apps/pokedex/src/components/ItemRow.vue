<fragment lang="graphql">
fragment ItemRow on Item {
  name
  icon
  inChampions
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import InstrumentIcon from './InstrumentIcon.vue';
import ItemIcon from './ItemIcon.vue';

const props = defineProps<{ readonly item: ItemRow$key }>();
const { data: item } = useFragment(() => props.item, ItemRow);
</script>

<template>
  <span v-if="item" class="face">
    <ItemIcon :icon="item.icon" />
    <span class="summary"><strong>{{ item.name }}</strong></span>
    <InstrumentIcon v-if="item.inChampions" class="legal" name="abilities" :size="19" />
  </span>
</template>
