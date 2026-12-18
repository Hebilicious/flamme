<script setup lang="ts">
/**
 * The landing page, `src/pages/+page.vue`, at `/`.
 *
 * A real page rather than the content's `index` document rendered as prose: the hero states what
 * Flamme is, `ClaimCards` lists the three claims with a link to the proof that decides each one,
 * `LiveProof` runs one of those checks in the reader's browser, and `SectionCards` is the whole
 * navigation as a grid. The page's prose still comes from the markdown pipeline, rendered below all
 * of it by the same `PageArticle` every other page uses: the landing page keeps its content, the app
 * owns the arrangement.
 *
 * Its document is the colocated `+page.gql`. It selects the `index` page by literal slug (the route
 * has no parameter to coerce) and the site facts the hero reads.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed } from 'vue';
import type { Home$result } from '$flamme';

import ClaimCards from '../components/ClaimCards.vue';
import SolarOrrery from '../components/SolarOrrery.vue';
import ObservatoryBackdrop from '../components/ObservatoryBackdrop.vue';
import CompilerManifold from '../components/CompilerManifold.vue';
import LiveProof from '../components/LiveProof.vue';
import LivingPlateHero from '../components/LivingPlateHero.vue';
import PageArticle from '../components/PageArticle.vue';
import SectionCards from '../components/SectionCards.vue';

const { data } = usePageQuery<Home$result>();

const page = computed(() => data.value?.page ?? null);
const site = computed(() => data.value?.site ?? null);
</script>

<template>
  <div class="landing">
    <section class="hero" aria-labelledby="hero-title">
      <LivingPlateHero />
      <div class="copy">
        <p class="telemetry">Rust compiler <i /> Vue runtime</p>
        <img
          class="wordmark"
          src="/wordmark.svg"
          width="600"
          height="120"
          :alt="site?.name ?? 'Flamme'"
        />
        <h1 id="hero-title">A compiler-first GraphQL client for Vue.</h1>
        <p class="lede">
          Write queries beside your components. Flamme compiles them into typed artifacts and loads
          each route in one request.
        </p>
        <div class="actions">
          <a class="action primary" href="/getting-started"
            >Start here
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              aria-hidden="true"
            >
              <path d="M3 12h17m-7-7 7 7-7 7" /></svg
          ></a>
          <a class="action" href="/proofs"
            ><svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path d="m12 2 9 5v10l-9 5-9-5V7Z M8 12l3 3 5-6" /></svg
            >Every proof</a
          >
        </div>
      </div>
      <div class="horizon">
        <span aria-hidden="true">Flamme &nbsp; / &nbsp; Solar observatory</span>
        <a href="#compiler" aria-label="Explore the compiler"
          ><svg
            viewBox="0 0 32 32"
            width="32"
            height="32"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M16 4v21m-7-7 7 7 7-7" />
            <circle cx="16" cy="16" r="15" stroke-dasharray="1 4" /></svg
        ></a>
        <a href="#guides">Documentation &nbsp; ↘</a>
      </div>
    </section>
    <div class="exhibits">
      <ObservatoryBackdrop />
      <div class="gallery">
        <section class="exhibit" id="compiler">
          <p class="eyebrow">Fig. 01 &nbsp; / &nbsp; Compiler manifold</p>
          <h2>From document to <em>data.</em></h2>
          <p class="intro">Select an input or trace an output back to the lines that drive it.</p>
          <CompilerManifold />
        </section>
        <section class="exhibit" id="layers">
          <p class="eyebrow">Fig. 02 &nbsp; / &nbsp; Architecture</p>
          <h2>Inside the <em>stack.</em></h2>
          <SolarOrrery />
        </section>
        <section class="exhibit">
          <p class="eyebrow">Fig. 03 &nbsp; / &nbsp; Live proofs</p>
          <h2>Check the <em>claims.</em></h2>
          <ClaimCards />
          <LiveProof label="One composed request per navigation" check="composition-one-request" />
        </section>
        <section id="guides" class="exhibit">
          <p class="eyebrow">Fig. 04 &nbsp; / &nbsp; Documentation</p>
          <h2>Explore the <em>guides.</em></h2>
          <SectionCards v-if="site" :site="site" />
        </section>
        <section class="exhibit overview">
          <div class="overview-title">
            <p class="eyebrow">Overview</p>
            <h2>How Flamme <em>works.</em></h2>
            <a href="/architecture">See the architecture &nbsp; ↗</a>
          </div>
          <PageArticle v-if="page" :page="page" :outline="false" />
          <p v-else data-testid="home-missing">The landing page is missing from the content.</p>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero {
  --stage: clamp(40rem, 100svh - var(--topbar-height), 77rem);
  --art-height: calc(var(--stage) * 0.79);
  position: relative;
  isolation: isolate;
  min-height: var(--stage);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  background: radial-gradient(ellipse 62% 33% at 50% 65%, var(--wash), transparent);
  padding: calc(var(--art-height) * 0.64) 1rem max(5.4rem, calc(var(--stage) * 0.115));
}
@media (min-width: 60rem) and (max-height: 51rem) {
  .hero {
    --art-height: calc(var(--stage) * 0.74);
    padding-bottom: 4.7rem;
  }
  .hero .copy {
    gap: 0.62rem;
  }
  .hero .actions {
    margin-top: 0.5rem;
  }
  .hero .wordmark {
    width: min(41vw, 64svh);
    margin: -3vh 0;
  }
  .hero h1 {
    font-size: clamp(1.65rem, 2.4vw, 2.2rem);
  }
}
.hero::before {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse 70% 33% at 50% 100%, var(--wash), transparent);
  pointer-events: none;
}
.copy {
  position: relative;
  display: grid;
  justify-items: center;
  gap: clamp(0.7rem, 1.6vh, 1.3rem);
  width: 100%;
  animation: rise 1s cubic-bezier(0.16, 0.76, 0.22, 1) both;
}
@keyframes rise {
  from {
    transform: translateY(14px);
    filter: blur(6px);
    opacity: 0.1;
  }
}
.telemetry,
.horizon {
  font: 500 0.67rem/1.45 var(--mono);
  color: var(--metal);
  letter-spacing: 0.18em;
  text-transform: uppercase;
}
.telemetry {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 1rem;
  color: #ffe1a9;
  text-shadow:
    0 1px 4px #120800,
    0 0 10px #000;
}
.telemetry::before,
.telemetry::after {
  content: '';
  width: clamp(2rem, 6vw, 7rem);
  height: 1px;
  background: linear-gradient(to right, transparent, currentColor);
}
.telemetry::after {
  transform: scaleX(-1);
}
.telemetry i {
  width: 6px;
  height: 6px;
  transform: rotate(45deg);
  background: #fffbe6;
  box-shadow: 0 0 7px 2px #ffb300;
}
.copy::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: -15% 10% 20%;
  background: radial-gradient(ellipse closest-side, var(--bg), transparent);
  opacity: 0.58;
  pointer-events: none;
}
.wordmark {
  display: block;
  width: min(89vw, clamp(29rem, 44vw, 48rem), 77svh);
  height: auto;
  margin: max(-2vw, -3.5vh) 0;
  filter: drop-shadow(0 5px 14px #09030088);
}
.hero h1 {
  font-size: clamp(1.75rem, 2.5vw, 3rem);
  margin: 0;
  line-height: 1.15;
  letter-spacing: -0.041em;
  font-weight: 650;
}
.lede {
  color: var(--text-soft);
  margin: 0;
  max-width: 36rem;
  font-size: clamp(1rem, 1.18vw, 1.25rem);
  text-wrap: balance;
  line-height: 1.65;
}
.actions {
  display: flex;
  gap: 1rem;
  margin-top: 0.85rem;
  justify-content: center;
  flex-wrap: wrap;
}
.actions a {
  min-width: 10.2rem;
}
.actions a:not(.primary) svg {
  color: var(--metal);
}
.horizon {
  position: absolute;
  bottom: 1.35rem;
  left: 4vw;
  right: 4vw;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  font-size: 0.63rem;
  letter-spacing: 0.13em;
}
.horizon a {
  color: inherit;
  text-decoration: none;
}
.horizon a:hover {
  color: var(--accent);
}
.horizon span,
.horizon a:last-child {
  display: flex;
  align-items: center;
  gap: 1.2rem;
}
.horizon span::after,
.horizon a:last-child::before {
  content: '';
  height: 1px;
  flex: 1;
  background: linear-gradient(to right, var(--border-strong), transparent);
}
.horizon a:last-child::before {
  transform: rotate(180deg);
}
.horizon svg {
  animation: ignite 4s ease-in-out infinite;
}
html[data-theme='light'] .wordmark {
  filter: brightness(0.42) saturate(1.75) drop-shadow(0 1px 0 white);
}
html[data-theme='light'] .telemetry {
  color: #241505;
  text-shadow: 0 1px 5px #fff8e4;
}
.exhibits {
  position: relative;
  isolation: isolate;
  background: linear-gradient(transparent, var(--wash) 35%, transparent 85%);
}
.gallery {
  width: min(80rem, 90%);
  margin: auto;
}
.exhibit {
  position: relative;
  padding: clamp(4rem, 7vw, 7rem) 0;
  border-top: 1px solid var(--border);
}
.exhibit::before {
  content: '';
  position: absolute;
  top: -1px;
  left: 0;
  width: 8rem;
  height: 1px;
  background: var(--beam);
}
.exhibit h2 {
  font-size: clamp(2.1rem, 4vw, 4.1rem);
  letter-spacing: -0.058em;
  line-height: 1.15;
  font-weight: 650;
  margin: 0.75rem 0 2.5rem;
}
.exhibit em {
  color: var(--accent);
  font-style: normal;
}
.intro {
  margin: -1.5rem 0 2.5rem;
  color: var(--text-soft);
}
.overview-title {
  position: sticky;
  top: calc(var(--topbar-height) + 3rem);
}
.overview-title h2 {
  font-size: clamp(2.1rem, 3.4vw, 3.8rem);
  max-width: 10ch;
  margin-bottom: 1.5rem;
}
.overview-title a {
  text-decoration: none;
  font-weight: 700;
  font-size: 0.95rem;
}
.overview {
  display: grid;
  grid-template-columns: 1fr minmax(0, 46rem);
  align-items: start;
  gap: 2rem;
}
@media (max-width: 60rem) {
  .overview {
    grid-template-columns: 1fr;
  }
  .overview-title {
    position: static;
  }
  .hero {
    --art-height: calc(var(--stage) * 0.72);
  }
  .wordmark {
    margin: -1.5vw 0;
  }
}
@media (max-width: 45rem) {
  .hero {
    --stage: clamp(40rem, 100svh - var(--topbar-height), 63rem);
    --art-height: calc(var(--stage) * 0.665);
    padding-bottom: 5rem;
    padding-top: calc(var(--art-height) * 0.67);
  }
  .copy {
    gap: 1.1rem;
  }
  .wordmark {
    width: min(94vw, 28rem);
    margin: -2.4vw 0;
  }
  .telemetry {
    gap: 0.58rem;
    font-size: 0.59rem;
    letter-spacing: 0.14em;
  }
  .hero h1 {
    max-width: 19ch;
    font-size: clamp(1.67rem, 7.2vw, 2.1rem);
  }
  .lede {
    max-width: 25rem;
    font-size: 0.96rem;
  }
  .actions {
    gap: 0.65rem;
    width: 100%;
    margin-top: 0.35rem;
  }
  .actions a {
    font-size: 0.9rem;
    min-width: 0;
    padding: 0.78rem 1rem;
    gap: 0.6rem;
  }
  .horizon {
    bottom: 1rem;
  }
  .horizon span,
  .horizon a:last-child {
    font-size: 0;
    gap: 1rem;
  }
  .horizon a:last-child {
    visibility: hidden;
  }
  .horizon a:last-child::before {
    visibility: visible;
  }
}
@media (max-width: 45rem) and (max-height: 47rem) {
  .hero {
    --art-height: calc(var(--stage) * 0.61);
    padding-bottom: 4rem;
  }
  .copy {
    gap: 0.7rem;
  }
  .hero .horizon {
    bottom: 0.7rem;
  }
}
@media (max-width: 23rem) {
  .actions a {
    padding: 0.75rem 0.7rem;
  }
  .actions {
    gap: 0.5rem;
  }
  .telemetry {
    letter-spacing: 0.05em;
  }
}
</style>
