<script setup lang="ts">
/**
 * The syntax switch control, in the nav bar.
 *
 * The control is a site-wide reading preference, so it is rendered once in the nav bar (and once
 * more inside the mobile menu, which is the only place the nav bar's own content is not visible).
 * It is deliberately not a `tablist`: its panels live wherever the examples are on the current
 * page, not in one container, and the same two buttons are meaningful on every page. A `role="group"`
 * of toggle buttons with `aria-pressed` is what it actually is.
 *
 * The panels themselves are raw HTML the build wrote. This component never renders them: it applies
 * the stored style to the page after every mount and every client-side navigation, because
 * VitePress replaces the page content in place and the panels a reader lands on after following a
 * link are new elements.
 */
import { onMounted, watch } from 'vue';
import { useRoute } from 'vitepress';

import { STYLE_TITLES } from '../plugins/switch.mjs';
import { STYLES, applyStoredStyle, applyStyle, currentStyle, selectStyle } from './switch';

const route = useRoute();

onMounted(applyStoredStyle);

// VitePress replaces the page content in place on a client-side navigation, so the panels a
// reader lands on after following a link are new elements: re-apply the current choice. `post`
// flush is what makes that ordering explicit: the watcher runs after the new page has been
// rendered, so the switch it is looking for is in the document.
watch(() => route.path, () => applyStyle(currentStyle.value), { flush: 'post' });
</script>

<template>
  <div class="flamme-navswitch" data-flamme-navswitch role="group" aria-label="Example style">
    <button
      v-for="entry in STYLES"
      :key="entry.style"
      class="flamme-switch-tab"
      type="button"
      :data-style="entry.style"
      :aria-pressed="entry.style === currentStyle"
      :title="STYLE_TITLES[entry.style] ?? entry.label"
      :aria-label="STYLE_TITLES[entry.style] ?? entry.label"
      @click="selectStyle(entry.style)"
    >
      {{ entry.label }}
    </button>
  </div>
</template>
