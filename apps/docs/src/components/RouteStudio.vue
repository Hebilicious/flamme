<script setup vapor lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { useFlamme } from '@flamme-graphql/vue';
import { records } from '$flamme/routes';
import BespokeSelect, { type BespokeSelectOption } from './BespokeSelect.vue';

const latencyOptions: readonly BespokeSelectOption<number>[] = [
  { value: 120, label: 'Fast', meta: '120 ms' },
  { value: 420, label: '3G', meta: '420 ms' },
  { value: 850, label: 'Slow', meta: '850 ms' },
];

function setLatency(value: string | number): void {
  trip.value = Number(value);
  visit(current.value);
}

const loader = records.find((record) => record.name === '[slug]')?.loaders?.[0]?.load(useFlamme());
const operation = loader && 'artifact' in loader ? loader.artifact.name : '';
const pages = [
  {
    slug: 'getting-started',
    title: 'Getting started',
    heading: 'Install Flamme',
    text: 'Start with a Vue app and a GraphQL schema.',
  },
  {
    slug: 'proofs',
    title: 'Live proofs',
    heading: 'Run a check',
    text: 'Inspect a request and the data it returns.',
  },
  {
    slug: 'routing',
    title: 'Routing',
    heading: 'Load a page',
    text: 'Add a query beside your route component.',
  },
] as const;
const current = ref<(typeof pages)[number]>(pages[0]);
const cached = ref(new Set<string>([pages[0].slug]));
const warm = ref(false);
const step = ref(3);
const stages = ['Layout · Chrome', 'Page · DocPage', 'Article · LinkedFrom'];
const trip = ref(420);
const run = ref(0);
let timer: number | undefined;

function clearCache() {
  window.clearInterval(timer);
  cached.value.clear();
  warm.value = false;
  step.value = 3;
}
function visit(route: (typeof pages)[number]) {
  window.clearInterval(timer);
  run.value++;
  warm.value = cached.value.has(route.slug);
  current.value = route;
  step.value = 0;
  timer = window.setInterval(() => {
    step.value++;
    if (step.value === 1) cached.value.add(route.slug);
    if (step.value === 3) window.clearInterval(timer);
  }, trip.value);
}
onBeforeUnmount(() => window.clearInterval(timer));
</script>

