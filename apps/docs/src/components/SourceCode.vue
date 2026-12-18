<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue';
import type { StudioLang } from '../pierre.js';

const props = withDefaults(defineProps<{ source: string; lang?: StudioLang }>(), {
  lang: 'graphql',
});
const highlight = shallowRef<(source: string, lang: StudioLang) => string>();
const html = computed(() => highlight.value?.(props.source, props.lang));

onMounted(async () => {
  try {
    const { loadPierreHighlighter, pierreHighlighterSync, renderPierreHtml } =
      await import('../pierre.js');
    const highlighter = pierreHighlighterSync() ?? (await loadPierreHighlighter());
    highlight.value = (source, lang) => renderPierreHtml(highlighter, source, lang);
  } catch {
    highlight.value = undefined;
  }
});
</script>

<template>
  <div class="source">
    <div v-if="html" v-html="html" />
    <pre v-else class="highlights"><code>{{ source }}</code></pre>
  </div>
</template>

<style scoped>
.source {
  min-width: 0;
  font: 0.865rem/1.57 var(--mono);
  tab-size: 2;
  scrollbar-width: thin;
}
.source :deep(pre),
.source :deep(code) {
  margin: 0;
  font: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 76rem) {
  .source {
    font-size: 0.78rem;
  }
}
</style>
