<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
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
import RouteIndicator from '../components/RouteIndicator.vue';
import FlammeWordmark from '../components/FlammeWordmark.vue';
import TelemetryLens from '../components/TelemetryLens.vue';
import { deviceMessages } from '../device-message.js';
import { useDexNavigation } from '../dex-navigation.js';
import { generationFromQuery, withGeneration } from '../generation-filter.js';
import { useSheets, withoutSheet } from '../sheet.js';
import { lastSpeciesId } from '../last-species.js';
import { canWarmSpecies, useSpeciesWarm } from '../prefetch.js';
import { MAX_PARTY_SLOTS } from '../saved-teams.js';
import { speciesLocation } from '../species-path.js';
import { useTeams } from '../teams.js';
import { useFlammeTelemetry } from '../telemetry.js';

import { useHardwareTheme } from '../theme-store.js';
import { prefersReducedMotion, runViewTransition } from '../view-transition.js';

const { theme, setTheme } = useHardwareTheme();
const route = useRoute();
const navigation = useDexNavigation();
const pendingNavigation = usePendingNavigation();
const { online, pending, error, syncing, status } = useSyncStatus();
const { partyIds } = useTeams();
const { activeType, activeSecondaryType, activeRequests } = useFlammeTelemetry();
const warmSpecies = useSpeciesWarm();
const generation = computed(() => generationFromQuery(route.query['gen']));
const tools = [
  { name: 'Types', to: '/types', icon: 'types' },
  { name: 'Moves', to: '/moves', icon: 'moves' },
  { name: 'Abilities', to: '/abilities', icon: 'abilities' },
  { name: 'Items', to: '/items', icon: 'items' },
  { name: 'Party', to: '/party', icon: 'party' },
] as const;
const tool = computed(() => tools.find(({ to }) => route.path === to));
const section = computed(() => (route.path === '/dex' ? 'dex' : (tool.value?.icon ?? 'species')));
const media = window.matchMedia?.(
  '(max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem)',
);
const handheld = ref(media?.matches ?? false);
function resize(): void {
  handheld.value = media?.matches ?? false;
}

const { sheet, open: openSheet, close: closeSheet } = useSheets();
const telemetry = ref(false);
const partyDock = shallowRef<HTMLElement | null>(null);
async function closeBox() {
  await closeSheet();
  await nextTick();
  if (document.activeElement === document.body) {
    const dock = partyDock.value;
    (
      dock?.querySelector<HTMLElement>('button.socket') ??
      dock?.querySelector<HTMLElement>('.party-label')
    )?.focus();
  }
}
const favorites = shallowRef<{ show: () => void } | null>(null);
const lastDex = shallowRef<LocationQuery>({});
watch(
  () => route.fullPath,
  () => {
    if (route.path === '/dex') lastDex.value = withoutSheet(route.query);
  },
  { immediate: true },
);
const dexTarget = computed(() => ({
  path: '/dex',
  query:
    section.value === 'species' ? withGeneration(lastDex.value, generation.value) : lastDex.value,
}));
const speciesTarget = computed(() =>
  speciesLocation(lastSpeciesId.value, generation.value, route.query),
);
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
    if (lcd.value) lcd.value.scrollTop = 0;
  },
);

function onKey(event: KeyboardEvent): void {
  if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k')
    return;
  event.preventDefault();
  if (!document.querySelector('dialog[open]')) openSearch();
}

function openSearch() {
  void runViewTransition(() => openSheet('search'), { direction: 'none' });
}

