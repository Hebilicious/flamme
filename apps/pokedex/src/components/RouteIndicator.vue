<script setup vapor lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';

const props = defineProps<{ readonly section: string }>();
const indicator = shallowRef<HTMLElement | null>(null);
let observer: ResizeObserver | undefined;

function align(slide = false): void {
  const pill = indicator.value;
  const rail = pill?.parentElement;
  if (!pill || !rail) return;
  const selected = Array.from(rail.querySelectorAll<HTMLElement>('.is-current, .is-on')).find(
    (item) => item.offsetWidth > 0,
  );
  if (!selected) {
    pill.style.visibility = 'hidden';
    return;
  }
  pill.style.transition = slide ? '' : 'none';
  pill.style.visibility = 'visible';
  pill.style.transform = `translate3d(${selected.offsetLeft}px, 0, 0) scaleX(${selected.offsetWidth / pill.offsetWidth})`;
}

onMounted(() => {
  align();
  const rail = indicator.value?.parentElement;
  if (!rail || typeof ResizeObserver !== 'function') return;
  observer = new ResizeObserver(() => align());
  for (const child of rail.children) {
    if (child !== indicator.value) observer.observe(child);
  }
});
watch(
  () => props.section,
  () => align(true),
  { flush: 'post' },
);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <span ref="indicator" class="route-indicator" aria-hidden="true"></span>
</template>

<style scoped>
.route-indicator {
  position: absolute;
  visibility: hidden;
  pointer-events: none;
  left: 0;
  inset-block: 4px;
  width: 6rem;
  transform-origin: left center;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--signal) 74%, var(--rail));
  background: linear-gradient(
    color-mix(in srgb, var(--signal) 26%, var(--rail)),
    color-mix(in srgb, var(--signal) 12%, var(--rail))
  );
  box-shadow:
    inset 0 1px #ffffff38,
    inset 0 -2px #01071366,
    0 0 10px var(--glow);
  transition: transform 170ms var(--snap);
}
</style>
