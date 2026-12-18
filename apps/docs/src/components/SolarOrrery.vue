<script setup lang="ts">
import { computed, ref } from 'vue';
import PrismConsole from './PrismConsole.vue';

const layers = [
  {
    number: 'I',
    title: 'Colocated GraphQL',
    body: 'Declare each selection beside the page or component that reads it. A parent includes a child’s fragment by spreading its name.',
    input: 'Vue SFC · .gql · .ts',
    output: 'Operations and fragments',
    guide: '/concepts',
  },
  {
    number: 'II',
    title: 'Rust N-API Compiler',
    body: 'The compiler checks documents against the schema. It emits a selection tree, operation text and types before the app runs.',
    input: 'Schema + documents',
    output: 'Typed artifacts',
    guide: '/architecture',
  },
  {
    number: 'III',
    title: 'Composed Route Loaders',
    body: 'The router matches a URL and maps its segments to typed variables. The deepest matched record runs the combined layout and page query.',
    input: 'Route + parameters',
    output: 'One composed request',
    guide: '/routing',
  },
  {
    number: 'IV',
    title: 'Durable Local-First Cache',
    body: 'Components subscribe to normalized records. With local storage enabled, a warm load restores the snapshot and reconnecting replays queued writes.',
    input: 'Records + pending writes',
    output: 'Reactive reads',
    guide: '/local-first',
  },
] as const;
const selected = ref<number>(1);
const layer = computed(() => layers[selected.value] ?? layers[1]);
</script>

