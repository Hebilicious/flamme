<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { usePendingNavigation } from '@flamme-graphql/router';
import { useSyncStatus } from '@flamme-graphql/vue';
import { useRoute, type LocationQuery } from 'vue-router';
import { RouterView } from 'vue-router/experimental/vapor';

import { DEX_SIZE, formatDexNumber } from '../../shared/dex-search.js';
import FavoritesContainer from '../components/FavoritesContainer.vue';
import InstrumentIcon from '../components/InstrumentIcon.vue';
import InstrumentSheet from '../components/InstrumentSheet.vue';
import MobileTabBar from '../components/MobileTabBar.vue';
import NavLink from '../components/NavLink.vue';
import OmniSearchModal from '../components/OmniSearchModal.vue';
import PartySheet from '../components/PartySheet.vue';
import SystemThemeMenu from '../components/SystemThemeMenu.vue';
import TelemetryLens from '../components/TelemetryLens.vue';
import { deviceMessages } from '../device-message.js';
import { useDexNavigation } from '../dex-navigation.js';
import { generationFromQuery, withGeneration } from '../generation-filter.js';
import { lastSpeciesId } from '../last-species.js';
import { MAX_PARTY_SLOTS, usePartyStore } from '../party-store.js';
import { canWarmSpecies, useSpeciesWarm } from '../prefetch.js';
import { speciesLocation, statsLocation } from '../species-path.js';
import { useFlammeTelemetry } from '../telemetry.js';

const route = useRoute();
const navigation = useDexNavigation();
const pendingNavigation = usePendingNavigation();
const { online, pending, error, syncing, status } = useSyncStatus();
const { partyIds } = usePartyStore();
const { activeType, activeSecondaryType } = useFlammeTelemetry();
const warmSpecies = useSpeciesWarm();
const generation = computed(() => generationFromQuery(route.query['gen']));
const tools = [
  { name: 'Compare', to: '/compare', icon: 'compare' },
  { name: 'Types', to: '/types', icon: 'types' },
  { name: 'Moves', to: '/moves', icon: 'moves' },
  { name: 'Abilities', to: '/abilities', icon: 'abilities' },
  { name: 'Party', to: '/party', icon: 'party' },
] as const;
const section = computed(() =>
  route.path === '/dex' ? 'dex' : (tools.find(({ to }) => route.path === to)?.icon ?? 'species'),
);
const media = window.matchMedia?.(
  '(max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem)',
);
const handheld = ref(media?.matches ?? false);
function resize(): void {
  handheld.value = media?.matches ?? false;
}

const panel = ref<'search' | 'telemetry' | 'hardware' | 'party' | 'tools' | null>(null);
const favorites = shallowRef<{ show: () => void } | null>(null);
const lastDex = shallowRef<LocationQuery>({});
watch(
  () => route.fullPath,
  () => {
    if (route.path === '/dex') lastDex.value = route.query;
  },
  { immediate: true },
);
const dexTarget = computed(() => ({
  path: '/dex',
  query:
    section.value === 'species' ? withGeneration(lastDex.value, generation.value) : lastDex.value,
}));
const speciesTarget = computed(() => speciesLocation(lastSpeciesId.value, generation.value));
const slots = computed(() => Array.from({ length: MAX_PARTY_SLOTS }, (_, i) => partyIds.value[i]));
const syncNote = computed(() => {
  if (!online.value) return pending.value ? `Offline · ${pending.value} queued` : 'Offline';
  if (pending.value)
    return `${pending.value} change${pending.value === 1 ? '' : 's'} waiting to sync`;
  return null;
});
const navigating = computed(
  () => pendingNavigation.value !== null && pendingNavigation.value.path !== route.path,
);
const warning = computed(
  () => !!error.value || !status.value.durable || deviceMessages.value.length > 0,
);
const led = computed(() => {
  if (warning.value || !online.value) return 'red';
  if (pending.value || syncing.value || navigating.value) return 'yellow';
  return 'green';
});
const readout = computed(() => {
  const message = deviceMessages.value[0];
  if (message) return message.text;
  if (error.value) return 'Sync error';
  if (!status.value.durable) return 'Session only';
  if (!online.value) return syncNote.value ?? 'Offline';
  if (pending.value || syncing.value)
    return `${pending.value} ${syncing.value ? 'syncing' : 'queued'}`;
  if (navigating.value) return 'loading…';
  return 'ready · synced';
});

