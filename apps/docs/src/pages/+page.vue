<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed } from 'vue';
import Home from './+page.gql';
import SolarScene from '../components/SolarScene.vue';
import ValueGrid from '../components/ValueGrid.vue';
import NativeTypesStudio from '../components/NativeTypesStudio.vue';
import FragmentStudio from '../components/FragmentStudio.vue';
import RouteStudio from '../components/RouteStudio.vue';
import CacheStudio from '../components/CacheStudio.vue';
import AgentCiStudio from '../components/AgentCiStudio.vue';
import CompilerPipelineStudio from '../components/CompilerPipelineStudio.vue';
import { CLAIMS, claimHref } from '../landing.js';

const { data } = usePageQuery(Home);
const site = computed(() => data.value?.site ?? null);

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
    id: 'agents',
    title: 'CI & agents',
    caption: 'Machine-readable',
    href: '/agents-and-ci',
    linkLabel: 'CLI checks, explain, and refs',
  },
  {
    id: 'compiler',
    title: 'Rust AOT',
    caption: 'Zero browser parser',
    href: '/client-benchmarks',
    linkLabel: 'Measured client benchmarks',
  },
];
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
          <a class="action" href="/proofs">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M3 1 15 8 3 15Z" />
            </svg>
            Run live proofs
          </a>
          <button
            type="button"
            class="action code-copy-btn"
            data-agent-prompt
            aria-label="Copy agent prompt"
          >
            <span role="status">Copy agent prompt</span>
          </button>
        </div>
      </div>
    </section>

    <ValueGrid class="value-band" />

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
            Declare a fragment inside <code>&lt;fragment lang="graphql"&gt;</code> or a sibling
            <code>.gql</code> file. TypeScript checks every prop and field immediately, with no
            background watcher and no generated barrel. Hover any highlighted token to inspect its
            type.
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
        <template v-else-if="lesson.id === 'agents'">
          <h2>Deterministic checks <em>for CI and agents.</em></h2>
          <p class="intro">
            One command validates every route, fragment owner, and schema field with stable
            <code>FLM</code> diagnostic codes and structured JSON output. Inspect any compiled
            operation or fragment reference without guessing.
          </p>
          <AgentCiStudio />
        </template>
        <template v-else>
          <h2>Compiled in Rust. <em>Zero browser parser.</em></h2>
          <p class="intro">
            Flamme moves parsing, validation, and fragment composition to build time. Your browser
            bundle receives flat selection trees and Vue Vapor cache subscriptions instead of a
            GraphQL parser.
          </p>
          <CompilerPipelineStudio />
        </template>
        <div v-if="lesson.proof && lesson.claim" class="connections">
          <a class="proof-link" href="/proofs">▶ &nbsp; Run live proof &nbsp; ↗</a>
          <a data-claim :href="claimHref(lesson.claim)">{{ lesson.claim.title }} &nbsp; ↗</a>
        </div>
        <div v-else-if="lesson.href && lesson.linkLabel" class="connections">
          <a :href="lesson.href">{{ lesson.linkLabel }} &nbsp; ↗</a>
        </div>
      </section>
    </div>

    <section class="explore-band" aria-label="Explore Flamme">
      <div class="explore-head">
        <p class="eyebrow">Explore further</p>
        <h2>Ready to go <em>deeper?</em></h2>
      </div>
      <ValueGrid explore />
    </section>
  </div>
</template>

