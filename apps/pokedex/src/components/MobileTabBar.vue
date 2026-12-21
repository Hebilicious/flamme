<script setup vapor lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { generationFromQuery, generationLinkQuery } from '../generation-filter.js';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';

defineProps<{
  readonly dexTarget: RouteLocationRaw;
  readonly speciesTarget: RouteLocationRaw;
  readonly section: string;
  readonly handheld: boolean;
}>();
const emit = defineEmits<{ readonly search: []; readonly random: []; readonly tools: [] }>();
const route = useRoute();
const router = useRouter();
const searchUrl = computed(
  () =>
    router.resolve({
      path: '/dex',
      query: { ...generationLinkQuery(generationFromQuery(route.query['gen'])), focus: 'search' },
    }).href,
);

function search(event: MouseEvent): void {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  emit('search');
}
</script>

<template>
  <nav class="tab-bar" aria-label="Primary" data-testid="mobile-tab-bar">
    <NavLink
      class="tab"
      :current="handheld && section === 'dex'"
      :class="{ 'is-on': section === 'dex' }"
      :to="dexTarget"
      direction="back"
    >
      <InstrumentIcon name="table" :size="22" /><span class="tab-label">Dex</span>
    </NavLink>
    <NavLink
      v-if="handheld"
      class="tab"
      :current="handheld && section === 'species'"
      :class="{ 'is-on': section === 'species' }"
      :to="speciesTarget"
    >
      <InstrumentIcon name="reticle" :size="22" /><span class="tab-label">Species</span>
    </NavLink>
    <a class="tab search" :href="searchUrl" aria-haspopup="dialog" @click="search">
      <InstrumentIcon name="search" :size="22" /><span class="tab-label">Search</span>
    </a>
    <button type="button" class="tab" data-testid="mobile-random" @click="emit('random')">
      <InstrumentIcon name="random" :size="22" /><span class="tab-label">Random</span>
    </button>
    <button
      v-if="handheld"
      type="button"
      class="tab"
      :class="{ 'is-on': section !== 'dex' && section !== 'species' }"
      aria-haspopup="dialog"
      @click="emit('tools')"
    >
      <InstrumentIcon name="tools" :size="22" /><span class="tab-label">Tools</span>
    </button>
  </nav>
</template>

<style scoped>
.tab-bar {
  display: none;
}
@media (max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem) {
  .tab-bar {
    --ring: var(--contact);
    --ring-gap: var(--rail);
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    align-items: center;
    height: 60px;
    background: var(--rail);
    color: var(--on-rail);
    box-shadow:
      inset 0 1px color-mix(in srgb, var(--rail-muted) 35%, transparent),
      0 env(safe-area-inset-bottom, 0px) var(--rail);
  }
  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: 3.25rem;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.35;
    text-decoration: none;
    position: relative;
  }
  .tab {
    --ring-offset: -4px;
  }
  .tab:hover {
    background: var(--ink-soft);
  }
  .tab.search:hover {
    background: var(--on-rail);
  }
  .tab.is-on {
    color: var(--contact);
  }
  .tab.is-on::before {
    content: '';
    width: 1.75rem;
    height: 3px;
    background: currentColor;
    position: absolute;
    top: 0;
  }
  .search {
    background: var(--contact);
    color: var(--chip-ink);
    box-shadow: var(--seam);
    border-radius: var(--radius);
    margin-inline: 4px;
  }
}
@media (max-height: 31.24rem) {
  .tab-bar {
    height: 52px;
  }
  .tab {
    min-height: var(--hit);
  }
}
</style>
