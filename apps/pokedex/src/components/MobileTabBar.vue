<script setup vapor lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { generationFromQuery, generationLinkQuery } from '../generation-filter.js';
import InstrumentIcon, { type InstrumentIconName } from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';
import RouteIndicator from './RouteIndicator.vue';

defineProps<{
  readonly dexTarget: RouteLocationRaw;
  readonly speciesTarget: RouteLocationRaw;
  readonly section: string;
  readonly tool?: { name: string; icon: InstrumentIconName } | undefined;
  readonly handheld: boolean;
}>();
const emit = defineEmits<{
  readonly search: [];
  readonly random: [event: MouseEvent];
  readonly tools: [];
}>();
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
    <RouteIndicator :section="section" />
    <NavLink
      class="tab"
      :current="handheld && section === 'dex'"
      :class="{ 'is-on': section === 'dex' }"
      :to="dexTarget"
      direction="back"
    >
      <InstrumentIcon name="dex" :size="22" /><span class="tab-label">Dex</span>
    </NavLink>
    <NavLink
      v-if="handheld"
      class="tab"
      :current="handheld && section === 'species'"
      :class="{ 'is-on': section === 'species' }"
      :to="speciesTarget"
    >
      <InstrumentIcon name="species" :size="22" /><span class="tab-label">Species</span>
    </NavLink>
    <a class="tab search" :href="searchUrl" aria-haspopup="dialog" @click="search">
      <InstrumentIcon name="search" :size="22" /><span class="tab-label">Search</span>
    </a>
    <button type="button" class="tab" data-testid="mobile-random" @click="emit('random', $event)">
      <InstrumentIcon name="random" :size="22" /><span class="tab-label">Random</span>
    </button>
    <button
      v-if="handheld"
      type="button"
      class="tab"
      :class="{ 'is-on': section !== 'dex' && section !== 'species' }"
      :aria-current="section !== 'dex' && section !== 'species' ? 'page' : undefined"
      aria-haspopup="dialog"
      :aria-label="tool ? tool.name + ' · Tools' : 'Tools'"
      @click="emit('tools')"
    >
      <InstrumentIcon :name="tool?.icon ?? 'tools'" :size="22" /><span class="tab-label">{{
        tool?.name ?? 'Tools'
      }}</span>
    </button>
  </nav>
</template>

<style scoped>
.tab-bar {
  display: none;
}
@media (max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem) {
  .tab-bar {
    --ring: var(--signal);
    position: relative;
    padding-inline: 4px;
    gap: 2px;
    --ring-gap: var(--rail);
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    align-items: center;
    height: 60px;
    background: linear-gradient(#ffffff0a, transparent 50%), var(--rail);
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
    --ring-offset: -4px;
    border-radius: var(--radius);
    transition: transform 120ms var(--snap);
  }
  .tab:active {
    transform: scale(0.97);
  }
  .tab.is-on {
    color: var(--on-rail);
  }
  .is-on svg {
    color: var(--signal);
    filter: drop-shadow(0 0 5px var(--glow));
  }
  .search {
    color: var(--signal);
    box-shadow:
      inset 0 1px #ffffff30,
      inset 0 -2px #0006;
    background: var(--ink-soft);
    margin-inline: 2px;
  }
}
@media (hover: hover) and (pointer: fine) {
  .search:hover {
    color: var(--on-rail);
  }
  .tab:hover {
    background: #ffffff12;
    box-shadow: inset 0 0 0 1px var(--signal);
  }
}
@media (max-width: 22rem) {
  .tab {
    font-size: 0.6875rem;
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
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .tab-bar {
    height: 48px;
  }
  .tab {
    min-height: 44px;
    gap: 0;
  }
}
</style>
