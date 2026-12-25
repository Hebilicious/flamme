<script setup vapor lang="ts">
defineProps<{ explore?: boolean }>();

const destinations = [
  {
    id: 'getting-started',
    title: 'Get started',
    body: 'Install Flamme, set up the Vite plugin and TypeScript content mappers, then run your first query.',
  },
  {
    id: 'proofs',
    title: 'Live proofs',
    body: 'Run every check in your browser against Flamme’s client and cache. Inspect the wire trace for each request.',
  },
  {
    id: 'client-benchmarks',
    title: 'Client benchmarks',
    body: 'Compare runtime speed, bundle size, SSR, and typecheck times across six stacks.',
  },
] as const;

const pillars = [
  {
    id: 'fragments',
    title: 'Colocated, masked fragments',
  },
  {
    id: 'routing',
    title: 'One request per route',
    body: 'Flamme composes layouts and pages into one query and fetches it before mount. No request waterfalls.',
  },
  {
    id: 'local-first',
    title: 'Normalized cache and offline queue',
    body: 'Optimistic writes update one shared cache. The queue survives reloads and replays writes in order when you reconnect.',
  },
  {
    id: 'types',
    title: 'Native Vue and TypeScript',
    body: 'TypeScript content mappers check GraphQL imports directly in Vue. No codegen watchers or generated barrels.',
  },
  {
    id: 'client-benchmarks',
    title: 'Rust compiler, zero browser parser',
    body: 'Rust compiles queries into flat selection trees ahead of time. Vue Vapor reacts to changes in the cache.',
  },
  {
    id: 'agents-and-ci',
    title: 'Built for CI and coding agents',
  },
] as const;
</script>