function openRandom(event: MouseEvent): void {
  if (!prefersReducedMotion() && event.currentTarget instanceof HTMLElement) {
    const die = event.currentTarget.querySelector('svg');
    die?.animate?.(
      [
        { transform: 'rotate(0) scale(1)' },
        { transform: 'rotate(145deg) scale(0.85)', offset: 0.32 },
        { transform: 'rotate(360deg) scale(1)' },
      ],
      {
        duration: 280,
        easing: getComputedStyle(event.currentTarget).getPropertyValue('--snap') || 'ease-out',
      },
    );
  }
  const id = 1 + Math.floor(Math.random() * DEX_SIZE);
  if (canWarmSpecies()) void warmSpecies(id);
  void navigation.openSpecies(id, 'forward');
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
  <div
    class="shell"
    :data-led="led"
    :data-type="activeType"
    :data-secondary-type="activeSecondaryType"
  >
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
            data-tip="Telemetry Lens"
            aria-haspopup="dialog"
            :class="{ scanning: activeRequests.length || syncing || navigating }"
            :aria-expanded="telemetry"
            @click="telemetry = true"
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
              <FlammeWordmark class="brand-mark" />
              <span class="brand-model">Pokédex</span>
            </NavLink>
          </div>
        </div>
        <nav class="app-nav rail" aria-label="Sections">
          <RouteIndicator :section="section" />
          <NavLink
            class="nav-slab"
            :to="dexTarget"
            :current="!handheld && section === 'dex'"
            direction="back"
            data-testid="dex-slab"
            ><InstrumentIcon name="dex" :size="19" />Dex</NavLink
          >
          <NavLink
            class="nav-slab"
            :to="speciesTarget"
            :current="!handheld && section === 'species'"
            data-testid="species-slab"
            ><InstrumentIcon name="species" :size="19" />Species</NavLink
          >
          <NavLink
            v-for="tool in tools"
            :key="tool.icon"
            :class="['nav-slab', 'nav-' + tool.icon]"
            :to="tool.to"
            :current="!handheld && section === tool.icon"
            ><InstrumentIcon :name="tool.icon" :size="19" />{{ tool.name }}</NavLink
          >
          <button
            type="button"
            class="nav-slab nav-tools"
            :aria-label="tool ? tool.name + ' · Tools' : 'Tools'"
            :aria-current="tool && !handheld ? 'page' : undefined"
            :class="{ 'is-current': section !== 'dex' && section !== 'species' }"
            aria-haspopup="dialog"
            @click="openSheet('tools')"
          >
            <InstrumentIcon :name="tool?.icon ?? 'tools'" :size="19" />{{ tool?.name ?? 'Tools' }}
            <InstrumentIcon name="chevron-down" :size="14" />
          </button>
        </nav>
        <button
          class="search-key"
          type="button"
          data-testid="omni-trigger"
          data-tip="Search · ⌘K"
          aria-haspopup="dialog"
          aria-label="Search Pokédex"
          aria-keyshortcuts="Control+k Meta+k"
          @click="openSearch"
        >
          <InstrumentIcon name="search" :size="20" />
        </button>
        <button
          type="button"
          class="icon-key system"
          role="switch"
          aria-label="Dark mode"
          :aria-checked="theme === 'obsidian'"
          :data-tip="theme === 'obsidian' ? 'Switch to light mode' : 'Switch to dark mode'"
          @click="setTheme(theme === 'obsidian' ? 'crimson' : 'obsidian')"
        >
          <span class="theme-face">
            <InstrumentIcon class="day" name="sun" :size="21" />
            <InstrumentIcon class="night" name="moon" :size="20" />
          </span>
        </button>
      </div>
    </header>

    <main class="screen">
      <div
        ref="lcd"
        id="screen"
        class="lcd"
        :data-type="activeType"
        :data-secondary-type="activeSecondaryType"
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

    <aside class="dock rail" aria-label="Party and favorites">
      <div class="strip dock-content">
        <div ref="partyDock" class="party">
          <button
            type="button"
            class="party-label"
            aria-haspopup="dialog"
            @click="openSheet('party')"
          >
            <span><span class="party-prefix">Battle </span>Party</span
            ><b>{{ partyIds.length }} / 6</b>
            <span class="occupancy" aria-hidden="true"
              ><i v-for="(id, slot) in slots" :key="slot" :class="{ full: id }"></i
            ></span>
          </button>
          <div class="sockets">
            <template v-for="(id, i) in slots" :key="i">
              <NavLink
                v-if="id"
                class="socket occupied"
                :to="speciesLocation(id, generation, route.query)"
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
                @click="openSheet('party')"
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
          @click="telemetry = true"
        >
          <i class="light is-lit" :class="`${led}-light`" aria-hidden="true"></i>
          <span class="status-readout" role="status" data-testid="device-status">{{
            readout
          }}</span>
          <span class="status-short" aria-hidden="true">
            {{
              !online
                ? 'Offline'
                : warning
                  ? 'Alert'
                  : pending
                    ? pending
                    : syncing || navigating
                      ? 'Busy'
                      : 'Synced'
            }}
          </span>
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
    </aside>

    <MobileTabBar
      :tool="tool"
      :handheld="handheld"
      :dex-target="dexTarget"
      :species-target="speciesTarget"
      :section="section"
      @search="openSearch"
      @random="openRandom"
      @tools="openSheet('tools')"
    />
    <OmniSearchModal
      v-if="sheet === 'search'"
      :tools="tools"
      :dex-target="dexTarget"
      @close="closeSheet()"
      @telemetry="telemetry = true"
    />
    <TelemetryLens v-if="telemetry" @close="telemetry = false" />
    <PartySheet v-if="sheet === 'party'" @close="closeBox" />
    <InstrumentSheet v-if="sheet === 'tools'" title="Tools" @close="closeSheet()">
      <nav class="tools-grid" aria-label="Tools">
        <NavLink
          v-for="tool in tools"
          :key="tool.icon"
          :to="tool.to"
          :current="section === tool.icon"
          class="key"
        >
          <InstrumentIcon :name="tool.icon" />{{ tool.name }}
        </NavLink>
        <button
          type="button"
          class="key"
          @click="
            closeSheet();
            telemetry = true;
          "
        >
          <InstrumentIcon name="telemetry" />Telemetry
        </button>
        <button type="button" class="key" @click="favorites?.show()">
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
  --bezel: 10px;
  --signal: color-mix(in srgb, var(--type-color) 76%, var(--on-rail));
  --glow: color-mix(in srgb, var(--signal) 30%, transparent);
  --secondary: var(--secondary-color, var(--type-color));
  --trim: color-mix(in srgb, var(--housing) 70%, black);
  background:
    linear-gradient(90deg, #ffffff38, transparent 3px, transparent calc(100% - 4px), #0004),
    linear-gradient(
      175deg,
      var(--shell-highlight, color-mix(in srgb, var(--housing) 91%, var(--edge))),
      var(--housing) 25%,
      var(--trim) 90%
    );
  box-shadow:
    inset 0 1px #fff6,
    inset 0 -2px #0005;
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
  border-top: 3px solid var(--crown-rim, transparent);
  color: var(--on-housing);
  background:
    linear-gradient(179deg, #fff1, transparent 45%, #0001),
    linear-gradient(105deg, transparent 10%, #ffffff09 28%, transparent 56%);
  box-shadow: inset 0 1px #ffffff25;
  z-index: 8;
  --ring: var(--contact);
  --lid-step: 58%;
}
.lid::after {
  content: '';
  position: absolute;
  z-index: -1;
  inset: auto 0 0;
  height: 19px;
  pointer-events: none;
  background:
    linear-gradient(to bottom, var(--trim) 57%, #030910b0 58%, #fff3 64%, transparent 68%),
    var(--trim);
  clip-path: polygon(
    0 100%,
    calc(var(--gutter) + 176px) 100%,
    calc(var(--gutter) + 190px) var(--lid-step),
    100% var(--lid-step),
    100% 100%
  );
}
.crown {
  display: grid;
  height: 100%;
  padding-bottom: 9px;
  gap: 12px;
  align-items: center;
  grid-template-columns: 212px minmax(0, 1fr) 48px 48px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .brand::after {
    content: '';
    flex: 1;
    height: 1.375rem;
    margin-inline-end: 0.25rem;
    transform: skew(-22deg);
    background: repeating-linear-gradient(90deg, #0005 0 2px, #fff3 2px 3px, transparent 3px 6px);
  }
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
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  background: conic-gradient(from 25deg, #e1f2fe, #5e758d 21%, #f4fbff 43%, #8797a1 70%, white);
  box-shadow:
    0 3px 0 #07101d8c,
    0 0 0 2px #07101d80,
    0 1px 0 3px #ffffff38;
  border-radius: 50%;
}
.optic::before {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  border: 3px solid #081522;
  background: radial-gradient(
    circle at 32% 24%,
    white,
    var(--lens-glint) 9%,
    #16abfc 28%,
    var(--lens-core) 52%,
    #061336 84%
  );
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
.sensor::after {
  right: auto;
  left: 0;
}
.sensor::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: 50%;
  box-shadow:
    0 0 0 3px var(--lens-glint),
    0 0 12px #67edffb3;
  opacity: 0;
  transition: opacity 180ms var(--snap);
}
.sensor:is(.scanning, [aria-expanded='true'])::before {
  opacity: 1;
}
.optic i {
  position: absolute;
  width: 60%;
  height: 60%;
  border-radius: 50%;
  border: 1.5px solid var(--lens-glint);
  border-inline-color: transparent;
  transform: rotate(-25deg);
  z-index: 1;
  transition: transform 160ms var(--snap);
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
.sensor:is(.scanning, [aria-expanded='true']) .optic i {
  transform: rotate(12deg);
}
.lights {
  display: flex;
  align-items: center;
  gap: 5px;
  border-radius: 12px;
  background: var(--shell-deep);
  padding: 5px;
  box-shadow:
    inset 0 2px 3px #0008,
    0 -1px 1px #0008,
    0 1px #ffffff65;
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
    0 0 8px var(--lamp),
    0 0 2px 1px var(--lamp),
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
.brand-mark {
  align-self: start;
  width: 5.25rem;
  height: auto;
  margin: 0 0 3px 1px;
}
.brand-model {
  font: 700 1.25rem var(--display);
  line-height: 1.35;
  letter-spacing: -0.02em;
  text-shadow: 0 1px 2px #0006;
}
.app-nav {
  position: relative;
  display: flex;
  align-items: center;
  align-self: flex-start;
  margin-top: calc((var(--crown) - 62px) / 2);
  height: 50px;
  padding: 4px;
  border-radius: 10px;
  background: linear-gradient(#0002, transparent), var(--rail);
  box-shadow:
    inset 0 3px 5px #0008,
    0 -1px 1px #0007,
    0 1px 1px #fff6;
  gap: 2px;
  min-width: 0;
}
.nav-slab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 0 auto;
  gap: 0.5rem;
  border-radius: var(--radius);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.4;
  padding: 0.2rem 0.75rem;
  height: 100%;
  color: var(--on-rail);
  --ring-offset: -3px;
}
.nav-slab svg {
  color: var(--rail-muted);
  transition: transform 120ms var(--snap);
}
.nav-slab.is-current {
  --ink: var(--on-rail);
  color: var(--ink);
  background: linear-gradient(transparent 45%, #ffffff08);
}
.nav-slab.is-current svg {
  color: var(--signal);
  filter: drop-shadow(0 0 4px var(--glow));
}
.nav-slab.is-current::before {
  content: '';
  position: absolute;
  bottom: 1px;
  height: 2px;
  width: 1.5rem;
  border-radius: 1px;
  background: var(--signal);
}
.nav-tools {
  display: none;
}
.search-key,
.crown > .icon-key {
  border-radius: 9px;
  border: 1px solid #0009;
  background: linear-gradient(#ffffff24, transparent 48%, #0001), var(--rail);
  box-shadow:
    inset 0 1px #ffffff55,
    inset 0 -3px #0006,
    0 1px #fff5,
    0 2px 3px #03081055;
  color: var(--on-rail);
  height: 44px;
}
.search-key,
.theme-face {
  display: grid;
  place-items: center;
}
.theme-face svg {
  grid-area: 1 / 1;
  transition:
    opacity 180ms var(--snap),
    transform 240ms var(--snap);
}
.system[aria-checked='true'] .day,
.system[aria-checked='false'] .night {
  transform: rotate(-72deg) scale(0.65);
  opacity: 0;
}
.system[aria-checked='true'] .night {
  color: var(--contact);
}
.screen {
  position: relative;
  min-height: 0;
  min-width: 0;
  margin: 0 calc(var(--bezel) - 4px) 6px;
  padding: 4px;
  border-radius: 17px;
  background: linear-gradient(
    130deg,
    #f8ffff,
    #97a6ad 12%,
    #414957 38%,
    #c3cfd6 62%,
    #627587 85%,
    #edf9ff
  );
  box-shadow:
    0 1px 0 1px #fff5,
    0 -1px 0 1px #0009,
    0 0 0 1px var(--shell-deep);
}
[data-theme='obsidian'] .screen {
  background: linear-gradient(
    125deg,
    #8992a7,
    #363d50 12%,
    #1c1e2c 38%,
    #62697d 62%,
    #252a3a 86%,
    #6b7289
  );
  box-shadow:
    0 1px #ffffff26,
    0 -1px var(--edge),
    0 0 0 2px #03040a;
}
.screen::before {
  content: '';
  position: absolute;
  inset: 3px;
  border: 1px solid var(--rail);
  border-radius: 14px;
  box-shadow:
    inset 0 2px 6px #01091242,
    inset 0 0 0 1px var(--signal),
    inset 0 0 12px var(--glow);
  z-index: 7;
  pointer-events: none;
}
.lcd {
  --ring: var(--focus);
  --chamber:
    radial-gradient(
      ellipse 72% 74% at 0% 0%,
      var(--wash),
      color-mix(in srgb, var(--wash) 76%, transparent) 32%,
      color-mix(in srgb, var(--wash) 24%, transparent) 66%,
      transparent
    ),
    radial-gradient(
      ellipse 70% 82% at 100% 19%,
      var(--wash-secondary),
      color-mix(in srgb, var(--wash-secondary) 65%, transparent) 35%,
      color-mix(in srgb, var(--wash-secondary) 15%, transparent) 72%,
      transparent
    ),
    radial-gradient(
      ellipse 85% 65% at 36% 111%,
      color-mix(in srgb, var(--wash) 68%, transparent),
      transparent
    ),
    var(--deck);
  background: var(--chamber);
  height: 100%;
  min-width: 0;
  min-height: 0;
  border-radius: 13px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) transparent;
  overscroll-behavior: contain;
  container: lcd / size;
  --ring-offset: -4px;
}
.lcd.dex-scroll {
  overflow-anchor: none;
}
.display {
  --ring-offset: 2px;
  width: min(calc(100% - 2 * (var(--gutter) - var(--bezel))), 1536px);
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
  inset: auto 4px 4px;
  height: 18px;
  border-radius: 0 0 13px 13px;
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
  --ring: var(--contact);
  background: linear-gradient(#ffffff0f, transparent 45%, #0002), var(--rail);
  box-shadow:
    inset 0 1px #ffffff55,
    inset 0 -1px #0007;
}
.dock-content {
  display: grid;
  align-items: center;
  height: 100%;
  gap: 16px;
}
.status-short {
  display: none;
}
.dock-light {
  position: absolute;
  top: 0;
  left: 0;
  width: 47%;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--type-color), transparent);
  filter: drop-shadow(0 0 3px var(--type-color));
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
  width: min(100%, 100px);
  padding-inline-start: 4px;
  border-radius: var(--radius);
  white-space: nowrap;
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
  box-shadow:
    inset 0 2px 4px #0009,
    0 1px #ffffff45;
  background: var(--shell-deep);
  transition: transform 120ms var(--snap);
}
.socket::before {
  position: absolute;
  content: '';
  inset: 3px;
  border: 1px solid var(--rail-muted);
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
.socket svg,
.occupied img {
  transition: transform 120ms var(--snap);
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
  padding-inline: 0.75rem;
  border-radius: var(--radius);
  gap: 0.625rem;
  min-width: 0;
  height: 2.1rem;
  background: var(--shell-deep);
  box-shadow:
    inset 0 2px 4px #0006,
    0 1px #fff3;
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
  color: var(--signal);
  background: linear-gradient(#fff1, transparent), var(--ink-soft);
  box-shadow:
    var(--seam),
    0 2px 3px #0008;
}
.dice::after {
  top: auto;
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
.tools-grid .key:last-child:nth-child(odd) {
  grid-column: 1 / -1;
  flex-direction: row;
  min-height: var(--hit);
}
@media (hover: hover) and (pointer: fine) {
  .sensor:hover::before {
    opacity: 1;
  }
  .sensor:hover .optic i {
    transform: rotate(18deg);
  }
  .device-title a:hover {
    text-shadow: 0 0 10px #fffa;
  }
  .nav-slab:hover {
    background: var(--ink-soft);
  }
  .nav-slab.is-current:hover {
    background: #ffffff0d;
  }
  .nav-slab:hover svg,
  .socket:hover svg,
  .socket:hover img {
    color: var(--signal);
    transform: translateY(-1px);
  }
  .crown :is(.search-key, .icon-key):hover:not(:focus),
  .dock .dice:hover:not(:focus) {
    color: var(--signal);
    border-color: var(--signal);
    box-shadow:
      var(--seam),
      0 0 0 1px var(--signal),
      0 3px 10px var(--glow);
    transform: translateY(-1px);
  }
  .socket:hover:not(:focus),
  .party-label:hover:not(:focus),
  .status:hover:not(:focus) {
    color: var(--signal);
    background: var(--ink-soft);
    box-shadow:
      inset 0 0 0 1px var(--signal),
      0 0 10px var(--glow);
  }
}
.nav-slab:active {
  background: var(--shell-deep);
}
.crown :is(.search-key, .icon-key):active,
.dock .dice:active,
.socket:active {
  transform: scale(0.97);
  box-shadow:
    inset 0 2px 4px #0009,
    0 1px #fff4;
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .crown {
    grid-template-columns: 244px minmax(0, 1fr) 48px 48px;
  }
  .brand {
    gap: 1rem;
  }
  .brand-model {
    font-size: 1.375rem;
  }
  .device-title {
    margin-top: 2px;
  }
  .sensor {
    width: 52px;
    height: 52px;
  }
}
@media (max-width: 79.99rem) {
  .crown {
    grid-template-columns: 190px minmax(0, 1fr) 44px 44px;
    gap: 8px;
  }
  .brand {
    gap: 0.5rem;
  }
  .nav-slab {
    padding-inline: 0.5rem;
    gap: 0.375rem;
  }
}
@media (max-width: 69.99rem) {
  .crown {
    grid-template-columns: max-content minmax(0, 1fr) 44px 44px;
  }
  .nav-slab {
    flex: 1;
  }
  .nav-tools {
    display: flex;
  }
  .nav-types,
  .nav-moves,
  .nav-abilities,
  .nav-items,
  .nav-party {
    display: none;
  }
  .socket {
    width: 44px;
    height: 44px;
  }
}
@media (max-width: 52rem) {
  .brand {
    gap: 6px;
  }
  .brand-model {
    font-size: 1.125rem;
  }
  .nav-slab {
    gap: 4px;
    padding-inline: 0.25rem;
  }
}
@media (width > 48rem) and (height >= 31.25rem), (width > 62rem) {
  .shell {
    grid-template-columns: minmax(0, 1fr) 76px;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .lid {
    grid-column: 1 / -1;
  }
  .screen {
    margin-block-end: 9px;
    margin-inline-end: 8px;
  }
  .dock {
    display: block;
    height: auto;
    min-height: 0;
    margin: 0 8px 9px 0;
    border-radius: 16px;
    box-shadow:
      inset 0 2px 4px #000a,
      0 1px 1px #ffffff65,
      0 -1px 1px #1c0308;
    background: linear-gradient(90deg, #ffffff0a, transparent 70%, #0002), var(--rail);
  }
  .dock-content {
    width: auto;
    padding: 12px 6px;
    gap: 10px;
    grid-template-rows: auto minmax(60px, 1fr) auto auto;
    justify-items: center;
    align-items: stretch;
  }
  .dock-light {
    top: 12px;
    left: 0;
    height: 46%;
    width: 2px;
    background: linear-gradient(transparent, var(--type-color), transparent);
  }
  .dock-light.secondary {
    top: auto;
    bottom: 12px;
    left: 0;
  }
  .party,
  .sockets {
    flex-direction: column;
    gap: clamp(5px, 1.2dvh, 12px);
  }
  .party-label {
    justify-items: center;
    padding: 0;
    width: 52px;
  }
  .party-prefix {
    display: none;
  }
  .status {
    height: 52px;
    width: 100%;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    padding: 0;
  }
  .status-short {
    display: block;
    font: 500 0.6875rem/1 var(--digits);
  }
  .status-readout {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
  }
  .dice {
    height: 52px;
    width: 100%;
    border-radius: 12px;
    color: var(--on-key);
    background: linear-gradient(#fff2, transparent 50%, #0001), var(--key);
    box-shadow:
      inset 0 1px #fff8,
      inset 0 -3px #0004,
      0 3px 4px #0006;
  }
  .dice::after {
    right: calc(100% + 8px);
    bottom: 8px;
  }
}
@media (width > 48rem) and (height < 43rem) {
  .dock-content {
    padding-block: 4px;
    gap: 4px;
  }
  .socket {
    width: 44px;
    height: 44px;
  }
  .sockets,
  .party {
    gap: 3px;
  }
  .status,
  .dice {
    height: 44px;
  }
}
@media (width > 62rem) and (height < 36rem), (width > 48rem) and (31.25rem <= height < 36rem) {
  .dock {
    overflow-y: auto;
    scrollbar-width: thin;
  }
}
@media (max-width: 48rem) {
  .lid {
    clip-path: none;
  }
}
@media (max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem) {
  .shell {
    --bezel: 7px;
  }
  .screen {
    margin-bottom: 3px;
  }
  .lid::after,
  .app-nav,
  .sockets,
  .party-prefix,
  .search-key,
  .dice {
    display: none;
  }
  .crown {
    grid-template-columns: minmax(0, 1fr) 44px;
    padding-bottom: 3px;
  }
  .sensor {
    width: 44px;
    height: 44px;
  }
  .device-title a {
    height: 44px;
  }
  .optic {
    width: 40px;
    height: 40px;
  }
  .lights {
    padding-inline: 3px;
  }
  .dock-content {
    grid-template-columns: 90px minmax(0, 1fr) 72px;
    gap: 8px;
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
    background: var(--signal);
  }
  .status {
    grid-row: 1;
    grid-column: 2;
    gap: 6px;
    justify-content: center;
    font-size: 0.75rem;
    padding: 0 0.5rem;
  }
}
@media (max-width: 22rem) {
  .shell {
    --bezel: 6px;
  }
  .brand,
  .crown {
    gap: 4px;
  }
  .brand-model {
    font-size: 1rem;
  }
  .status {
    padding: 0 4px;
    gap: 4px;
  }
  .dock-content {
    grid-template-columns: 86px minmax(0, 1fr) 64px;
    gap: 4px;
  }
}
@media (max-height: 31.24rem) {
  .crown {
    padding-bottom: 3px;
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
    margin-top: 3px;
  }
}
@media (max-width: 62rem) and (max-height: 31.24rem) {
  .dock {
    display: block;
    position: absolute;
    top: calc(env(safe-area-inset-top) + 6px);
    right: calc(env(safe-area-inset-right) + var(--gutter) + var(--hit) + 8px);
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
@media (max-width: 35rem) and (max-height: 31.24rem) {
  .status {
    display: none;
  }
}
@media (max-width: 25rem) and (max-height: 31.24rem) {
  .dock-content :deep(.favorites) {
    display: none;
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .shell {
    --crown: 56px;
    --dock: 48px;
  }
}
</style>
