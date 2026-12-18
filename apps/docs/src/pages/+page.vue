<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, ref } from 'vue';
import type { Home$result } from '$flamme';
import SolarScene from '../components/SolarScene.vue';
import FragmentStudio from '../components/FragmentStudio.vue';
import RouteStudio from '../components/RouteStudio.vue';
import CacheStudio from '../components/CacheStudio.vue';
import ProofLab from '../components/ProofLab.vue';
import PageArticle from '../components/PageArticle.vue';
import SectionCards from '../components/SectionCards.vue';
import { CLAIMS, claimHref } from '../landing.js';

const { data } = usePageQuery<Home$result>();
const page = computed(() => data.value?.page ?? null);
const site = computed(() => data.value?.site ?? null);
const lab = ref<InstanceType<typeof ProofLab>[]>([]);
const lessons = [
  {
    id: 'fragments',
    title: 'Fragments',
    caption: 'Choose fields',
    proof: 'masked-read-is-compile-error',
    claim: CLAIMS[2],
  },
  {
    id: 'routes',
    title: 'Route loaders',
    caption: 'Compare requests',
    proof: 'composition-one-request',
    claim: CLAIMS[0],
  },
  {
    id: 'cache',
    title: 'Local cache',
    caption: 'Edit offline',
    proof: 'offline-write-replays-once',
    claim: CLAIMS[1],
  },
  { id: 'lab', title: 'Live proofs', caption: 'Run the checks' },
];
function verify(name: string) {
  document.getElementById('lab')?.scrollIntoView();
  lab.value[0]?.verify(name);
}
</script>