<template>
  <section
    class="value-grid"
    :class="{ explore }"
    :aria-label="explore ? 'Explore further' : 'Why Flamme'"
  >
    <a
      v-for="pillar in explore ? destinations : pillars"
      :key="pillar.id"
      :href="'/' + pillar.id"
      :class="pillar.id"
    >
      <svg class="arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="M2 14 14 2M3 2h11v11" />
      </svg>
      <div class="drawing" aria-hidden="true">
        <svg viewBox="0 0 240 144" fill="none" stroke="currentColor" stroke-linejoin="round">
          <g class="guides">
            <path d="M0 72h240M120 0v144" stroke-dasharray="1 4" />
            <path d="M13 72h8m-4-4v8m202-4h8m-4-4v8" />
          </g>
          <g v-if="pillar.id === 'getting-started'">
            <path class="guides" d="M17 32h206M17 112h206M40 14v116M151 14v116M190 14v116" />
            <rect class="metal plate" x="40" y="32" width="111" height="80" rx="8" />
            <path class="metal" d="M40 50h111M52 41h1m6 0h1m6 0h1" />
            <path class="lit" stroke-width="2.5" d="m59 68 12 11-12 11m20 0h17" />
            <path class="metal" d="M112 79h19l15-15h21" stroke-dasharray="2 4" />
            <path class="plate" d="m167 51 28 14v31l-28 14-28-14V65z" />
            <path class="glass" d="m139 65 28 14v31l-28-14z" />
            <path class="sun lit" d="m167 51 28 14-28 14-28-14z" />
            <path d="M167 20v22m-7-7 7 7 7-7m-18 22 28 14v10" />
          </g>
          <g v-else-if="pillar.id === 'proofs'">
            <g class="guides">
              <path d="M30 41h180M30 103h180M56 20v104M87 20v104M153 20v104M184 20v104" />
              <circle cx="120" cy="72" r="58" stroke-width="3" stroke-dasharray=".6 4" />
              <circle cx="120" cy="72" r="51" />
            </g>
            <path class="metal" d="M29 72h182M120 16v8m0 96v8" />
            <path d="M32 72h18l6-10 9 29 9-45 8 26h76l7-18 9 36 8-28 6 10h20" stroke-width="1.8" />
            <g class="plate">
              <circle cx="32" cy="72" r="4" />
              <circle cx="208" cy="72" r="4" />
              <circle cx="120" cy="72" r="33" />
            </g>
            <circle class="glass" cx="120" cy="72" r="26" />
            <path class="lit" d="m107 72 9 9 17-19" stroke-width="3" />
            <circle class="sun lit" cx="74" cy="46" r="3" />
            <circle class="sun lit" cx="174" cy="90" r="3" />
          </g>
          <g v-else-if="explore">
            <path class="guides" d="M23 100h194M23 36h194M56 18v104m128-104v104" />
            <path class="metal plate" d="M56 100a64 64 0 1 1 128 0h-14a50 50 0 0 0-100 0z" />
            <path
              class="metal"
              d="M63 100a57 57 0 0 1 114 0"
              stroke-width="7"
              stroke-linecap="butt"
              stroke-dasharray="1.2 4.77"
            />
            <path d="M56 100a64 64 0 0 1 109-45" stroke-width="2.5" />
            <path class="glass" d="M79 100a41 41 0 0 1 70-29l-29 29z" />
            <path class="lit sun" d="m116 96 45-39-37 47z" />
            <circle class="plate" cx="120" cy="100" r="10" />
            <circle class="sun lit" cx="120" cy="100" r="4" />
            <path class="metal" d="M40 100h8m144 0h8M120 20v8M64 44l5 5m102 0 5-5" />
            <text x="56" y="118">0</text>
            <text x="184" y="118">ms</text>
          </g>
          <g v-else-if="pillar.id === 'fragments'">
            <g class="guides">
              <circle cx="120" cy="72" r="68" stroke-dasharray=".6 3.85" stroke-width="3" />
              <circle cx="120" cy="72" r="61" />
              <path d="M24 50h192M24 94h192M81 10v124m78-124v124M31 24l178 96M31 120l178-96" />
            </g>
            <g class="metal">
              <path d="m120 55 60 30-60 30-60-30z" class="plate" />
              <path d="m60 85v7l60 30 60-30v-7m-60 30v7" />
              <path d="m120 40 60 30-60 30-60-30z" class="plate" />
              <path d="m60 70v6l60 30 60-30v-6m-60 30v6" />
            </g>
            <path d="m120 23 60 30-60 30-60-30z" class="glass" />
            <path d="m60 53v6l60 30 60-30v-6m-60 30v6" />
            <ellipse cx="120" cy="53" rx="35" ry="17.5" stroke-dasharray="2 2" />
            <g class="lit">
              <path d="m120 27 20 10v17l-20 10-20-10V37z" class="glass" />
              <path d="m100 37 20 10 20-10-20-10z" class="sun" />
              <path d="M120 47v17" />
            </g>
            <g class="metal">
              <path d="M67 42 47 32H16m156 60 21 11h31" />
              <circle cx="67" cy="42" r="2" />
              <circle cx="172" cy="92" r="2" />
            </g>
            <text x="16" y="27" text-anchor="start">.vue</text>
            <text x="224" y="115" text-anchor="end">.gql</text>
          </g>
          <g v-else-if="pillar.id === 'routing'">
            <path
              class="guides"
              d="M40 12v120M74 12v120M134 12v120M197 12v120M14 40h212M14 104h212"
            />
            <path class="metal" d="M39 40h43c24 0 22 32 46 32M39 104h43c24 0 22-32 46-32" />
            <path d="M39 72h160m-11-8 11 8-11 8" stroke-width="2" class="lit" />
            <g class="plate">
              <circle cx="39" cy="40" r="6" />
              <circle cx="39" cy="72" r="6" />
              <circle cx="39" cy="104" r="6" />
              <circle cx="134" cy="72" r="16" />
            </g>
            <path d="m134 64 8 8-8 8-8-8z" class="lit sun" />
            <path d="M207 50v44" stroke-width="2" />
          </g>
          <g v-else-if="pillar.id === 'local-first'">
            <circle
              class="guides"
              cx="120"
              cy="72"
              r="60"
              stroke-dasharray="1 4"
              stroke-width="3"
            />
            <path
              d="M72 63a49 49 0 0 1 92-13l-13-5m13 5 3-14M168 81a49 49 0 0 1-92 13l13 5m-13-5-3 14"
              stroke-width="2"
            />
            <g class="metal plate">
              <path d="M95 52v39a25 9 0 0 0 50 0V52" />
              <path d="M95 65a25 9 0 0 0 50 0M95 78a25 9 0 0 0 50 0" />
            </g>
            <ellipse cx="120" cy="52" rx="25" ry="9" class="lit glass" />
            <path class="metal" d="M29 72h59m64 0h59" stroke-dasharray="3 4" />
            <g class="lit sun">
              <circle cx="42" cy="72" r="3" />
              <circle cx="57" cy="72" r="3" />
              <circle cx="72" cy="72" r="3" />
              <circle cx="168" cy="72" r="3" />
            </g>
            <path d="m187 72 6 6 13-14" stroke-width="2" />
          </g>
          <g v-else-if="pillar.id === 'types'">
            <path class="guides" d="M17 39h206M17 105h206M58 16v112m124-112v112" />
            <path d="M58 46c48 0 76 52 124 52M58 98c48 0 76-52 124-52" class="metal" />
            <path d="M58 72h124" stroke-dasharray="3 3" />
            <rect x="30" y="44" width="56" height="56" rx="10" class="plate" />
            <path d="M40 57h10l8 14 8-14h10L58 89z" class="glass" />
            <rect x="154" y="44" width="56" height="56" rx="10" class="plate" />
            <text x="182" y="80" class="symbol">TS</text>
            <path d="m120 62 10 10-10 10-10-10z" class="lit sun" />
            <text x="120" y="121">native</text>
          </g>
          <g v-else-if="pillar.id === 'client-benchmarks'">
            <path d="M29 38h182M29 106h182M54 20v104M185 20v104" class="guides" />
            <path
              class="metal"
              d="M32 72h22V38h26M54 72h26M54 72v34h26M80 38l44 34-44 34m0-34h76"
            />
            <g class="plate">
              <circle cx="32" cy="72" r="6" />
              <circle v-for="y in [38, 72, 106]" :key="y" cx="80" :cy="y" r="5" />
            </g>
            <path d="m124 55 15 8v18l-15 8-15-8V63z" class="lit glass" />
            <path d="m120 66 7 6-7 6" stroke-width="2" />
            <g v-for="y in [44, 64, 84]" :key="y">
              <rect x="156" :y="y" width="54" height="15" rx="3" class="glass" />
              <path :d="'M162 ' + (y + 7.5) + 'h7m6 0h27'" stroke-width="2" />
            </g>
          </g>
          <g v-else>
            <path class="guides" d="M18 40h204M18 104h204M45 19v106M195 19v106" />
            <path class="metal" d="M51 30H35v26m0 32v26h16m138 0h16V88m0-32V30h-16" />
            <rect x="45" y="40" width="150" height="64" rx="8" class="plate" />
            <path d="M147 40v64" stroke-dasharray="3 4" />
            <text x="96" y="77" class="badge">FLM1075</text>
            <circle cx="171" cy="72" r="15" class="glass lit" />
            <path d="m164 72 5 5 9-11" stroke-width="2" />
            <path d="M77 53h39M77 91h39" class="metal" stroke-dasharray="1 3" />
          </g>
        </svg>
      </div>
      <div class="caption">
        <h3>{{ pillar.title }}</h3>
        <p v-if="pillar.id === 'fragments'">
          Declare fields in a <code>&lt;fragment lang="graphql"&gt;</code> block or a sibling
          <code>.gql</code> file. The parent passes a key without reading the fragment’s fields.
        </p>
        <p v-else-if="pillar.id === 'agents-and-ci'">
          <code>flamme check</code> returns deterministic diagnostics with stable FLM codes. Trace
          and govern schemas with <code>flamme explain</code>, <code>flamme refs</code>,
          <code>flamme usage</code>, <code>flamme impact</code>, and <code>flamme diff</code>.
        </p>
        <p v-else>{{ pillar.body }}</p>
      </div>
    </a>
  </section>