<template>
  <div class="instrument studio">
    <div class="toolbar">
      <div class="paths" role="group" aria-label="Visit a route">
        <button
          v-for="route in pages"
          :key="route.slug"
          class="facet"
          type="button"
          :aria-pressed="current.slug === route.slug"
          @click="visit(route)"
        >
          /{{ route.slug }}
          <small :class="{ cached: cached.has(route.slug) }">{{
            cached.has(route.slug) ? 'Cached ✓' : 'Cold'
          }}</small>
        </button>
      </div>
      <BespokeSelect
        class="speed"
        :model-value="trip"
        :options="latencyOptions"
        label="Simulated network latency"
        @update:model-value="setLatency"
      />
      <button type="button" class="reset" :disabled="!cached.size" @click="clearCache">
        <svg
          viewBox="0 0 20 20"
          width="18"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M3 3v6h6M3 9a7 7 0 1 1 1 5" />
        </svg>
        Clear cache ({{ cached.size }})
      </button>
    </div>
    <div class="comparison">
      <div class="simulation">
        <div class="race" aria-live="polite">
          <div
            v-for="flamme in [false, true]"
            :key="String(flamme)"
            class="racer"
            :class="{ composed: flamme }"
          >
            <h3>{{ flamme ? 'Flamme route loader' : 'Fetch on mount' }}</h3>
            <div class="total">
              <b>{{ flamme ? (warm ? 0 : trip) : 3 * trip }} ms</b>
              <span>{{ flamme ? (warm ? '0 requests' : '1 request') : '3 requests' }}</span>
            </div>
            <div class="window">
              <div
                v-for="(part, i) in ['Layout', 'Page', 'Article']"
                :key="part"
                class="stage"
                :class="{
                  waiting: flamme ? !warm && !step : step <= i,
                  loading: flamme ? !warm && !step : step === i,
                }"
              >
                <div class="skeleton" aria-hidden="true"><i /><i v-if="i > 0" /></div>
                <div class="paint">
                  <template v-if="i === 0">
                    <img src="/mark.svg" width="25" height="25" alt="" /> Flamme <i /><i />
                  </template>
                  <template v-if="i === 1">
                    <span class="orbit" aria-hidden="true">
                      <svg viewBox="0 0 136 86" fill="none" stroke="currentColor">
                        <circle cx="77" cy="43" r="30" stroke-dasharray="1 4" />
                        <circle cx="77" cy="43" r="36" opacity=".45" />
                        <circle cx="77" cy="43" r="48" opacity=".35" />
                        <g transform="translate(77 43) rotate(-27)">
                          <path d="M-58 0 A58 12 0 0 0 58 0" stroke-width="1.7" />
                          <path
                            d="M-58 0 A58 12 0 0 1 -19 -11 M19 -11 A58 12 0 0 1 58 0"
                            opacity=".7"
                          />
                          <circle cx="42" cy="8" r="2.5" fill="currentColor" />
                        </g>
                        <path d="M38 9v12m-6-6h12m48 52v10m-5-5h10" />
                      </svg>
                    </span>
                    {{ current.title }}
                  </template>
                  <template v-if="i === 2"
                    ><b>{{ current.heading }}</b>
                    <p>{{ current.text }}</p></template
                  >
                </div>
                <span class="step">{{ part }}</span>
              </div>
            </div>
            <div class="result" v-if="flamme">
              <span v-if="warm">✓ Cache hit · instant paint</span>
              <span v-else>{{ step ? '✓ One pre-mount request' : 'Loading route…' }}</span>
            </div>
            <div v-else class="result">
              <template v-for="(stage, i) in ['Layout', 'Page', 'Article']" :key="stage">
                <span v-if="i" aria-hidden="true">→</span>
                <span :class="{ done: step > i, active: step === i }">{{ stage }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>
      <section class="waterfall" :style="{ '--trip': trip + 'ms' }" aria-label="Network waterfall">
        <div class="wire-title">
          <svg
            viewBox="0 0 22 20"
            width="21"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d="M1 3h7m0 6h7m0 6h6M1 17h7" />
          </svg>
          Network waterfall <small>Simulated</small>
        </div>
        <div class="timeline">
          <div class="ticks">
            <span v-for="n in [0, 1, 2, 3]" :key="n">{{ n * trip }} ms</span>
          </div>
          <div class="plot" :key="run">
            <div class="track-title"><b>Fetch on mount</b><strong>{{ 3 * trip }} ms</strong></div>
            <div
              v-for="(stage, i) in stages"
              :key="stage"
              class="lane"
              :class="{ waiting: step < i }"
            >
              <span>{{ i + 1 }}. {{ stage }}</span>
              <div class="track" :style="{ '--offset': i }">
                <i v-if="step >= i" :class="{ filling: step === i }" />
              </div>
            </div>
            <div class="track-title composed">
              <b>Flamme route loader</b><strong>{{ warm ? 0 : trip }} ms</strong>
            </div>
            <div class="lane composed">
              <span>{{ operation }}</span>
              <div v-if="warm" class="hit" role="status">✓ 0 ms · Served from cache</div>
              <div v-else class="track"><i :class="{ filling: step === 0 }" /></div>
            </div>
          </div>
        </div>
      </section>
    </div>
    <p class="hint" role="status">
      <b>{{ cached.size ? cached.size + ' of 3 routes cached.' : 'Cache cleared.' }}</b>
      {{
        cached.size
          ? 'Choose a cached route for an instant load.'
          : 'Select any route to compare cold loads.'
      }}
    </p>
  </div>
</template>

<style scoped>
.toolbar,
.paths,
.toolbar button,
.wire-title,
.total,
.result,
.track-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.7rem;
}
.toolbar {
  margin-bottom: 1.3rem;
}
.paths {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 11px;
  gap: 0.25rem;
  padding: 0.3rem;
}
button {
  padding: 0.62rem 0.85rem;
  color: var(--text-soft);
  font: 700 0.86rem/1.5 var(--sans);
  border-radius: 8px;
  background: var(--glass);
  box-shadow: var(--glint);
  border: 1px solid var(--border-strong);
}
.speed {
  margin-left: auto;
}
.paths button {
  border: none;
  background: transparent;
  font: 0.86rem var(--mono);
}
.paths small {
  width: 4.5rem;
  font: 750 0.7rem/1.45 var(--sans);
  color: var(--text-faint);
  padding: 0.2rem 0.38rem;
  border-radius: 6px;
  background: var(--bg-sunken);
}
.paths .cached,
.composed .result {
  color: var(--accent);
}
.paths .cached {
  background: color-mix(in srgb, var(--accent) 11%, transparent);
}
.paths .facet[aria-pressed='true'] {
  background:
    var(--prism) bottom / 100% 2px no-repeat,
    var(--lit);
  color: var(--text-strong);
}
.reset {
  color: var(--accent);
  background: var(--lit);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.reset:disabled {
  cursor: default;
  opacity: 0.55;
}
.reset:enabled:hover {
  border-color: var(--accent);
}
.comparison {
  display: grid;
  grid-template-columns: minmax(0, 1.58fr) minmax(0, 1fr);
  gap: 1.1rem;
}
.simulation {
  min-width: 0;
}
.race {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}
.racer,
.waterfall {
  --ink: var(--sky);
  border: 1px solid var(--border);
  background: var(--glass);
  border-radius: 12px;
  box-shadow: var(--glint);
  min-width: 0;
  padding: 1.3rem;
}
.racer {
  border: 1px solid transparent;
  background:
    radial-gradient(
      ellipse at 10% 0,
      color-mix(in srgb, var(--ink) 9%, transparent),
      transparent 52%
    ),
    linear-gradient(145deg, var(--bg-raised), var(--code-bg)) padding-box,
    var(--edge) border-box;
}
.composed {
  --ink: var(--accent);
}
.racer.composed {
  box-shadow:
    var(--glint),
    0 0 24px #ff942817;
}
h3 {
  font-size: 1.05rem;
  margin: 0;
  line-height: 1.3;
}
.total {
  margin: 0.5rem 0 1.05rem;
  color: var(--text-soft);
  font-size: 0.85rem;
}
.total b {
  font-size: clamp(1.45rem, 2.2vw, 2.1rem);
  line-height: 1.3;
  color: var(--ink);
  letter-spacing: -0.04em;
}
.window {
  background: var(--bg-raised);
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
}
.stage {
  position: relative;
  height: 3rem;
}
.stage:nth-child(2) {
  height: 5rem;
}
.stage:last-child {
  height: 6.5rem;
}
.paint,
.skeleton {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0 1rem;
}
.paint {
  animation: paint 0.25s ease-out both;
  font-weight: 750;
  font-size: 0.85rem;
}
@keyframes paint {
  from {
    transform: translateY(3px);
    opacity: 0;
  }
}
.waiting .paint,
.stage:not(.waiting) .skeleton {
  display: none;
}
.skeleton {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  border-bottom: 1px solid var(--border);
}
.skeleton i,
.paint i {
  width: 48%;
  height: 0.6rem;
  border-radius: 10rem;
  background: var(--border);
}
.skeleton i + i {
  width: 72%;
}
.loading .skeleton i {
  background: linear-gradient(100deg, var(--border), var(--ink), var(--border)) 0 0 / 220% 100%;
  animation: load 0.7s linear infinite;
}
@keyframes load {
  to {
    background-position: -220% 0;
  }
}
.paint i {
  width: 1.5rem;
  height: 0.26rem;
}
.paint i:first-of-type {
  margin-left: 0.4rem;
}
.step {
  position: absolute;
  top: 0.85rem;
  right: 0.72rem;
  font: 0.66rem/1.5 var(--mono);
  color: var(--text-faint);
}
.stage:nth-child(2) .paint {
  background:
    radial-gradient(ellipse at 90% 130%, #9359f34f, transparent 52%),
    linear-gradient(112deg, #171412, #181423 55%, #10202a);
  color: #fff5e3;
  font-size: 1.05rem;
  letter-spacing: -0.025em;
  overflow: hidden;
}
.composed .stage:nth-child(2) .paint {
  background:
    radial-gradient(ellipse at 90% 130%, #ff740534, transparent 56%),
    linear-gradient(112deg, #171110, #231415 67%, #321905);
}
.orbit {
  position: absolute;
  right: 0;
  height: 100%;
  aspect-ratio: 136/86;
  color: #afeaff;
  background: radial-gradient(
    circle at 56.62% 50%,
    #11101b 11%,
    #372341 13%,
    #a275ff 13.8%,
    #adf7ff 14.7%,
    #68cfff57 16%,
    transparent 31%
  );
}
.composed .orbit {
  color: #ffe6ad;
  background: radial-gradient(
    circle at 56.62% 50%,
    #ffffea 3%,
    #fff5c2 6%,
    #ffb11f 10%,
    #f65b0a 13%,
    #ffe586 14%,
    #ff860a70 18%,
    #ff720020 28%,
    transparent 43%
  );
}
.orbit svg {
  width: 100%;
  filter: drop-shadow(0 0 3px currentColor);
}
.stage:nth-child(2) .step {
  top: auto;
  bottom: 0.4rem;
  right: auto;
  left: 1rem;
  color: #efdec2;
}
.stage:last-child .paint {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 0.3rem;
}
.paint p {
  margin: 0;
  color: var(--text-soft);
  font-size: 0.8rem;
  line-height: 1.45;
  font-weight: 500;
}
.result {
  height: 2.7em;
  text-align: center;
  margin-top: 1.05rem;
  justify-content: center;
  font-weight: 700;
  font-size: 0.82rem;
  line-height: 1.35;
  gap: 0.5rem;
  color: var(--text-faint);
}
.done {
  color: var(--sky);
}
.active {
  color: var(--text-strong);
}
.hint {
  color: var(--text-soft);
  font-size: 0.88rem;
  margin: 1.1rem 0 0;
  min-height: 1.7em;
}
.hint b {
  color: var(--text-strong);
}
.waterfall {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 1.1rem;
  overflow: hidden;
  background: var(--glass);
}
.wire-title {
  font-weight: 750;
  color: var(--text-strong);
  justify-content: start;
  line-height: 1.4;
}
.wire-title svg {
  color: var(--accent);
}
.wire-title small {
  margin-left: auto;
  font: 0.73rem var(--mono);
  color: var(--text-faint);
}
.timeline {
  display: grid;
  grid-template-rows: 1.5rem minmax(0, 1fr);
}
.ticks {
  display: grid;
  grid-template-columns: 1fr 2fr 2fr 1fr;
  white-space: nowrap;
  font: 0.72rem var(--mono);
  color: var(--text-faint);
  text-align: center;
}
.ticks span:first-child {
  text-align: left;
}
.ticks span:last-child {
  text-align: right;
}
.plot {
  display: grid;
  grid-template-rows: 0.85fr repeat(3, 1fr) 1fr 1fr;
  background: repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px calc(100% / 3));
  box-shadow: inset -1px 0 var(--border);
  border-top: 1px solid var(--border);
}
.track-title {
  font-size: 0.86rem;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--ink) 10%, transparent), transparent),
    var(--code-bg);
  border-block: 1px solid var(--border);
  padding-inline: 0.55rem;
}
.track-title strong {
  font: 700 0.8rem var(--mono);
  color: var(--ink);
}
.lane {
  display: grid;
  align-content: center;
  gap: 0.4rem;
}
.lane span {
  font: 0.76rem/1.4 var(--mono);
  color: var(--text-soft);
  padding-left: 0.55rem;
}
.lane.waiting {
  opacity: 0.5;
}
.track {
  height: 0.7rem;
  width: calc(100% / 3);
  margin-left: calc(var(--offset, 0) * 100% / 3);
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  border-radius: 3px;
}
.track i {
  display: block;
  height: 100%;
  background: linear-gradient(110deg, #7557b9, #ac96ff 32%, #6dd9f6 70%, #dfffff);
  border-radius: inherit;
  box-shadow:
    inset 0 1px #fffa,
    inset 0 -2px #39245640,
    0 0 12px color-mix(in srgb, var(--ink) 32%, transparent);
  transform-origin: left;
}
.composed .track i {
  background: var(--fire);
  box-shadow:
    inset 0 1px #fff9,
    inset 0 -2px #a03f0857,
    0 0 14px #ff8e205e;
}
.filling {
  animation: fill var(--trip) linear both;
}
@keyframes fill {
  from {
    transform: scaleX(0);
  }
}
.hit {
  font: 750 0.8rem/0.7rem var(--sans);
  color: var(--accent);
  padding-left: 0.55rem;
  animation: flash 0.55s ease-out;
}
@keyframes flash {
  from {
    text-shadow: 0 0 14px var(--accent);
  }
}
@media (max-width: 78rem) {
  .comparison,
  .race {
    gap: 0.8rem;
  }
  .racer,
  .waterfall {
    padding: 1rem;
  }
  .paths button {
    font-size: 0.78rem;
    gap: 0.4rem;
    padding: 0.55rem;
  }
  .paint i {
    display: none;
  }
  .step {
    font-size: 0.6rem;
  }
}
@media (max-width: 69rem) {
  .comparison {
    grid-template-columns: minmax(0, 1fr);
  }
  .waterfall {
    height: 25rem;
  }
  .toolbar {
    flex-wrap: wrap;
    margin-bottom: 1rem;
  }
  .paths {
    width: 100%;
  }
  .paths button {
    flex: 1 0 auto;
    justify-content: center;
  }
  .speed {
    margin-left: 0;
  }
}
@media (max-width: 42rem) {
  .ticks {
    font-size: 0.655rem;
  }
  .reset {
    font-size: 0.77rem;
    padding: 0.55rem 0.65rem;
  }
  .reset {
    gap: 0.4rem;
  }
  .hint {
    font-size: 0.8rem;
    min-height: 3.4em;
  }
  .paths button {
    flex-direction: column;
    font-size: 0.73rem;
    padding: 0.5rem 0.18rem;
    gap: 0.4rem;
  }
  .racer {
    padding: 0.72rem 0.55rem;
  }
  .race {
    gap: 0.4rem;
  }
  .total {
    flex-direction: column;
    gap: 0.12rem;
    align-items: flex-start;
    margin-bottom: 0.65rem;
    font-size: 0.75rem;
  }
  h3 {
    height: 2.6em;
    font-size: 0.88rem;
  }
  .paint,
  .skeleton {
    padding: 0 0.48rem;
    font-size: 0.72rem;
    gap: 0.28rem;
  }
  .stage:nth-child(2) .paint {
    font-size: 0.85rem;
    align-items: end;
    padding-bottom: 0.35rem;
  }
  .orbit {
    right: 0.2rem;
    top: 0;
    height: 66%;
  }
  .stage:last-child {
    height: 8.25rem;
  }
  .step {
    display: none;
  }
  .paint p {
    font-size: 0.72rem;
  }
  .result {
    height: 3rem;
    font-size: 0.72rem;
    margin: 0.5rem 0 0;
    flex-wrap: wrap;
    gap: 0.1rem 0.15rem;
    text-align: center;
    align-content: center;
  }
}
@media (max-width: 24rem) {
  .paths button {
    font-size: 0.65rem;
  }
  .studio {
    padding: 0.6rem;
  }
  .wire-title small,
  .reset svg {
    display: none;
  }
  .paths small {
    font-size: 0.64rem;
    width: 3.8rem;
    padding-inline: 0.1rem;
  }
  .reset,
  select {
    font-size: 0.7rem;
    padding-inline: 0.5rem;
  }
  .hint {
    min-height: 3.4em;
  }
}
</style>
