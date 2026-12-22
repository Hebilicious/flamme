<script setup vapor lang="ts">
import { computed, onMounted, shallowRef } from 'vue';
import type { StudioHover, StudioLang } from '../pierre.js';

const props = withDefaults(
  defineProps<{
    source: string;
    lang?: StudioLang | 'text';
    hovers?: readonly StudioHover[];
  }>(),
  {
    lang: 'graphql',
  },
);
const highlight =
  shallowRef<(source: string, lang: StudioLang, hovers?: readonly StudioHover[]) => string>();
/** A line break displays the escape while the code block retains its parseable JSON text. */
const html = computed(() => {
  if (props.lang === 'text') return undefined;
  const rendered = highlight.value?.(props.source, props.lang, props.hovers);
  if (props.lang !== 'json' || !rendered) return rendered;
  return rendered.replace(/\\\\|\\n/g, (escape) =>
    escape === '\\n' ? '<span hidden>\\n</span><br>' : escape,
  );
});
const plain = computed(() =>
  props.lang === 'json' ? props.source.split(/(\\\\|\\n)/) : [props.source],
);

onMounted(async () => {
  try {
    const { loadPierreHighlighter, pierreHighlighterSync, renderPierreHtml } =
      await import('../pierre.js');
    const highlighter = pierreHighlighterSync() ?? (await loadPierreHighlighter());
    highlight.value = (source, lang, hovers) => renderPierreHtml(highlighter, source, lang, hovers);
  } catch {
    highlight.value = undefined;
  }
});
</script>

<template>
  <div class="source">
    <button type="button" class="code-copy-btn" aria-label="Copy code" title="Copy code">
      <span role="status">Copy</span>
    </button>
    <div v-if="html" v-html="html" />
    <pre
      v-else
      class="highlights"
    ><code><template v-for="(part, i) in plain" :key="i"><template v-if="part === '\\n'"><span hidden>{{ part }}</span><br /></template><template v-else>{{ part }}</template></template></code></pre>
  </div>
</template>

<style scoped>
.source {
  display: flow-root;
  min-width: 0;
  font: 0.865rem/1.57 var(--mono);
  tab-size: 2;
  scrollbar-width: thin;
}
.source .code-copy-btn {
  float: right;
  margin: 0 0 0.25rem 0.5rem;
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
