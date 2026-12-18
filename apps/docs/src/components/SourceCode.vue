<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ source: string }>();
function tone(token: string) {
  if (/^(query|fragment|on|type|const|string|number|readonly|return|mutation)$/.test(token))
    return 'keyword';
  if (/^['"]|^\d/.test(token)) return 'literal';
  if (token.startsWith('$')) return 'variable';
  if (/^(?:\.\.\.)?UserHeader/.test(token)) return 'header-field';
  if (/^(?:\.\.\.)?RepoList/.test(token)) return 'repo-field';
  if (/^(?:\.\.\.)?[A-Z]/.test(token)) return 'type';
  return /^\w/.test(token) ? 'field' : 'punctuation';
}
const tokens = computed(
  () => props.source.match(/"[^"]*"|'[^']*'|(?:\.\.\.)?[\w$]+|\s+|./gu) ?? [],
);
</script>

<template>
  <pre
    class="source"
  ><code><span v-for="(token,i) in tokens" :class="tone(token)" :key="i">{{token}}</span></code></pre>
</template>

<style scoped>
.source {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 0.88rem/1.7 var(--mono);
  tab-size: 2;
}
code {
  font: inherit;
}
.keyword {
  color: var(--violet);
}
.type,
.variable {
  color: var(--accent);
}
.literal,
.repo-field {
  color: var(--ok);
}
.field {
  color: var(--text-strong);
}
.header-field {
  color: var(--sky);
}
.punctuation {
  color: var(--text-faint);
}
@media (max-width: 76rem) {
  .source {
    font-size: 0.79rem;
  }
}
</style>