</template>

<style scoped>
.value-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: clamp(0.7rem, 1.1vw, 1rem);
  width: min(88%, 83rem);
  margin: 0 auto clamp(1.5rem, 3vw, 3rem);
}
a {
  grid-column: span 4;
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: clamp(1.25rem, 2vw, 2rem);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  text-decoration: none;
  background: linear-gradient(155deg, var(--bg-raised), var(--code-bg));
  transition: border-color 0.2s;
}
.arrow {
  width: 1rem;
  position: absolute;
  top: 1.25rem;
  right: 1.25rem;
  color: var(--metal);
  transition: transform 0.2s;
}
.drawing {
  display: grid;
  place-items: center;
  position: relative;
  width: 100%;
  height: clamp(7.5rem, 10vw, 9rem);
  margin-bottom: 1rem;
  color: var(--accent);
}
.drawing::before {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse closest-side, var(--wash), transparent),
    radial-gradient(var(--border) 0.7px, transparent 0.9px) center / 12px 12px;
  mask-image: radial-gradient(ellipse, var(--text-strong) 30%, transparent 73%);
}
.drawing svg {
  position: absolute;
  width: 100%;
  height: 100%;
  stroke-width: 1.3;
  stroke-linecap: round;
}
.guides {
  stroke: var(--border-strong);
  stroke-width: 0.75;
}
.metal {
  stroke: var(--metal);
}
.plate {
  fill: var(--bg-raised);
}
.glass {
  fill: var(--accent-soft);
}
.sun {
  fill: var(--accent-bright);
}
.lit {
  filter: drop-shadow(0 0 7px color-mix(in srgb, var(--accent-bright) 52%, transparent));
}
text {
  fill: var(--metal);
  stroke: none;
  font: 500 10px var(--mono);
}
.symbol,
.badge {
  font-size: 16px;
  fill: var(--text-strong);
}
.symbol {
  font: 800 21px var(--sans);
}
text:not([text-anchor]) {
  text-anchor: middle;
}
h3 {
  font-size: clamp(1.18rem, 1.55vw, 1.45rem);
  line-height: 1.22;
  letter-spacing: -0.035em;
  margin: 0 0 0.65rem;
  transition: color 0.2s;
}
p {
  margin: 0;
  color: var(--text-soft);
  font-size: clamp(0.9rem, 1.05vw, 1rem);
  line-height: 1.62;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}