<template>
  <div class="assembly">
    <div class="orrery">
      <svg viewBox="0 0 580 510" fill="none" role="group" aria-label="Inspect architecture layers">
        <defs>
          <linearGradient id="alloy-rim">
            <stop stop-color="#6f4826" />
            <stop offset=".04" stop-color="#ffdf9c" />
            <stop offset=".14" stop-color="#7b4420" />
            <stop offset=".29" stop-color="#dbad74" />
            <stop offset=".41" stop-color="#73411b" />
            <stop offset=".6" stop-color="#ffbd67" />
            <stop offset=".7" stop-color="#fffada" />
            <stop offset=".79" stop-color="#8d5e2d" />
            <stop offset=".9" stop-color="#d49a54" />
            <stop offset="1" stop-color="#452410" />
          </linearGradient>
          <linearGradient id="prism-ring" x2=".84" y2=".72">
            <stop stop-color="#ffb300" />
            <stop offset=".28" stop-color="#fffbe6" />
            <stop offset=".45" stop-color="#a78bfa" />
            <stop offset=".6" stop-color="#67e8f9" />
            <stop offset=".66" stop-color="#fffbe6" />
            <stop offset="1" stop-color="#ea580c" />
          </linearGradient>
          <linearGradient id="column">
            <stop stop-color="#ff7600" stop-opacity="0" />
            <stop offset=".47" stop-color="#ff8e00" stop-opacity=".28" />
            <stop offset=".5" stop-color="#fffce0" />
            <stop offset=".53" stop-color="#ff8e00" stop-opacity=".28" />
            <stop offset="1" stop-color="#ff7600" stop-opacity="0" />
          </linearGradient>
          <radialGradient id="well">
            <stop stop-color="#fffde0" />
            <stop offset=".09" stop-color="#ffb300" />
            <stop offset=".36" stop-color="#ff8900" stop-opacity=".37" />
            <stop offset=".72" stop-color="#f85700" stop-opacity=".03" />
            <stop offset="1" stop-color="#ffb300" stop-opacity=".18" />
          </radialGradient>
          <radialGradient id="star">
            <stop stop-color="white" />
            <stop offset=".18" stop-color="#fff5ae" />
            <stop offset=".55" stop-color="#ffac00" />
            <stop offset=".9" stop-color="#ee5002" />
            <stop offset="1" stop-color="#fff9b1" />
          </radialGradient>
        </defs>
        <g stroke="var(--metal)" opacity=".52">
          <path
            d="M18 20v470M10 20h16M10 490h16M244 8v494M125 66v381m238-381v381"
            stroke-dasharray="7 4 1 4"
          />
          <path v-for="i in 47" :key="i" :d="`M18 ${i * 10 + 10}h${i % 5 === 0 ? 12 : 5}`" />
          <circle cx="244" cy="255" r="208" stroke-dasharray="1 8" />
          <path d="M32 255H465M244 10v490" stroke-dasharray="1 5" />
        </g>
        <path d="M208 13h72v484h-72z" fill="url(#column)" />
        <g
          v-for="(item, i) in layers"
          :key="item.number"
          class="layer"
          :style="{ '--lift': (1.5 - i) * 92 + 'px' }"
        >
          <g
            class="disc"
            role="button"
            tabindex="0"
            :aria-pressed="selected === i"
            :aria-label="item.title"
            :transform="`translate(244 ${73 + i * 119})`"
            @click="selected = i"
            @keydown.enter="selected = i"
            @keydown.space.prevent="selected = i"
          >
            <rect x="-207" y="-55" width="517" height="111" fill="transparent" />
            <g :transform="`scale(${[0.82, 1, 0.91, 1.08][i]})`">
              <ellipse rx="176" ry="50" stroke="var(--metal)" stroke-dasharray="3 4" opacity=".5" />
              <path
                d="M-159 0a159 42 0 0 0 318 0v12a159 42 0 0 1-318 0z"
                fill="url(#alloy-rim)"
                stroke="#8f5d31"
              />
              <ellipse
                rx="158"
                ry="42"
                fill="var(--bg-raised)"
                stroke="url(#alloy-rim)"
                stroke-width="3"
              />
              <ellipse rx="152" ry="39" fill="url(#well)" stroke="var(--metal)" />
              <g transform="scale(1 .26)">
                <g class="dial">
                  <circle
                    r="143"
                    stroke="url(#alloy-rim)"
                    stroke-width="12"
                    stroke-dasharray="2 6.02"
                  />
                  <circle
                    r="128"
                    stroke="var(--metal)"
                    stroke-width="2"
                    stroke-dasharray="85 15.53"
                  />
                  <circle
                    r="100"
                    stroke="url(#prism-ring)"
                    stroke-width="6"
                    stroke-dasharray="76 28.72"
                  />
                  <path
                    v-for="n in 12"
                    :key="n"
                    d="M0 -136v20m-6 -6 6 6 6-6"
                    :transform="`rotate(${n * 30})`"
                    stroke="var(--metal)"
                    stroke-width="2"
                  />
                </g>
              </g>
              <ellipse
                v-for="r in [48, 65, 81]"
                :key="r"
                :rx="r"
                :ry="r * 0.28"
                stroke="url(#alloy-rim)"
                stroke-width="1.5"
              />
              <path
                d="M-154 7Q-146 52 0 52T154 7"
                stroke="url(#prism-ring)"
                stroke-width="2"
                class="band"
              />
              <path
                d="M-158 6a158 42 0 0 0 316 0"
                stroke="#fff1c9"
                stroke-width="1"
                stroke-dasharray="28 7 3 6"
              />
              <g class="node">
                <circle cy="-10" r="19" fill="url(#star)" />
                <ellipse
                  cy="-10"
                  rx="34"
                  ry="8"
                  transform="rotate(-22 0 -10)"
                  stroke="url(#prism-ring)"
                  stroke-width="1.8"
                />
                <path d="M-89-10l87-2 2-36 2 36 87 2-87 2-2 31-2-31z" fill="#fffbe6" />
              </g>
            </g>
            <path d="M130 0h52l32-23h87" stroke="currentColor" />
            <circle cx="130" r="3" fill="currentColor" />
            <text
              x="241"
              y="-32"
              font-size="17"
              letter-spacing="3"
              fill="currentColor"
              font-family="var(--mono)"
            >
              {{ item.number }}
            </text>
          </g>
        </g>
      </svg>
    </div>
    <div class="inspector">
      <div class="selectors" role="group" aria-label="Select a layer">
        <button
          v-for="(item, i) in layers"
          :key="item.number"
          type="button"
          :aria-pressed="i === selected"
          :aria-label="item.title"
          @click="selected = i"
        >
          {{ item.number }}
        </button>
      </div>
      <PrismConsole v-slot="{ renderer }">
        <section class="sheet" aria-live="polite">
          <p class="eyebrow">Layer {{ layer.number }} &nbsp; / &nbsp; Specification</p>
          <h3>{{ layer.title }}</h3>
          <p class="description">{{ layer.body }}</p>
          <dl>
            <div>
              <dt>Input</dt>
              <dd>{{ layer.input }}</dd>
            </div>
            <div>
              <dt>Output</dt>
              <dd>{{ layer.output }}</dd>
            </div>
            <div class="display">
              <dt>Display</dt>
              <dd>
                <svg width="54" height="15" viewBox="0 0 54 15" aria-hidden="true">
                  <path
                    d="M0 8h12l4-4 4 8 4-11 4 13 4-8 4 2h18"
                    fill="none"
                    stroke="currentColor"
                  /></svg
                >{{ renderer }}
              </dd>
            </div>
          </dl>
        </section>
      </PrismConsole>
      <a :href="layer.guide">Read the guide &nbsp; ↗</a>
    </div>
  </div>
