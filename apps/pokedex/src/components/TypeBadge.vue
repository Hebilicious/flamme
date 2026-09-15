<script setup lang="ts">
/**
 * One type chip. The colours are the games' own type palette, declared as a `data-type` attribute so
 * the CSS (not a JS map) owns them: a chip renders the same wherever it is used, and the compiled
 * stylesheet stays the only place a type's colour is written down.
 */
const props = defineProps<{ readonly type: string; readonly size?: 'sm' | 'md' }>();
</script>

<template>
  <span class="type-badge" :data-type="props.type.toLowerCase()" :data-size="props.size ?? 'sm'">
    {{ props.type }}
  </span>
</template>

<style scoped>
.type-badge {
  --type-color: #9aa0a6;
  display: inline-flex;
  align-items: center;
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--type-color) 22%, transparent);
  border: 1px solid color-mix(in srgb, var(--type-color) 55%, transparent);
  color: inherit;
  font-size: 0.72em;
  line-height: 1.5;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.type-badge[data-size='md'] {
  font-size: 0.8em;
  padding: 0.15rem 0.6rem;
}
.type-badge[data-type='grass'] {
  --type-color: #4caf50;
}
.type-badge[data-type='poison'] {
  --type-color: #a040a0;
}
.type-badge[data-type='fire'] {
  --type-color: #f08030;
}
.type-badge[data-type='flying'] {
  --type-color: #7c9ae0;
}
.type-badge[data-type='water'] {
  --type-color: #4a90d9;
}
.type-badge[data-type='bug'] {
  --type-color: #8cb230;
}
.type-badge[data-type='normal'] {
  --type-color: #9a9a78;
}
.type-badge[data-type='electric'] {
  --type-color: #d8a800;
}
.type-badge[data-type='ground'] {
  --type-color: #b08040;
}
.type-badge[data-type='fairy'] {
  --type-color: #e08fa8;
}
.type-badge[data-type='fighting'] {
  --type-color: #c03028;
}
.type-badge[data-type='psychic'] {
  --type-color: #e05090;
}
.type-badge[data-type='rock'] {
  --type-color: #a89050;
}
.type-badge[data-type='steel'] {
  --type-color: #8a8aa0;
}
.type-badge[data-type='ice'] {
  --type-color: #66c0c0;
}
.type-badge[data-type='ghost'] {
  --type-color: #705898;
}
.type-badge[data-type='dragon'] {
  --type-color: #7038f8;
}
.type-badge[data-type='dark'] {
  --type-color: #5a4a42;
}
</style>