<template>
  <div class="landing">
    <section class="hero">
      <SolarScene class="scene" />
      <div class="copy">
        <img
          class="wordmark"
          src="/wordmark.svg"
          :alt="site?.name ?? 'Flamme'"
          width="600"
          height="120"
        />
        <h1>GraphQL client <br />for <em>Vue.</em></h1>
        <p>
          Write a fragment beside each component. Flamme compiles them into one typed route request
          and keeps your data available offline.
        </p>
        <div class="actions">
          <a class="action primary" href="/getting-started"
            >Get started <span aria-hidden="true">→</span></a
          >
          <a class="action" href="#lab">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M3 1 15 8 3 15Z" />
            </svg>
            Try live proofs
          </a>
        </div>
      </div>
    </section>
    <nav class="directory" aria-label="Interactive lessons">
      <a v-for="(lesson, i) in lessons" :key="lesson.id" :href="'#' + lesson.id">
        <svg
          viewBox="0 0 44 44"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          aria-hidden="true"
        >
          <g v-if="i === 0">
            <path d="M4 10h10q8 0 8 12T14 34H4m18-12h17" />
            <circle cx="7" cy="10" r="4" />
            <circle cx="7" cy="34" r="4" />
            <rect x="32" y="17" width="9" height="10" />
          </g>
          <g v-else-if="i === 1">
            <path d="M3 8h15m-5 8h15m-5 8h15M3 36h35" />
            <path d="M32 31l6 5-6 5" />
          </g>
          <path v-else-if="i === 2" d="M3 14 22 4l19 10-19 10zM3 22l19 10 19-10M3 30l19 10 19-10" />
          <g v-else>
            <circle cx="22" cy="22" r="18" stroke-dasharray="2 3" />
            <path d="M1 22h12l4-9 6 18 5-13 3 4h12" stroke-width="2" />
          </g>
        </svg>
        <span><b>{{ lesson.title }}</b><small>{{ lesson.caption }}</small></span>
        <span class="arrow" aria-hidden="true">↘</span>
      </a>
    </nav>
    <div class="gallery">
      <section v-for="(lesson, i) in lessons" :id="lesson.id" :key="lesson.id" class="lesson">
        <p class="eyebrow">0{{ i + 1 }} &nbsp; / &nbsp; {{ lesson.title }}</p>
        <template v-if="lesson.id === 'fragments'">
          <h2>Who can read <em>which fields?</em></h2>
          <p class="intro">
            Each Vue component declares a fragment. Toggle a field to see what travels over the wire
            and what each component can read.
          </p>
          <FragmentStudio />
        </template>
        <template v-else-if="lesson.id === 'routes'">
          <h2>Load the route <em>before render.</em></h2>
          <p class="intro">
            When each component fetches on mount, children wait on their parents. Flamme combines
            compatible layout and page queries before the first component mounts.
          </p>
          <RouteStudio />
        </template>
        <template v-else-if="lesson.id === 'cache'">
          <h2>What if you <em>lose signal?</em></h2>
          <p class="intro">
            Switch offline and edit a card. Both fragments read the same record. Reconnect to replay
            the queue, or reject a write to watch the optimistic layer disappear.
          </p>
          <CacheStudio />
        </template>
        <template v-else>
          <h2>Live verification <em>lab.</em></h2>
          <p class="intro">
            Run the checks in this tab against Flamme’s router, cache and transport. Select any
            result to see what happened, step by step.
          </p>
          <ProofLab ref="lab" />
        </template>
        <div v-if="lesson.proof && lesson.claim" class="connections">
          <button type="button" @click="verify(lesson.proof)">▶ &nbsp; Verify in the lab</button>
          <a data-claim :href="claimHref(lesson.claim)">{{ lesson.claim.title }} &nbsp; ↗</a>
        </div>
      </section>
      <section class="lesson" id="guides">
        <p class="eyebrow">Documentation</p>
        <h2>Find your <em>next step.</em></h2>
        <SectionCards v-if="site" :site="site" />
      </section>
      <section class="lesson overview">
        <h2>How Flamme <em>works.</em></h2>
        <PageArticle v-if="page" :page="page" :outline="false" />
        <p v-else data-testid="home-missing">The landing page is missing from the content.</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.landing {
  overflow: clip;
}
.hero,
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
html[data-theme='light'] .wordmark {
  filter: brightness(0.45) saturate(1.7);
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
  max-width: min(90%, 28em);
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
.directory {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border-block: 1px solid var(--border);
  background: linear-gradient(90deg, transparent, var(--wash), transparent);
}
.directory a {
  display: flex;
  align-items: center;
  gap: 1.25rem;
  padding: 1.7rem clamp(0.9rem, 2vw, 2rem);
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
.directory svg {
  color: var(--metal);
  width: 2.3rem;
}
.directory b,
.directory small {
  display: block;
}
.directory b {
  font-size: 1rem;
  letter-spacing: -0.02em;
}
.directory small {
  color: var(--text-faint);
  font-size: 0.81rem;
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
}
.connections a {
  color: var(--text-soft);
}
.connections :is(button, a):hover {
  text-decoration: underline;
}
.overview {
  display: grid;
  grid-template-columns: 1fr minmax(0, 46rem);
  gap: 3rem;
  align-items: start;
}
.overview h2 {
  position: sticky;
  top: 8rem;
  max-width: 10ch;
  margin: 0;
}
@media (max-width: 68rem) {
  .hero,
  .gallery,
  .directory {
    width: 91%;
  }
  .directory a {
    gap: 0.8rem;
  }
  .copy {
    width: 53%;
  }
  .copy .action {
    padding: 0.8rem 1rem;
  }
  .overview {
    display: block;
  }
  .overview h2 {
    position: static;
    max-width: none;
    margin-bottom: 2rem;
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
  .directory {
    grid-template-columns: 1fr 1fr;
  }
  .directory a {
    padding: 1.15rem 0.85rem;
  }
  .directory a:nth-child(3)::before {
    display: none;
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
  .directory svg {
    width: 1.65rem;
  }
  .directory .arrow {
    display: none;
  }
  .directory b {
    font-size: 0.88rem;
  }
  .directory small {
    font-size: 0.7rem;
  }
  .directory a {
    padding: 1rem 0.3rem;
    justify-content: center;
    gap: 0.55rem;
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
  .directory svg {
    display: none;
  }
}
</style>