</template>

<style scoped>
.assembly {
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  gap: 5%;
  align-items: center;
}
.orrery {
  background:
    radial-gradient(ellipse closest-side at 43% 50%, var(--wash), transparent),
    radial-gradient(var(--border) 0.6px, transparent 0.9px) center / 16px 16px;
}
.orrery svg {
  display: block;
  width: 100%;
  overflow: visible;
}
.display dd {
  display: flex;
  gap: 0.65rem;
  color: var(--accent);
  align-items: center;
}

.disc {
  cursor: pointer;
  color: var(--metal);
}
.disc[aria-pressed='true'],
.disc:hover {
  color: var(--accent-bright);
}
.disc[aria-pressed='true'] .node,
.disc:hover .node {
  filter: drop-shadow(0 0 10px #ff9100);
}
.disc[aria-pressed='false']:not(:hover) .node {
  opacity: 0.42;
  transform: scale(0.54);
}
.disc[aria-pressed='true'] .band,
.disc:hover .band {
  stroke-width: 4;
  filter: drop-shadow(0 0 4px #ffac23);
}
.node {
  transition:
    transform 0.4s,
    opacity 0.4s;
}
.dial {
  animation: spin linear 45s infinite;
}
.layer:nth-child(odd) .dial {
  animation-direction: reverse;
}
.band {
  stroke-dasharray: 58 145;
  animation: sweep 6s linear infinite;
}
@keyframes sweep {
  to {
    stroke-dashoffset: -406;
  }
}
@supports (animation-timeline: view()) {
  .layer {
    animation: unfold linear both;
    animation-timeline: view();
    animation-range: entry 0% entry 85%;
  }
  @keyframes unfold {
    from {
      transform: translateY(var(--lift));
      opacity: 0.25;
    }
  }
}
.inspector {
  min-width: 0;
}
.selectors {
  display: flex;
  gap: 0.7rem;
  margin-bottom: 1.25rem;
}
button {
  width: 3.4rem;
  height: 2.6rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-raised);
  font: 0.9rem var(--mono);
  color: var(--text-soft);
}
button[aria-pressed='true'],
button:hover {
  border-color: var(--accent-bright);
  background: var(--accent-soft);
  color: var(--accent);
  box-shadow: 0 0 20px var(--wash);
}
.sheet {
  padding: clamp(1.25rem, 3vw, 2.6rem);
  background:
    radial-gradient(ellipse 70% 100% at 100% 0%, var(--wash), transparent), var(--bg-raised);
}
h3 {
  font-size: clamp(1.55rem, 2.35vw, 2.6rem);
  line-height: 1.16;
  margin: 1rem 0;
  letter-spacing: -0.046em;
}
.description {
  color: var(--text-soft);
  margin: 0;
  min-height: 5.1em;
}
dl {
  margin: 1rem 0 0;
}
dl div {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  border-top: 1px solid var(--border);
  padding: 0.9rem 0;
  font: 0.83rem/1.4 var(--mono);
}
dt {
  color: var(--metal);
}
dd {
  margin: 0;
  text-align: right;
}
.inspector a {
  display: inline-block;
  margin-top: 1.2rem;
  font-weight: 700;
  font-size: 0.93rem;
  text-decoration: none;
}
@media (max-width: 54rem) {
  .assembly {
    grid-template-columns: 1fr;
    gap: 2rem;
  }
  .orrery {
    max-width: 34rem;
    width: 100%;
    margin: auto;
  }
  .selectors {
    justify-content: center;
  }
  .description {
    min-height: 0;
  }
}
</style>