<style scoped>
.landing {
  overflow: clip;
}
.hero,
.value-band,
.gallery,
.directory,
.explore-band {
  width: min(88%, 83rem);
  margin: auto;
}
.value-band {
  margin-bottom: clamp(2rem, 4vw, 3.25rem);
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
  container-type: inline-size;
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
  flex-wrap: wrap;
  gap: 0.75rem;
  margin-top: 2.35rem;
  pointer-events: auto;
  width: fit-content;
}
.actions a span {
  font-size: 1.25em;
  line-height: 1;
}
.actions .action {
  padding: 0.9rem clamp(0.9rem, 1.35vw, 1.4rem);
  gap: 0.55rem;
  white-space: nowrap;
  background: var(--plate);
  box-shadow: var(--shadow);
  text-decoration: none;
}
.actions .code-copy-btn {
  color: var(--metal);
  border-color: var(--border);
  background: var(--facet);
}
@container (max-width: 35rem) {
  .actions {
    display: grid;
    grid-template-columns: auto auto;
  }
  .actions .code-copy-btn {
    grid-column: 1 / -1;
  }
}
.actions .primary {
  background: var(--alloy);
  border-color: transparent;
  font-weight: 700;
  box-shadow:
    inset 0 1px rgba(255, 255, 255, 0.55),
    0 12px 32px color-mix(in srgb, var(--accent) 26%, transparent);
}
.directory {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  background: linear-gradient(90deg, transparent, var(--wash), transparent);
}
.directory a {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 1.2rem clamp(0.5rem, 1.1vw, 0.95rem);
  color: var(--text-strong);
  text-decoration: none;
  position: relative;
  min-width: 0;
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
  font: 600 0.74rem/1 var(--mono);
  color: var(--metal);
}
.directory b,
.directory small {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.directory b {
  font-size: 0.86rem;
  letter-spacing: -0.02em;
}
.directory small {
  color: var(--text-faint);
  font-size: 0.72rem;
}
.directory a:hover {
  background: var(--wash);
  color: var(--accent);
}
.arrow {
  margin-left: auto;
  color: var(--metal);
  transition: transform 0.2s;
  flex: none;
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
.intro code {
  font: 500 0.92em/1.4 var(--mono);
  color: var(--text-strong);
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
.connections a {
  color: var(--text-soft);
  text-decoration: none;
}
.connections a.proof-link {
  color: var(--accent);
}
.connections a:hover {
  text-decoration: underline;
}
.explore-band {
  padding: clamp(3.5rem, 6vw, 5.5rem) 0 clamp(4rem, 7vw, 6rem);
  border-top: 1px solid var(--border);
}
.explore-head {
  margin-bottom: clamp(1.75rem, 3vw, 2.5rem);
}
.explore-head h2 {
  font-size: clamp(2rem, 3.4vw, 3.2rem);
  margin: 0.75rem 0 0;
}
@media (max-width: 72rem) {
  .directory {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .directory a:nth-child(4)::before {
    display: none;
  }
  .directory a:nth-child(n + 4) {
    border-top: 1px solid var(--border);
  }
}
@media (max-width: 68rem) {
  .hero,
  .value-band,
  .gallery,
  .directory,
  .explore-band {
    width: 91%;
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
    justify-content: center;
    margin: 1.6rem auto 0;
    gap: 0.75rem;
  }
  .actions .action {
    font-size: 0.9rem;
    gap: 0.6rem;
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
@media (forced-colors: none) {
  h1,
  h2 {
    background: var(--spectral) 0% 50% / 175% 100%;
    background-clip: text;
    color: transparent;
    padding-bottom: 0.16em;
    padding-inline-end: 0.04em;
    animation: refracted-light 15s ease-in-out alternate infinite;
  }
  :is(h1, h2) em {
    background: var(--gilt);
    background-clip: text;
    color: transparent;
    padding-inline-end: 0.075em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .directory a:hover svg {
    transform: scale(1.1);
    color: var(--accent);
  }
  .directory svg {
    transition:
      transform 0.4s,
      color 0.4s;
  }
  .directory a:last-child circle {
    transform-origin: center;
    animation: spin 28s linear infinite;
  }
  .directory a:hover svg path {
    stroke-dasharray: 130;
    animation: draw-path 1.15s ease-out;
  }
  @keyframes draw-path {
    from {
      stroke-dashoffset: 130;
    }
  }
  @supports (animation-timeline: view()) {
    .lesson > :is(.eyebrow, .intro, .studio, .lab),
    .directory {
      animation: rising linear both;
      animation-timeline: view();
      animation-range: entry 0% entry 25%;
    }
  }
}
</style>
