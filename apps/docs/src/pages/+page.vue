<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, ref } from 'vue';
import Home from './+page.gql';
import SolarScene from '../components/SolarScene.vue';
import NativeTypesStudio from '../components/NativeTypesStudio.vue';
import FragmentStudio from '../components/FragmentStudio.vue';
import RouteStudio from '../components/RouteStudio.vue';
import CacheStudio from '../components/CacheStudio.vue';
import BenchmarkSummary from '../components/BenchmarkSummary.vue';
import ProofLab from '../components/ProofLab.vue';
import { CLAIMS, claimHref } from '../landing.js';

const { data } = usePageQuery(Home);
const site = computed(() => data.value?.site ?? null);
const lab = ref<{ readonly verify?: (name: string) => Promise<void> }[]>([]);

const pillars = [
  {
    title: 'Colocated, masked fragments',
    body: 'Every component declares the exact fields it renders in a sibling .gql file. Parents pass opaque fragment keys and cannot leak or break child data.',
    href: '/fragments',
  },
  {
    title: 'One request per route',
    body: 'Layouts and pages compose at compile time into a single route loader that fetches before mount. No component-by-component request waterfalls.',
    href: '/routing',
  },
  {
    title: 'Normalized cache and offline queue',
    body: 'One cache keeps every view in sync. Mutations apply optimistically, survive a reload on disk, and replay in order when the network returns.',
    href: '/local-first',
  },
  {
    title: 'Native Vue and TypeScript',
    body: 'Edit GraphQL and TypeScript checks every Vue component on save. No codegen watcher, no generated barrel imports, and no stale build folder.',
    href: '/types',
  },
  {
    title: 'Rust compiler, zero browser parser',
    body: 'Queries compile ahead of time into flat selection trees. No GraphQL parser ships to the browser, with faster cache reads than Relay or Apollo.',
    href: '/client-benchmarks',
  },
  {
    title: 'Built for CI and coding agents',
    body: 'Deterministic single-command checks, JSON diagnostics with stable FLM codes, flamme explain, and flamme refs make fixes mechanical.',
    href: '/agents-and-ci',
  },
] as const;

const lessons = [
  {
    id: 'types',
    title: 'Native types',
    caption: 'Skip codegen',
    proof: 'masked-read-is-compile-error',
    claim: CLAIMS[2],
  },
  {
    id: 'fragments',
    title: 'Fragments',
    caption: 'Colocate fields',
    href: '/fragments',
    linkLabel: 'Fragment masking and ownership',
  },
  {
    id: 'routes',
    title: 'Route loaders',
    caption: 'Kill waterfalls',
    proof: 'composition-one-request',
    claim: CLAIMS[0],
  },
  {
    id: 'cache',
    title: 'Local cache',
    caption: 'Work offline',
    proof: 'offline-write-replays-once',
    claim: CLAIMS[1],
  },
  {
    id: 'benchmarks',
    title: 'Benchmarks',
    caption: 'Compare stacks',
    href: '/client-benchmarks',
    linkLabel: 'Full benchmark methodology',
  },
  {
    id: 'lab',
    title: 'Live proofs',
    caption: 'Run the suite',
  },
];

function verify(name: string) {
  document.getElementById('lab')?.scrollIntoView();
  void lab.value[0]?.verify?.(name);
}
</script>