const lcd = shallowRef<HTMLElement | null>(null);
const endOfScreen = shallowRef<HTMLElement | null>(null);
const moreBelow = ref(false);
let endObserver: IntersectionObserver | undefined;
watch(
  () => route.path,
  () => {
    if (panel.value !== 'telemetry') panel.value = null;
    if (lcd.value) lcd.value.scrollTop = 0;
  },
);

function onKey(event: KeyboardEvent): void {
  if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k')
    return;
  event.preventDefault();
  if (!document.querySelector('dialog[open]')) panel.value = 'search';
}

function openRandom(): void {
  const id = 1 + Math.floor(Math.random() * DEX_SIZE);
  if (canWarmSpecies()) void warmSpecies(id);
  void navigation.openSpecies(id);
}

onMounted(() => {
  window.addEventListener('keydown', onKey);
  media?.addEventListener('change', resize);
  const root = lcd.value;
  const target = endOfScreen.value;
  if (!root || !target || typeof IntersectionObserver !== 'function') return;
  endObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      moreBelow.value = entry !== undefined && !entry.isIntersecting;
    },
    { root, rootMargin: '0px 0px 1px 0px', threshold: 0 },
  );
  endObserver.observe(target);
});
onBeforeUnmount(() => {
  endObserver?.disconnect();
  media?.removeEventListener('change', resize);
  window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="shell" :data-led="led">
    <a class="skip" href="#screen" @click.prevent="lcd?.focus({ preventScroll: true })"
      >Skip to content</a
    >
    <header class="lid">
      <div class="strip crown">
        <div class="brand">
          <button
            class="sensor"
            type="button"
            aria-label="Open Flamme Telemetry Lens"
            title="Telemetry Lens"
            :aria-expanded="panel === 'telemetry'"
            @click="panel = 'telemetry'"
          >
            <span class="optic"><i></i></span>
          </button>
          <span class="lights" aria-hidden="true">
            <i class="light red-light" :class="{ 'is-lit': led === 'red' }"></i>
            <i class="light yellow-light" :class="{ 'is-lit': led === 'yellow' }"></i>
            <i class="light green-light" :class="{ 'is-lit': led === 'green' }"></i>
          </span>
          <div class="device-title">
            <NavLink :to="dexTarget" direction="back">
              <span class="brand-mark">Flamme</span>
              <span class="brand-model">Pokédex</span>
            </NavLink>
          </div>
        </div>
        <nav class="app-nav rail" aria-label="Sections">
          <NavLink
            class="nav-slab"
            :to="dexTarget"
            :current="!handheld && section === 'dex'"
            direction="back"
            data-testid="dex-slab"
            >Dex</NavLink
          >
          <NavLink
            class="nav-slab"
            :to="speciesTarget"
            :current="!handheld && section === 'species'"
            data-testid="species-slab"
            >Species</NavLink
          >
          <NavLink
            v-for="tool in tools"
            :key="tool.icon"
            :class="['nav-slab', 'nav-' + tool.icon]"
            :to="tool.to"
            :current="!handheld && section === tool.icon"
            >{{ tool.name }}</NavLink
          >
          <button
            type="button"
            class="nav-slab nav-tools"
            :class="{ 'is-current': !['dex', 'species', 'compare'].includes(section) }"
            aria-haspopup="dialog"
            @click="panel = 'tools'"
          >
            Tools
          </button>
        </nav>
        <button
          class="search-key"
          type="button"
          data-testid="omni-trigger"
          aria-haspopup="dialog"
          aria-label="Search Pokédex"
          aria-keyshortcuts="Control+k Meta+k"
          @click="panel = 'search'"
        >
          <InstrumentIcon name="search" :size="18" /><span>Search</span><kbd>⌘K</kbd>
        </button>
        <button
          type="button"
          class="icon-key pulse"
          data-tip="Telemetry Lens"
          aria-label="Telemetry Lens"
          aria-haspopup="dialog"
          @click="panel = 'telemetry'"
        >
          <InstrumentIcon name="telemetry" :size="22" />
        </button>
        <button
          type="button"
          class="icon-key system"
          data-tip="Hardware"
          aria-label="Hardware"
          aria-haspopup="dialog"
          @click="panel = 'hardware'"
        >
          <InstrumentIcon name="hardware" :size="21" />
        </button>
      </div>
    </header>

    <main class="screen">
      <div
        ref="lcd"
        id="screen"
        class="lcd"
        :class="{ 'dex-scroll': section === 'dex' }"
        :data-testid="section === 'dex' ? 'dex-scroll' : undefined"
        tabindex="-1"
      >
        <div class="strip display">
          <RouterView />
          <span ref="endOfScreen" class="lcd-end" aria-hidden="true"></span>
        </div>
      </div>
      <span class="lcd-more" :data-visible="String(moreBelow)" aria-hidden="true"></span>
    </main>

    <footer class="dock rail">
      <div class="strip dock-content">
        <div class="party">
          <button type="button" class="party-label" aria-haspopup="dialog" @click="panel = 'party'">
            <span>Battle Party</span><b>{{ partyIds.length }} / 6</b>
            <span class="occupancy" aria-hidden="true"
              ><i v-for="(id, slot) in slots" :key="slot" :class="{ full: id }"></i
            ></span>
          </button>
          <div class="sockets">
            <template v-for="(id, i) in slots" :key="i">
              <NavLink
                v-if="id"
                class="socket occupied"
                :to="speciesLocation(id, generation)"
                :title="formatDexNumber(id)"
              >
                <img
                  :src="`/sprites/${id}.png`"
                  width="44"
                  height="44"
                  :alt="formatDexNumber(id)"
                />
              </NavLink>
              <button
                v-else
                type="button"
                class="socket"
                :aria-label="'Add to party, slot ' + (i + 1)"
                title="Add to party"
                @click="panel = 'party'"
              >
                <InstrumentIcon name="plus" :size="16" />
              </button>
            </template>
          </div>
        </div>
        <FavoritesContainer ref="favorites" />
        <button
          type="button"
          class="status"
          aria-haspopup="dialog"
          :title="readout"
          @click="panel = 'telemetry'"
        >
          <i class="light is-lit" :class="`${led}-light`" aria-hidden="true"></i>
          <span class="status-readout" role="status" data-testid="device-status">{{
            readout
          }}</span>
          <span
            v-if="syncNote"
            data-testid="sync-status"
            class="visually-hidden"
            :data-online="String(online)"
            :data-pending="String(pending)"
            >{{ syncNote }}</span
          >
          <span
            v-for="message in deviceMessages"
            :key="message.id"
            class="visually-hidden"
            :data-testid="message.testid"
            >{{ message.text }}</span
          >
        </button>
        <button
          type="button"
          class="icon-key dice"
          aria-label="Random species"
          data-tip="Random species"
          @click="openRandom"
        >
          <InstrumentIcon name="random" :size="24" />
        </button>
      </div>
      <span class="dock-light" :data-type="activeType" aria-hidden="true"></span>
      <span
        v-if="activeSecondaryType"
        class="dock-light secondary"
        :data-type="activeSecondaryType"
        aria-hidden="true"
      ></span>
    </footer>

    <MobileTabBar
      :handheld="handheld"
      :dex-target="dexTarget"
      :species-target="speciesTarget"
      :section="section"
      @search="panel = 'search'"
      @random="openRandom"
      @tools="panel = 'tools'"
    />
    <OmniSearchModal
      v-if="panel === 'search'"
      :tools="tools"
      :dex-target="dexTarget"
      @close="panel = null"
      @telemetry="panel = 'telemetry'"
    />
    <SystemThemeMenu v-if="panel === 'hardware'" @close="panel = null" />
    <TelemetryLens v-if="panel === 'telemetry'" @close="panel = null" />
    <PartySheet v-if="panel === 'party'" @close="panel = null" />
    <InstrumentSheet v-if="panel === 'tools'" title="Tools" @close="panel = null">
      <nav class="tools-grid" aria-label="Tools">
        <NavLink
          v-for="tool in tools"
          :key="tool.icon"
          :to="tool.to"
          :current="section === tool.icon"
          class="key"
          @click="panel = null"
        >
          <InstrumentIcon :name="tool.icon" />{{ tool.name }}
        </NavLink>
        <NavLink :to="statsLocation(lastSpeciesId, generation)" class="key" @click="panel = null"
          ><InstrumentIcon name="table" />Stats</NavLink
        >
        <button type="button" class="key" @click="panel = 'telemetry'">
          <InstrumentIcon name="telemetry" />Telemetry
        </button>
        <button
          type="button"
          class="key"
          @click="
            panel = null;
            favorites?.show();
          "
        >
          <InstrumentIcon name="star" />Favorites
        </button>
      </nav>
    </InstrumentSheet>
  </div>
</template>
<style scoped>
.shell {
  height: 100vh;
  height: 100dvh;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto auto;
  grid-template-columns: minmax(0, 1fr);
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
    env(safe-area-inset-left);
  background: var(--housing);
}
.strip {
  width: min(calc(100% - 2 * var(--gutter)), 1536px);
  margin-inline: auto;
  min-width: 0;
}
.skip {
  position: absolute;
  z-index: 20;
  top: -10rem;
  left: 1rem;
  background: var(--panel);
  color: var(--ink);
  padding: 1rem;
}
.skip:focus {
  top: 1rem;
}
.lid {
  position: relative;
  height: var(--crown);
  border-top: 3px solid var(--edge);
  color: var(--on-housing);
  background: var(--housing);
  box-shadow: var(--seam);
  z-index: 8;
  --ring: var(--contact);
  --ring-gap: var(--rail);
  --lid-step: 58%;
}
.lid::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 19px;
  pointer-events: none;
  background: color-mix(in srgb, var(--housing) 72%, black);
  clip-path: polygon(
    0 100%,
    calc(var(--gutter) + 109px) 100%,
    calc(var(--gutter) + 117px) var(--lid-step),
    100% var(--lid-step),
    100% 100%
  );
}
:global([data-theme='olive']) .lid {
  background-image: radial-gradient(#10172030 0.6px, transparent 0.8px);
  background-size: 2px 2px;
}
.crown {
  display: grid;
  height: 100%;
  padding-bottom: 6px;
  gap: 12px;
  align-items: center;
  grid-template-columns: 212px minmax(0, 1fr) 184px 44px 44px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}
.sensor {
  flex: none;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border-radius: 50%;
}
.optic {
  position: relative;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  background: var(--rim);
  box-shadow:
    0 2px 0 #07101d8c,
    0 0 0 1px #07101d80;
  border-radius: 50%;
}
.optic::before {
  content: '';
  position: absolute;
  inset: 2px;
  border-radius: 50%;
  border: 3px solid #081522;
  background: radial-gradient(circle at 32% 24%, var(--lens-glint), var(--lens-core) 58%, #061336);
  box-shadow:
    inset 0 0 0 2px #58d7ff,
    inset 0 -3px 4px #0bf6ff80;
}
.optic::after {
  position: absolute;
  content: '';
  width: 34%;
  height: 34%;
  background: #051c4c;
  border-radius: 50%;
  box-shadow:
    inset 0 0 3px #009cdb,
    0 0 0 1px #8be5fbad;
}
.sensor:hover .optic::after {
  background: #093578;
}
.optic i {
  position: absolute;
  width: 60%;
  height: 60%;
  border-radius: 50%;
  border: 1.5px solid var(--lens-glint);
  border-inline-color: transparent;
  transform: rotate(-25deg);
}
.optic i::after {
  position: absolute;
  content: '';
  top: -3%;
  left: 17%;
  width: 24%;
  height: 16%;
  background: white;
  border-radius: 50%;
}
.sensor[aria-expanded='true'] .optic i {
  animation: aperture 180ms var(--snap);
}
@keyframes aperture {
  50% {
    transform: rotate(-5deg);
  }
}
.lights {
  display: flex;
  align-items: center;
  gap: 5px;
  border-radius: 12px;
  background: #07101d;
  padding: 5px;
  box-shadow: 0 1px #ffffff45;
}
.light {
  display: block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #303a43;
  box-shadow: inset 0 1px #ffffff45;
  flex: none;
}
.red-light {
  --lamp: var(--offline);
}
.yellow-light {
  --lamp: var(--queued);
}
.green-light {
  --lamp: var(--synced);
}
.light.is-lit {
  background: var(--lamp);
  box-shadow:
    0 0 7px color-mix(in srgb, var(--lamp) 55%, transparent),
    inset 0 1px #fff9;
}
.device-title {
  align-self: flex-start;
  line-height: 1.35;
}
.device-title a {
  display: flex;
  flex-direction: column;
  justify-content: center;
  height: 48px;
}
.device-title a:hover {
  color: var(--contact);
}
.brand-mark {
  font: 600 0.6875rem var(--digits);
  line-height: 1.35;
  text-transform: uppercase;
  letter-spacing: 0.16em;
}
.brand-model {
  font: 700 1.25rem var(--display);
  line-height: 1.35;
  letter-spacing: -0.04em;
}
.app-nav {
  display: flex;
  align-items: center;
  align-self: flex-start;
  margin-top: calc((var(--crown) - 59px) / 2);
  height: 50px;
  padding: 3px;
  border-radius: 8px;
  box-shadow:
    inset 0 2px 2px #0006,
    0 1px #fff4;
  gap: 2px;
  min-width: 0;
}
.nav-slab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 0 auto;
  border-radius: 5px;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.4;
  padding: 0.2rem 0.75rem;
  height: 44px;
  color: var(--on-rail);
}
.nav-slab:hover {
  background: var(--ink-soft);
}
.nav-slab:active {
  background: var(--shell-deep);
}
.nav-slab.is-current {
  --ink: var(--chip-ink);
  background: linear-gradient(
    var(--contact),
    color-mix(in srgb, var(--contact) 91%, var(--chip-ink))
  );
  color: var(--ink);
  box-shadow: var(--seam);
}
.nav-slab.is-current:hover {
  background: var(--on-rail);
}
.nav-slab.is-current::before {
  content: '';
  position: absolute;
  bottom: 0;
  left: calc(50% - 4px);
  border: 4px solid transparent;
  border-top: 0;
  border-bottom: 4px solid var(--rail);
}
.nav-tools {
  display: none;
}
.search-key,
.crown > .icon-key {
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--on-housing) 38%, transparent);
  background: #060e202b;
  box-shadow: var(--seam);
  height: 44px;
}
.search-key {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding-inline: 0.75rem;
  font-size: 0.875rem;
  font-weight: 600;
}
.search-key kbd {
  font: 600 0.8125rem/1.375rem var(--digits);
  margin-left: auto;
  background: #06132560;
  padding: 0 0.375rem;
  border-radius: 4px;
}
.crown .search-key:hover,
.crown > .icon-key:hover {
  background: #07101d70;
}
.crown .system {
  background: repeating-linear-gradient(90deg, #ffffff14 0 1px, transparent 1px 3px), #060e202b;
}
.screen {
  min-height: 0;
  min-width: 0;
  margin-inline: 4px;
  background: var(--deck);
  position: relative;
}
.lcd {
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) var(--deck);
  overscroll-behavior: contain;
  container: lcd / size;
  --ring-offset: -4px;
}
.display {
  --ring-offset: 2px;
}
.lcd.dex-scroll {
  overflow-anchor: none;
}
.display {
  width: min(calc(100% - 2 * var(--gutter) + 8px), 1536px);
  min-height: 100%;
  display: flex;
  flex-direction: column;
}
.lcd-end {
  display: block;
  height: 0;
  flex: none;
}
.lcd-more {
  position: absolute;
  bottom: 0;
  width: 100%;
  height: 18px;
  overflow: hidden;
  pointer-events: none;
  display: none;
  z-index: 5;
  background: linear-gradient(transparent, #06132133);
}
.lcd-more[data-visible='true'] {
  display: block;
}
.dock {
  position: relative;
  height: var(--dock);
  z-index: 7;
  box-shadow: inset 0 2px #ffffff20;
}
.dock-content {
  display: grid;
  grid-template-columns: 430px minmax(0, 1fr) 212px 48px;
  align-items: center;
  height: 100%;
  gap: 16px;
}
.dock-light {
  position: absolute;
  top: 0;
  left: 0;
  width: 47%;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--type-color), transparent);
}
.dock-light.secondary {
  left: auto;
  right: 0;
}
.party,
.sockets {
  display: flex;
  align-items: center;
  gap: 6px;
}
.party-label {
  display: grid;
  gap: 1px;
  text-align: left;
  font: 600 0.875rem/1.25rem var(--body);
  min-height: var(--hit);
  align-content: center;
  width: 100px;
}
.party-label:hover {
  color: var(--contact);
}
.party-label b {
  color: var(--rail-muted);
  font: 500 0.8125rem/1.125rem var(--digits);
}
.socket {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  color: var(--rail-muted);
  position: relative;
  background: var(--shell-deep);
}
.socket::before {
  position: absolute;
  content: '';
  inset: 3px;
  border: 1px dashed var(--rail-muted);
  border-radius: 50%;
  opacity: 0.65;
}
.socket::after {
  position: absolute;
  content: '';
  top: 24%;
  right: 7%;
  width: 7px;
  height: 2px;
  transform: rotate(-30deg);
  background: currentColor;
}
.socket:hover {
  color: var(--contact);
  background: var(--ink-soft);
}
.occupied {
  background: var(--deck);
}
.occupied img {
  image-rendering: pixelated;
  z-index: 1;
}
.occupied::before {
  border-style: solid;
  border-color: var(--chip-ink);
}
.occupancy {
  display: none;
}
.status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  min-width: 0;
  height: 2.1rem;
  min-height: var(--hit);
  font: 500 0.8125rem/1.125rem var(--digits);
  color: var(--rail-muted);
}
.status-readout {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.dice {
  color: var(--contact);
  background: var(--ink-soft);
  box-shadow: var(--seam);
}
.dice::after {
  top: auto !important;
  bottom: calc(100% + 4px);
}
.tools-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}
.tools-grid .key {
  flex-direction: column;
  min-height: 5rem;
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .crown {
    grid-template-columns: 244px minmax(0, 1fr) 224px 44px 44px;
  }
  .brand {
    gap: 1rem;
  }
  .brand-model {
    font-size: 1.375rem;
  }
}
@media (max-width: 79.99rem) {
  .crown {
    grid-template-columns: 190px minmax(0, 1fr) 148px 44px 44px;
    gap: 8px;
  }
  .brand {
    gap: 0.5rem;
  }
  .nav-slab {
    padding-inline: 0.5rem;
  }
  .dock-content {
    grid-template-columns: 430px minmax(0, 1fr) 176px 48px;
  }
}
@media (max-width: 69.99rem) {
  .crown {
    grid-template-columns: 180px minmax(0, 1fr) 132px 44px 44px;
  }
  .nav-tools {
    display: flex;
  }
  .nav-types,
  .nav-moves,
  .nav-abilities,
  .nav-party {
    display: none;
  }
  .search-key {
    padding-inline: 0.5rem;
    gap: 0.375rem;
  }
  .dock-content {
    grid-template-columns: minmax(0, 1fr) auto 160px 44px;
    gap: 8px;
  }
  .socket {
    width: 44px;
    height: 44px;
  }
}
@media (max-width: 55rem) {
  .crown {
    grid-template-columns: 180px minmax(0, 1fr) 44px 44px 44px;
  }
  .search-key {
    justify-content: center;
  }
  .search-key span,
  .search-key kbd {
    display: none;
  }
}
@media (min-width: 48.01rem) {
  @container device (max-width: 69.99rem) {
    .crown {
      grid-template-columns: max-content minmax(0, 1fr) 44px 44px 44px;
      gap: 8px;
    }
    .nav-slab {
      padding-inline: 0.5rem;
    }
    .nav-tools {
      display: flex;
    }
    .nav-types,
    .nav-moves,
    .nav-abilities,
    .nav-party,
    .search-key span,
    .search-key kbd {
      display: none;
    }
    .search-key {
      justify-content: center;
      padding: 0;
    }
    .brand {
      gap: 8px;
    }
    .brand-mark {
      display: none;
    }
    .brand-model {
      font-size: 1.125rem;
    }
    .dock-content {
      grid-template-columns: minmax(0, 1fr) auto 10rem 44px;
      gap: 8px;
    }
    .party-label {
      width: auto;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .dock-content :deep(.favorites-slot),
    .dock-content :deep(.title) {
      display: none;
    }
  }
  @container device (max-width: 48rem) {
    .sockets {
      display: none;
    }
    .nav-compare {
      display: none;
    }
  }
}
@media (max-width: 48rem) {
  .lid {
    clip-path: none;
  }
}
@media (max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem) {
  .lid::after,
  .app-nav,
  .search-key,
  .sockets,
  .dice {
    display: none;
  }
  .crown {
    grid-template-columns: minmax(0, 1fr) 44px 44px;
    padding-bottom: 2px;
  }
  .sensor {
    width: 44px;
    height: 44px;
  }
  .optic {
    width: 36px;
    height: 36px;
  }
  .lights {
    padding-inline: 3px;
  }
  .brand-model {
    font-size: 1.125rem;
  }
  .dock-content {
    grid-template-columns: 96px minmax(0, 1fr) 72px;
    gap: 4px;
  }
  .dock-content :deep(.favorites) {
    grid-column: 3;
    grid-row: 1;
  }
  .party-label {
    grid-template-columns: auto 1fr;
    font-size: 0.8125rem;
    line-height: 1rem;
    gap: 4px 0.375rem;
  }
  .party-label span:first-child {
    font-size: 0;
  }
  .party-label span:first-child::after {
    content: 'Party';
    font-size: 0.8125rem;
  }
  .party-label b {
    font-size: 0.75rem;
    line-height: 1rem;
  }
  .occupancy {
    display: flex;
    gap: 3px;
    grid-column: 1/-1;
  }
  .occupancy i {
    width: 11px;
    height: 4px;
    border-radius: 1px;
    background: var(--ink-soft);
  }
  .occupancy i.full {
    background: var(--contact);
  }
  .status {
    grid-row: 1;
    grid-column: 2;
    gap: 6px;
    font-size: 0.75rem;
  }
}
@media (max-width: 22rem) {
  .brand {
    gap: 4px;
  }
  .brand-model {
    font-size: 1rem;
  }
  .crown {
    gap: 4px;
  }
}
@media (max-height: 31.24rem) {
  .crown {
    padding: 0;
  }
  .sensor,
  .device-title a {
    height: 44px;
  }
  .lid::after {
    display: none;
  }
  .optic {
    width: 36px;
    height: 36px;
  }
  .app-nav {
    height: 44px;
    margin: 0;
  }
  .nav-slab {
    height: 40px;
  }
  .dock {
    display: none;
  }
}
@media (max-width: 62rem) and (max-height: 31.24rem) {
  .dock {
    display: block;
    position: absolute;
    top: calc(env(safe-area-inset-top) + 3px);
    right: calc(env(safe-area-inset-right) + var(--gutter) + 104px);
    z-index: 9;
    height: 44px;
    background: transparent;
    box-shadow: none;
  }
  .dock-content {
    display: flex;
    flex-direction: row-reverse;
    width: auto;
  }
  .dock-content :deep(.favorites) {
    max-height: 44px;
  }
  .status {
    width: 9rem;
    color: var(--on-housing);
  }
  .party,
  .dock-light {
    display: none;
  }
}
@media (max-width: 34rem) and (max-height: 31.24rem) {
  .pulse {
    display: none;
  }
  .crown {
    grid-template-columns: minmax(0, 1fr) 44px;
  }
  .dock {
    right: calc(env(safe-area-inset-right) + var(--gutter) + 48px);
  }
  .status {
    display: none;
  }
}
</style>
