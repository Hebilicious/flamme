<script setup lang="ts">
/**
 * The per-page syntax switch.
 *
 * The component is headless on purpose. The tabs and panels it operates on are raw HTML inside
 * the rendered page, not children Vue created, so a component that re-rendered them would either
 * duplicate the built markup or lose the no-JavaScript fallback that markup provides. What this
 * component does instead is re-apply the stored reading style after every mount and every
 * client-side navigation; `client.ts` installs the delegated click and keyboard listeners that
 * change it. The visible result is a `<div>` that is not in the page, plus two attributes moved
 * on each switch.
 */
import { onMounted, watch } from 'vue';
import { useRoute } from 'vitepress';

import { applyStoredStyle } from './switch';

const route = useRoute();

onMounted(applyStoredStyle);

// VitePress replaces the page content in place on a client-side navigation, so the panels a
// reader lands on after following a link are new elements: re-apply the stored choice.
watch(() => route.path, applyStoredStyle);
</script>

<template>
  <div class="flamme-switch-host" hidden aria-hidden="true" />
</template>
