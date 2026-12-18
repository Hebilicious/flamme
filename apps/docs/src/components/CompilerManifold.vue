<script setup lang="ts">
import { computed, ref } from 'vue';

const inputs = [
  {
    name: '+page.gql',
    output: 0,
    source: `query DocPage($slug: String!) {
  page(slug: $slug) {
    slug
    title
    group
    ...ArticleBody
  }
}`,
  },
  {
    name: 'Component.vue',
    output: 2,
    source: `fragment ProofCard on Proof {
  id
  claim
  check
  expected
}`,
  },
  {
    name: 'flamme.config.ts',
    output: 3,
    source: `types: {
  Site: { keys: ['name'] },
  DocPage: { keys: ['slug'] },
  Heading: { keys: ['id'] },
  Proof: { keys: ['id'] },
},`,
  },
  {
    name: 'Local Mutation',
    output: 4,
    source: `mutation RecordProofWrite(
  $id: String!, $note: String!
) {
  recordProofWrite(
    id: $id, note: $note
  ) {
    id note at
  }
}`,
  },
] as const;
const outputs = [
  {
    name: 'Typed Artifacts',
    input: 0,
    lines: [1, 3, 4, 5],
    preview: 'DocPage$input · DocPage$result',
    path: '/types',
    icon: 'M5 2h10l5 5v15H5z M14 2v6h6M8 12h9m-9 4h6',
  },
  {
    name: 'Composed Route Loaders',
    input: 0,
    lines: [1, 2, 6],
    preview: 'Chrome + DocPage → one request',
    path: '/routing',
    icon: 'M3 5h4q5 0 5 7t5 7h4M3 19h4q5 0 5-7t5-7h4M18 2l3 3-3 3',
  },
  {
    name: 'Fragment Masking',
    input: 1,
    lines: [1, 3, 4, 5],
    preview: 'ProofCard$key → useFragment',
    path: '/fragments',
    icon: 'M12 2 3 7v10l9 5 9-5V7z M12 2v20M3 7l9 5 9-5',
  },
  {
    name: 'Normalized Cache',
    input: 2,
    lines: [3],
    preview: 'DocPage:getting-started',
    path: '/cache',
    icon: 'M3 6c0-5 18-5 18 0s-18 5-18 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  },
  {
    name: 'Offline Write Queue',
    input: 3,
    lines: [4, 5, 7],
    preview: 'Queue offline → replay on reconnect',
    path: '/local-first',
    icon: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
  },
] as const;
const selected = ref<number>(0);
const preview = ref<number>();
const active = computed(() => outputs[preview.value ?? selected.value] ?? outputs[0]);
const file = computed(() => inputs[active.value.input]);
const highlights = computed<readonly number[]>(() => active.value.lines);

function select(index: number) {
  selected.value = index;
  preview.value = undefined;
}
function mobileConduit(index: number) {
  const x = 9 + index * 4;
  return `M175 28 C80 28 ${x} 36 ${x} 96 V${120 + index * 38} q0 10 10 10 H35`;
}
function conduit(index: number) {
  return `M190 220 C294 220 262 ${44 + index * 88} 400 ${44 + index * 88}`;
}
</script>

<template>
  <div class="studio">
    <div class="inputs" role="group" aria-label="Source excerpt">
      <button
        v-for="input in inputs"
        :key="input.name"
        type="button"
        :aria-pressed="file === input"
        @click="select(input.output)"
      >
        {{ input.name }}
      </button>
    </div>
    <div class="machine">
      <div class="terminal instrument">
        <div class="plate-name"><i />{{ file.name }}<span>Source</span></div>
        <pre
          tabindex="0"
          aria-label="Selected source lines"
        ><code><span v-for="(line,i) in file.source.split('\n')" :key="i" :class="{highlight:highlights.includes(i+1)}"><b>{{String(i+1).padStart(2,'0')}}</b>{{line}}</span></code></pre>
        <a :href="active.path" aria-live="polite">{{ active.preview }} <span>↗</span></a>
      </div>
      <div class="reactor" aria-hidden="true">
        <svg class="optics" viewBox="0 0 400 440" preserveAspectRatio="none" fill="none">
          <defs>
            <linearGradient id="fibre">
              <stop stop-color="#ff8500" />
              <stop offset=".43" stop-color="#ffe497" />
              <stop offset=".65" stop-color="#fffbe6" />
              <stop offset=".76" stop-color="#67e8f9" />
              <stop offset=".82" stop-color="#a78bfa" />
              <stop offset="1" stop-color="#ffb300" />
            </linearGradient>
          </defs>
          <g
            v-for="(output, i) in outputs"
            :key="output.name"
            :class="{ lit: output === active }"
            class="channel"
          >
            <path :d="conduit(i)" stroke="currentColor" stroke-width="8" opacity=".16" />
            <path :d="conduit(i)" stroke="currentColor" stroke-width="1" />
            <path
              :d="conduit(i)"
              class="pulse"
              stroke="url(#fibre)"
              stroke-width="3"
              pathLength="100"
            />
            <circle cx="399" :cy="44 + i * 88" r="5" fill="currentColor" />
          </g>
          <path d="M0 220H190" stroke="var(--accent-bright)" stroke-width="2" />
          <path d="M0 220H190" stroke="#fffbe6" stroke-width="4" class="pulse" pathLength="100" />
        </svg>
        <svg class="mobile-optics" viewBox="0 0 350 305" fill="none" preserveAspectRatio="none">
          <g
            v-for="(output, i) in outputs"
            :key="output.name"
            :class="{ lit: output === active }"
            class="channel"
          >
            <path :d="mobileConduit(i)" stroke="currentColor" />
            <path
              :d="mobileConduit(i)"
              stroke="url(#fibre)"
              class="pulse"
              stroke-width="2"
              pathLength="100"
            />
            <circle cx="35" :cy="130 + i * 38" r="2.4" fill="currentColor" />
          </g>
        </svg>
        <svg class="core" viewBox="-160 -160 320 320" fill="none">
          <defs>
            <radialGradient id="helium" cx=".44" cy=".38" r=".64">
              <stop stop-color="white" />
              <stop offset=".3" stop-color="#fffabe" />
              <stop offset=".68" stop-color="#ffcb18" />
              <stop offset=".85" stop-color="#ff6600" />
              <stop offset=".96" stop-color="#b63102" />
              <stop offset="1" stop-color="#fff3af" />
            </radialGradient>
            <radialGradient id="corona">
              <stop stop-color="#ffb300" />
              <stop offset=".48" stop-color="#ff7800" stop-opacity=".6" />
              <stop offset="1" stop-color="#ea580c" stop-opacity="0" />
            </radialGradient>
            <linearGradient id="gold" x2=".9" y2=".3">
              <stop stop-color="#824c24" />
              <stop offset=".19" stop-color="#fff0b5" />
              <stop offset=".32" stop-color="#ac6935" />
              <stop offset=".64" stop-color="#df9745" />
              <stop offset=".76" stop-color="#ffface" />
              <stop offset=".9" stop-color="#ad6a31" />
              <stop offset="1" stop-color="#fdec91" />
            </linearGradient>
          </defs>
          <circle r="124" stroke="var(--metal)" stroke-opacity=".4" />
          <circle
            r="116"
            stroke="url(#gold)"
            stroke-width="8"
            stroke-dasharray="1 5.074"
            class="rotate"
          />
          <circle r="107" stroke="url(#gold)" stroke-width="2" stroke-dasharray="24 6 64 11" />
          <circle r="96" stroke="var(--metal)" stroke-dasharray="1 4" />
          <g class="reverse">
            <path
              v-for="i in 12"
              :key="i"
              :transform="`rotate(${i * 30})`"
              d="M-22-84A87 87 0 0 1 15-86L8-77Q-8-78-22-84"
              stroke="url(#gold)"
              fill="var(--bg-raised)"
            />
          </g>
          <circle r="104" fill="url(#corona)" class="fire" />
          <g class="rotate">
            <ellipse
              v-for="i in 9"
              :key="i"
              :transform="`rotate(${i * 20})`"
              rx="71"
              ry="43"
              stroke="url(#fibre)"
              opacity=".8"
            />
          </g>
          <circle r="47" fill="url(#helium)" stroke="#fffbe6" />
          <g stroke="#fffbe6" stroke-width=".8" opacity=".65" class="reverse">
            <ellipse
              v-for="i in 8"
              :key="i"
              :transform="`rotate(${i * 45})`"
              cx="15"
              rx="33"
              ry="20"
            />
          </g>
          <ellipse rx="142" ry="36" transform="rotate(-25)" stroke="url(#gold)" stroke-width="2" />
          <path
            d="M-142 0A142 36 0 0 0 142 0"
            transform="rotate(-25)"
            stroke="url(#fibre)"
            stroke-width="4"
          />
          <path
            :key="active.name"
            d="M-153 0 -20-2 0-78 2-2 153 0 2 2 0 78 -2 2Z"
            class="flare"
            fill="url(#fibre)"
          />
        </svg>
        <span>Rust compiler</span>
      </div>
      <div
        class="outputs"
        role="group"
        aria-label="Inspect output"
        @pointerleave="preview = undefined"
      >
        <button
          v-for="(output, i) in outputs"
          :key="output.name"
          type="button"
          :aria-pressed="selected === i"
          :class="{ lit: output === active }"
          @pointerenter="preview = i"
          @click="select(i)"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
            width="24"
            height="24"
            stroke-linejoin="round"
          >
            <path :d="output.icon" />
          </svg>
          {{ output.name }}<span>0{{ i + 1 }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mobile-optics {
  display: none;
}
.studio {
  background: radial-gradient(var(--border) 0.7px, transparent 0.9px) center / 18px 18px;
  position: relative;
}
.inputs,
.outputs {
  display: flex;
  gap: 0.65rem;
}
.inputs {
  flex-wrap: wrap;
  margin-bottom: 1.4rem;
}
button {
  color: var(--text-soft);
  background: var(--bg-raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  transition:
    border-color 0.25s,
    box-shadow 0.25s;
}
.inputs button {
  font: 0.8rem var(--mono);
  padding: 0.75rem 1rem;
}
button:hover,
button.lit,
.inputs [aria-pressed='true'] {
  border-color: var(--accent-bright);
  color: var(--text-strong);
  background: linear-gradient(110deg, var(--accent-soft), var(--bg-raised));
  box-shadow: 0 0 22px #ff9c0017;
}
.machine {
  display: grid;
  grid-template-columns: 34% 1fr 29%;
  align-items: center;
  min-height: 27rem;
}
.terminal {
  min-width: 0;
  border-color: var(--border-strong);
  background: linear-gradient(125deg, var(--wash), transparent 55%), var(--code-bg);
  font: 0.79rem var(--mono);
  position: relative;
  overflow: hidden;
}
.terminal::before {
  content: '';
  position: absolute;
  inset: 0 12% auto;
  height: 1px;
  background: var(--beam);
}
.plate-name,
.terminal a {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  padding: 1.2rem;
  color: var(--text-strong);
  background: var(--wash);
  border-bottom: 1px solid var(--border);
}
.plate-name i {
  width: 0.46rem;
  height: 0.46rem;
  transform: rotate(45deg);
  background: var(--accent-bright);
  box-shadow: 0 0 9px #ff9c00;
}
.plate-name span,
.terminal a span,
.outputs span {
  margin-left: auto;
  color: var(--metal);
  font: 0.69rem var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.12em;
}
.terminal a {
  border: none;
  border-top: 1px solid var(--border);
  color: var(--accent);
  text-decoration: none;
  font-size: 0.76rem;
  line-height: 1.6;
}
.terminal a span {
  font-size: 1.1rem;
}
pre {
  min-height: 16.56rem;
  margin: 1rem 0;
  overflow: auto;
  font-size: clamp(0.72rem, 1vw, 0.88rem);
}
code {
  display: block;
  width: max-content;
  min-width: 100%;
  font: inherit;
}
code span {
  display: block;
  line-height: 1.84rem;
  color: var(--text-soft);
  padding-right: 0.5rem;
}
code b {
  font-size: 0.7rem;
  font-weight: 400;
  color: var(--text-faint);
  padding: 0 1rem;
}
.highlight {
  background: linear-gradient(90deg, var(--accent-soft), transparent);
  box-shadow: inset 2px 0 var(--accent-bright);
  color: var(--accent);
}
.reactor {
  position: relative;
  height: 27.5rem;
}
.optics {
  width: 100%;
  height: 100%;
  overflow: visible;
}
.channel {
  color: var(--metal);
  opacity: 0.45;
  transition: opacity 0.4s;
}
.channel.lit {
  color: var(--accent-bright);
  opacity: 1;
  filter: drop-shadow(0 0 5px #ff9500);
}
.pulse {
  stroke-dasharray: 17 83;
  animation: flow 2.6s linear infinite;
  filter: drop-shadow(0 0 5px #ffb300);
}
.channel:not(.lit) .pulse {
  opacity: 0;
}
@keyframes flow {
  to {
    stroke-dashoffset: -100;
  }
}
.core {
  position: absolute;
  width: min(78%, 21rem);
  left: 47.5%;
  top: 50%;
  transform: translate(-50%, -50%);
}
.rotate,
.reverse {
  animation: spin 42s linear infinite;
}
.reverse {
  animation-direction: reverse;
  animation-duration: 28s;
}
.fire {
  animation: ignite 3s ease-in-out infinite;
}
.flare {
  animation: flash 0.85s ease-out both;
}
@keyframes flash {
  from {
    transform: scale(0.4);
    opacity: 0;
  }
  25% {
    transform: scale(1);
    opacity: 1;
    filter: drop-shadow(0 0 6px #fffbe6);
  }
  to {
    transform: scale(1.25);
    opacity: 0.1;
  }
}
.reactor span {
  position: absolute;
  bottom: 1.2rem;
  left: 47.5%;
  transform: translateX(-50%);
  white-space: nowrap;
  font: 0.71rem var(--mono);
  color: var(--metal);
  text-transform: uppercase;
  letter-spacing: 0.16em;
}
.outputs {
  flex-direction: column;
  gap: 0;
}
.outputs button {
  height: 4.5rem;
  margin: 0.5rem 0;
  display: flex;
  gap: 1rem;
  padding: 0 1.15rem;
  align-items: center;
  font-size: clamp(0.84rem, 1.15vw, 1rem);
  font-weight: 700;
  text-align: left;
  background-color: var(--bg-raised);
}
.outputs svg {
  color: var(--metal);
  flex: none;
}
.outputs .lit svg {
  color: var(--accent);
}
@media (max-width: 70rem) {
  .outputs span {
    display: none;
  }
  .outputs button {
    padding: 0 0.75rem;
    gap: 0.65rem;
  }
  .machine {
    grid-template-columns: 38% 1fr 30%;
  }
}
@media (max-width: 54rem) {
  .machine {
    grid-template-columns: 1fr;
  }
  .inputs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.4rem;
  }
  .inputs button {
    padding: 0.7rem 0.15rem;
    font-size: 0.73rem;
  }
  .reactor {
    height: 15rem;
  }
  .core {
    width: 13rem;
    left: 50%;
    top: 43%;
  }
  .optics {
    position: absolute;
    left: 50%;
    top: 50%;
    height: 90vw;
    width: 15rem;
    transform: translate(-50%, -50%) rotate(90deg) scaleY(-1);
  }
  .reactor span {
    left: 50%;
    bottom: 0.35rem;
    background: var(--bg);
    padding: 0.3rem;
  }
  .outputs {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.3rem;
  }
  .outputs button {
    margin: 0;
    flex-direction: column;
    justify-content: center;
    text-align: center;
    height: 6.5rem;
    font-size: clamp(0.65rem, 1.75vw, 0.8rem);
    padding: 0 0.12rem;
    line-height: 1.36;
    overflow-wrap: anywhere;
  }
  .terminal a {
    font-size: 0.73rem;
  }
}
@media (max-width: 36rem) {
  .outputs {
    grid-template-columns: 1fr;
    gap: 0.55rem;
    padding-left: 10%;
  }
  .outputs button {
    flex-direction: row;
    justify-content: start;
    height: 3.25rem;
  }
  .outputs span {
    display: block;
  }
  .optics {
    height: 100%;
    width: 15rem;
    overflow: visible;
  }
  .optics .channel {
    display: none;
  }
  .mobile-optics {
    display: block;
    position: absolute;
    left: 0;
    top: 3.625rem;
    height: 30.5rem;
    width: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .outputs button {
    padding: 0 0.9rem;
    gap: 0.5rem;
    font-size: clamp(0.76rem, 3.5vw, 0.9rem);
  }
  .reactor span {
    bottom: 1.45rem;
  }
}
</style>
