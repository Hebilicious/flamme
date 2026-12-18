<script setup lang="ts">
import { computed, ref } from 'vue';
import { useFlamme } from '@flamme-graphql/vue';
import { records } from '$flamme/routes';
import SourceCode from './SourceCode.vue';

const loader = records.find((record) => record.name === '[slug]')?.loaders?.[0]?.load(useFlamme());
const operation = loader && 'artifact' in loader ? loader.artifact.raw : '';
const paths = ['getting-started', 'proofs', 'routing'];
const slug = ref('getting-started');
const variable = computed(() => `$slug = "${slug.value}"`);
const visited = new Set<string>([slug.value]);
const warm = ref(false);
const flight = ref(0);
const latency = ref(120);
const labels = ['Layout', 'Page', 'Article'];
const expanded = ref(false);
const preview = computed(() => (expanded.value ? operation : (operation.split('\n\n')[0] ?? '')));
function visit(path: string) {
  warm.value = visited.has(path);
  visited.add(path);
  slug.value = path;
  flight.value++;
}
function clear() {
  visited.clear();
  visit(slug.value);
}
</script>

<template>
  <div class="instrument studio">
    <div class="toolbar">
      <div class="switches">
        <button
          v-for="path in paths"
          :key="path"
          type="button"
          :aria-pressed="slug === path"
          @click="visit(path)"
        >
          /{{ path }}
        </button>
      </div>
      <button type="button" class="reset" @click="clear">↻ Reset simulation</button>
    </div>
    <div class="comparison">
      <div class="timeline" :style="{ '--trip': latency + 'ms' }">
        <label
          >Simulated round trip
          <input v-model.number="latency" type="range" min="40" max="400" step="20" /> <b
            >{{ latency }} ms</b
          ></label
        >
        <div class="scale"><span v-for="i in 4" :key="i">{{ latency * (i - 1) }} ms</span></div>
        <div :key="flight">
          <div class="count">Fetch on mount <b>3 requests · {{ latency * 3 }} ms</b></div>
          <div v-for="(label, i) in labels" :key="label" class="track">
            <span>{{ label }}</span>
            <div class="lane">
              <div class="flight" :style="{ '--i': i }">
                <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M0 6H100" pathLength="100" />
                </svg>
              </div>
            </div>
          </div>
          <div class="count composed">
            Flamme <b>{{ warm ? '0 requests · cache hit' : '1 request · ' + latency + ' ms' }}</b>
          </div>
          <div class="track composed">
            <span>{{ warm ? 'Cache' : 'Route' }}</span>
            <div class="lane">
              <div v-if="!warm" class="flight">
                <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M0 6H100" pathLength="100" />
                </svg>
              </div>
              <b v-else>✓ Ready locally</b>
            </div>
          </div>
        </div>
        <div class="explanation" aria-live="polite">
          <b>{{ warm ? 'Simulated warm revisit' : 'Simulated cold visit' }} · /{{ slug }}</b>
          <p>
            {{
              warm
                ? 'In this simulation, every field is already cached so the route loader skips the network.'
                : 'Flamme sends Chrome and DocPage together as the generated operation on the right. Click this route again to simulate a warm cache revisit.'
            }}
          </p>
        </div>
        <small
          >Interactive simulation comparing three sequential fetch-on-mount reads against the real
          compiled route operation on the right. Component-owned queries stay separate.</small
        >
      </div>
      <div class="wire">
        <b>{{ warm ? 'Cached operation' : 'Generated operation' }}</b>
        <SourceCode :source="variable" />
        <SourceCode :key="flight" class="document" :source="preview" tabindex="0" />
        <button type="button" :aria-expanded="expanded" @click="expanded = !expanded">
          {{ expanded ? 'Hide fragment definitions' : 'Show fragment definitions' }}
          {{ expanded ? '−' : '+' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toolbar,
.count,
label,
.scale {
  display: flex;
  justify-content: space-between;
  gap: 0.8rem;
  align-items: center;
  flex-wrap: wrap;
}
.reset,
.wire button {
  border: none;
  color: var(--accent);
  background: none;
  font-weight: 650;
  font-size: 0.87rem;
  padding: 0.45rem 0.1rem;
}
.comparison {
  display: grid;
  grid-template-columns: 1.35fr 1fr;
  gap: clamp(1.4rem, 4vw, 4rem);
  margin-top: 1.7rem;
}
.timeline {
  --offset: 5.4rem;
  min-width: 0;
}
label {
  font-size: 0.86rem;
  color: var(--text-soft);
}
input {
  flex: 1;
  min-width: 4rem;
  accent-color: var(--accent-bright);
  cursor: ew-resize;
}
label b {
  font-family: var(--mono);
  color: var(--text-strong);
}
.scale {
  color: var(--text-faint);
  margin: 1.5rem 0 0 var(--offset);
  font: 0.7rem var(--mono);
}
.count {
  color: var(--text-strong);
  font-size: 1.02rem;
  margin: 1rem 0 0.55rem;
  font-weight: 700;
}
.count b {
  color: var(--ink, var(--sky));
  font: 0.84rem var(--mono);
}
.count.composed {
  margin-top: 1.85rem;
}
.composed {
  --ink: var(--accent);
}
.track {
  display: grid;
  grid-template-columns: var(--offset) 1fr;
  align-items: center;
  color: var(--text-soft);
  font: 0.83rem var(--mono);
}
.lane {
  padding: 0.4rem 0;
  display: flex;
  align-items: center;
  background: repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px 33.333%);
  min-height: 2.1rem;
  border-right: 1px solid var(--border);
}
.lane b {
  margin-left: 0.7rem;
  color: var(--ok);
}
.flight {
  color: var(--ink, var(--sky));
  position: relative;
  isolation: isolate;
  width: 33.333%;
  margin-left: calc(var(--i, 0) * 33.333%);
  border: 1px solid currentColor;
  border-radius: 4px;
  background: linear-gradient(
    95deg,
    color-mix(in srgb, currentColor 13%, transparent),
    color-mix(in srgb, currentColor 45%, transparent)
  );
  transform-origin: left;
  animation: fly var(--trip) ease-out calc(var(--i, 0) * var(--trip)) both;
}
.flight svg {
  width: 100%;
  height: 1rem;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-dasharray: 12 88;
  filter: drop-shadow(0 0 5px currentColor);
  animation: route 1.6s linear infinite;
}
@keyframes fly {
  from {
    transform: scaleX(0);
  }
}
@keyframes route {
  from {
    stroke-dashoffset: 100;
  }
  to {
    stroke-dashoffset: 0;
  }
}
.explanation {
  padding: 1.25rem;
  background: var(--code-bg);
  border-left: 2px solid var(--accent);
  margin: 1.45rem 0 0.9rem;
  font-size: 0.92rem;
  line-height: 1.6;
}
p {
  margin: 0.25rem 0 0;
  color: var(--text-soft);
}
small {
  display: block;
  font-size: 0.79rem;
  color: var(--text-faint);
  line-height: 1.6;
}
.wire {
  padding: 1.45rem;
  min-width: 0;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.wire b {
  font-size: 0.87rem;
  display: block;
  margin-bottom: 0.5rem;
}
.document {
  overflow: auto;
  height: 20rem;
  scrollbar-width: thin;
  margin: 0.9rem 0;
  padding-top: 0.8rem;
  border-top: 1px solid var(--border);
}
@media (max-width: 62rem) {
  .comparison {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 36rem) {
  .timeline {
    --offset: 4.2rem;
  }
  .scale {
    font-size: 0.63rem;
    gap: 0.25rem;
  }
  .count,
  .count b {
    font-size: 0.8rem;
  }
  .wire {
    padding: 1rem;
  }
  .toolbar .switches button {
    font-size: 0.73rem;
    padding: 0.5rem 0.35rem;
  }
  label {
    font-size: 0.78rem;
    gap: 0.5rem;
  }
  input {
    width: 25%;
  }
}
</style>