code {
  background: none;
  padding: 0;
  border: none;
  color: var(--metal);
}
.fragments {
  grid-column: span 7;
  grid-row: span 2;
  justify-content: center;
  background: radial-gradient(ellipse at 50% 25%, var(--wash), transparent 75%), var(--plate);
  padding-inline: clamp(1.5rem, 3vw, 3rem);
}
.fragments h3 {
  font-size: clamp(1.8rem, 2.5vw, 2.4rem);
}
.fragments .drawing {
  height: clamp(13rem, 17vw, 16rem);
  flex-grow: 1;
}
.routing,
.local-first {
  grid-column: span 5;
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) 37%;
  gap: 0.6rem;
}
:is(.routing, .local-first) .drawing {
  grid-column: 2;
  grid-row: 1;
  margin: 0;
}
a:is(:hover, :focus-visible) {
  border-color: var(--metal);
}
a:is(:hover, :focus-visible) h3 {
  color: var(--accent);
}
@media (prefers-reduced-motion: no-preference) {
  a:is(:hover, :focus-visible) .arrow {
    transform: translate(2px, -2px);
  }
  .lit {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 0.3s ease-out;
  }
  a:is(:hover, :focus-visible) .lit {
    transform: scale(1.12);
  }
}
@media (max-width: 68rem) {
  .value-grid {
    width: 91%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .value-grid a {
    display: flex;
    grid-column: auto;
    grid-row: auto;
    padding: 1.35rem;
    justify-content: flex-start;
    gap: 1rem;
  }
  .value-grid .drawing {
    height: 7.75rem;
    margin: 0;
    flex-grow: 0;
  }
  .fragments h3 {
    font-size: 1.32rem;
  }
}
.value-grid.explore {
  width: 100%;
  margin: 0;
}
@media (min-width: 54rem) and (max-width: 68rem) {
  .value-grid.explore {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 54rem) {
  .value-grid.explore {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (min-width: 43rem) and (max-width: 54rem) {
  .explore a {
    display: grid;
    grid-template-columns: 34% minmax(0, 1fr);
    align-items: center;
    padding-right: 3.5rem;
  }
}
@media (max-width: 43rem) {
  .value-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .value-grid .fragments .drawing {
    height: 9.25rem;
  }
}
</style>
