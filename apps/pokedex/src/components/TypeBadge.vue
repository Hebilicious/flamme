<script setup lang="ts">
/**
 * One type chip. Its colour is the games' own palette, keyed by a `data-type` attribute so the CSS
 * (not a JS map) owns it: a chip renders the same wherever it is used, the palette is written down
 * once in `src/styles.css`, and a dex row can tint itself from the same attribute.
 *
 * The grey is the **fallback of the `var()` reference**, never a declaration of `--type-color` on
 * this element. A scoped declaration would be `[data-v-…]`-qualified (specificity 0,2,0) and would
 * beat the global `[data-type='fire']` rule (0,1,0), which is exactly how the badges lost their
 * colour: every chip rendered the fallback. Only the palette declares the property.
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
  display: inline-flex;
  align-items: center;
  padding: 0.08rem 0.4rem;
  border-radius: 0.25rem;
  /* solid, like the games' own badges: it has to read on the LCD from across a room */
  background: var(--type-color, #7c8088);
  border: 1px solid color-mix(in srgb, var(--type-color, #7c8088) 70%, black);
  color: white;
  font-family: var(--label);
  font-size: 0.6rem;
  font-weight: 700;
  line-height: 1.45;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  text-shadow: 0 1px 0 rgb(0 0 0 / 25%);
  white-space: nowrap;
}
.type-badge[data-size='md'] {
  font-size: 0.68rem;
  padding: 0.14rem 0.5rem;
}
</style>