<template>
  <div class="landing">
    <section class="hero">
      <SolarScene class="scene" />
      <div class="copy">
        <span class="wordmark" role="img" :aria-label="site?.name ?? 'Flamme'" />
        <h1>GraphQL client <br />for <em>Vue.</em></h1>
        <p>
          Components declare the fields they render. Routes load in one request before mount.
          TypeScript reads your GraphQL files directly, with no codegen watcher, no browser parser,
          and a normalized cache that keeps working offline.
        </p>
        <div class="actions">
          <a class="action primary" href="/getting-started"
            >Get started <span aria-hidden="true">→</span></a
          >
          <a class="action" href="#lab">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M3 1 15 8 3 15Z" />
            </svg>
            Run live proofs
          </a>
        </div>
      </div>
    </section>

    <section class="pillars" aria-label="Why Flamme">
      <a v-for="pillar in pillars" :key="pillar.title" :href="pillar.href" class="pillar">
        <h3>{{ pillar.title }}</h3>
        <p>{{ pillar.body }}</p>
      </a>
    </section>

    <nav class="directory" aria-label="Interactive walkthrough">
      <a v-for="(lesson, i) in lessons" :key="lesson.id" :href="'#' + lesson.id">
        <span class="index" aria-hidden="true">0{{ i + 1 }}</span>
        <span><b>{{ lesson.title }}</b><small>{{ lesson.caption }}</small></span>
        <span class="arrow" aria-hidden="true">↘</span>
      </a>
    </nav>

    <div class="gallery">
      <section v-for="(lesson, i) in lessons" :id="lesson.id" :key="lesson.id" class="lesson">
        <p class="eyebrow">0{{ i + 1 }} &nbsp; / &nbsp; {{ lesson.title }}</p>
        <template v-if="lesson.id === 'types'">
          <h2>Write GraphQL. <em>Skip codegen.</em></h2>
          <p class="intro">
            Import a fragment or route query straight into Vue. TypeScript validates every prop and
            field immediately, with no background watcher and no generated files to keep in sync.
            Toggle a masked read below to see the exact compiler error.
          </p>
          <NativeTypesStudio />
        </template>
        <template v-else-if="lesson.id === 'fragments'">
          <h2>Components own <em>their fields.</em></h2>
          <p class="intro">
            Stop maintaining giant page queries by hand. Each component declares its own fragment,
            the compiler bundles every spread into one request, and mutations update every mounted
            view in place.
          </p>
          <FragmentStudio />
        </template>
        <template v-else-if="lesson.id === 'routes'">
          <h2>One request <em>per navigation.</em></h2>
          <p class="intro">
            Components that fetch inside setup turn every page load into a waterfall. Flamme
            composes layout and page queries ahead of time and loads them before the route renders.
          </p>
          <RouteStudio />
        </template>
        <template v-else-if="lesson.id === 'cache'">
          <h2>Keep working <em>offline.</em></h2>
          <p class="intro">
            Every query and fragment reads from one normalized cache persisted on disk. Go offline,
            send edits across conversations, reload, and reconnect to watch the outbox replay them
            in order.
          </p>
          <CacheStudio />
        </template>
        <template v-else-if="lesson.id === 'benchmarks'">
          <h2>Faster at build time <em>and runtime.</em></h2>
          <p class="intro">
            Compiling documents in Rust removes GraphQL parsing from the browser and lets the cache
            follow prebuilt selection trees. Compare measured numbers against Relay, Apollo Client,
            urql + Graphcache, and Houdini on the same workload.
          </p>
          <BenchmarkSummary />
        </template>
        <template v-else>
          <h2>Verify every claim <em>in your browser.</em></h2>
          <p class="intro">
            Every guarantee on this page runs against Flamme's real client, cache, and GraphQL
            endpoint right here. Pick any check to inspect the wire operations and measured steps.
          </p>
          <ProofLab ref="lab" />
        </template>
        <div v-if="lesson.proof && lesson.claim" class="connections">
          <button type="button" @click="verify(lesson.proof)">▶ &nbsp; Verify in the lab</button>
          <a data-claim :href="claimHref(lesson.claim)">{{ lesson.claim.title }} &nbsp; ↗</a>
        </div>
        <div v-else-if="lesson.href && lesson.linkLabel" class="connections">
          <a :href="lesson.href">{{ lesson.linkLabel }} &nbsp; ↗</a>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.landing {
  overflow: clip;
}
.hero,
.pillars,
.gallery,
.directory {
  width: min(88%, 83rem);
  margin: auto;
}
.hero {
  position: relative;
  isolation: isolate;
  min-height: clamp(35rem, min(54vw, 82svh), 55rem);
  display: flex;
  align-items: center;
}
.scene {
  position: absolute;
  inset: 0 -11% 0 auto;
  width: 72%;
  z-index: -1;
}
.copy {
  width: 51%;
  padding: 3.5rem 0;
  pointer-events: none;
}
.wordmark {
  display: block;
  width: clamp(10rem, 14vw, 14rem);
  height: auto;
  margin-left: -0.9vw;
}
h1,
h2 {
  font-weight: 600;
  letter-spacing: -0.053em;
  word-spacing: 0.025em;
  line-height: 1.04;
  margin: 0;
  text-wrap: initial;
}
h1 {
  font-size: clamp(3.2rem, 5.94vw, 5.68rem);
  margin: 1.55rem 0 1.7rem;
}
em {
  font-family: Georgia, 'Times New Roman', serif;
  font-weight: 400;
  color: var(--accent);
  letter-spacing: -0.05em;
  font-size: 1.12em;
}
.copy p {
  max-width: min(90%, 30em);
  margin: 0;
  line-height: 1.7;
  font-size: clamp(1rem, 1.34vw, 1.25rem);
  color: var(--text-soft);
  text-wrap: pretty;
}
.actions {
  display: flex;
  gap: 1rem;
  margin-top: 2.35rem;
  pointer-events: auto;
  width: fit-content;
}
.actions span {
  font-size: 1.25em;
  line-height: 1;
}
.actions svg {
  color: var(--accent);
}
.pillars {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid var(--border);
}
.pillar {
  display: block;
  padding: 1.65rem 1.5rem 1.75rem 0;
  text-decoration: none;
  border-bottom: 1px solid var(--border);
  transition: color 0.15s;
}
.pillar:not(:nth-child(3n + 1)) {
  padding-left: 1.5rem;
  border-left: 1px solid var(--border);
}
.pillar h3 {
  margin: 0 0 0.5rem;
  font-size: 1rem;
  font-weight: 650;
  letter-spacing: -0.02em;
  color: var(--text-strong);
}
.pillar p {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.6;
  color: var(--text-soft);
  text-wrap: pretty;
}
.pillar:hover h3 {
  color: var(--accent);
}
.directory {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  border-bottom: 1px solid var(--border);
  background: linear-gradient(90deg, transparent, var(--wash), transparent);
}
.directory a {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 1.35rem clamp(0.65rem, 1.4vw, 1.25rem);
  color: var(--text-strong);
  text-decoration: none;
  position: relative;
}
.directory a + a::before {
  content: '';
  position: absolute;
  left: 0;
  height: 50%;
  width: 1px;
  background: var(--border);
}
.directory .index {
  font: 600 0.78rem/1 var(--mono);
  color: var(--metal);
}
.directory b,
.directory small {
  display: block;
}
.directory b {
  font-size: 0.92rem;
  letter-spacing: -0.02em;
}
.directory small {
  color: var(--text-faint);
  font-size: 0.76rem;
}
.directory a:hover {
  background: var(--wash);
  color: var(--accent);
}
.arrow {
  margin-left: auto;
  color: var(--metal);
  transition: transform 0.2s;
}
a:hover .arrow {
  transform: translate(3px, 3px);
}
.lesson {
  padding: clamp(4rem, 7vw, 7rem) 0;
  scroll-margin-top: calc(1rem - clamp(4rem, 7vw, 7rem));
}
.lesson + .lesson {
  border-top: 1px solid var(--border);
}
h2 {
  font-size: clamp(2.5rem, 4.25vw, 4.35rem);
  margin: 1rem 0 2rem;
}
.intro {
  color: var(--text-soft);
  max-width: 47rem;
  font-size: 1.1rem;
  line-height: 1.65;
  margin: -0.7rem 0 2.4rem;
  text-wrap: pretty;
}
.connections {
  display: flex;
  gap: 1.25rem;
  justify-content: space-between;
  font-size: 0.89rem;
  font-weight: 650;
  padding: 1.2rem 0.2rem 0;
  flex-wrap: wrap;
}
.connections button,
.connections a {
  color: var(--accent);
  text-decoration: none;
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
}
.connections a {
  color: var(--text-soft);
}
.connections :is(button, a):hover {
  text-decoration: underline;
}
@media (max-width: 68rem) {
  .hero,
  .pillars,
  .gallery,
  .directory {
    width: 91%;
  }
  .directory {
    grid-template-columns: repeat(3, 1fr);
  }
  .directory a:nth-child(4)::before {
    display: none;
  }
  .directory a:nth-child(n + 4) {
    border-top: 1px solid var(--border);
  }
  .copy {
    width: 53%;
  }
  .copy .action {
    padding: 0.8rem 1rem;
  }
}
@media (max-width: 54rem) {
  .hero {
    flex-direction: column;
    min-height: 0;
    text-align: center;
  }
  .scene {
    position: relative;
    inset: auto;
    width: 110%;
    height: clamp(18rem, min(89vw, 47svh), 31rem);
  }
  .wordmark {
    width: 10rem;
    margin: auto;
  }
  .copy {
    padding: 0 0 3.2rem;
    margin-top: -0.8rem;
    width: 100%;
  }
  h1 {
    font-size: clamp(2.6rem, 10vw, 4.5rem);
    margin: 0.75rem 0 1rem;
  }
  .copy p {
    margin: auto;
    max-width: 30rem;
    font-size: 1rem;
    text-wrap: balance;
  }
  .actions {
    margin: 1.6rem auto 0;
    gap: 0.75rem;
  }
  .actions .action {
    font-size: 0.9rem;
    gap: 0.6rem;
  }
  .pillars {
    grid-template-columns: 1fr;
  }
  .pillar,
  .pillar:not(:nth-child(3n + 1)) {
    padding: 1.25rem 0;
    border-left: 0;
  }
  .directory {
    grid-template-columns: 1fr 1fr;
  }
  .directory a {
    padding: 1.05rem 0.75rem;
  }
  .directory a::before {
    display: none;
  }
  .directory a:nth-child(even)::before {
    display: block;
  }
  .directory a:nth-child(n + 3) {
    border-top: 1px solid var(--border);
  }
  .lesson {
    scroll-margin-top: -3rem;
    padding: 3.5rem 0;
  }
  .intro {
    font-size: 1rem;
    margin-bottom: 1.5rem;
  }
}
@media (max-width: 34rem) {
  .directory .arrow {
    display: none;
  }
  .directory b {
    font-size: 0.86rem;
  }
  .directory small {
    font-size: 0.7rem;
  }
  .actions .action {
    font-size: 0.84rem;
    padding: 0.8rem 0.88rem;
  }
  .copy p {
    font-size: 0.935rem;
  }
}
@media (max-width: 23rem) {
  .actions .action {
    padding: 0.7rem 0.55rem;
  }
  .actions {
    gap: 0.45rem;
  }
}
</style>
