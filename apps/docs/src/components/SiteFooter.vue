<script setup lang="ts">
/**
 * The footer: the site's name, its description and the repository link, from its own fragment.
 *
 * The sync badge beside it is the local-first story on every page: it reads the store's status
 * (`useSyncStatus` from `@flamme-graphql/vue`), so a queued write or a lost connection is visible without the
 * reader opening a developer tool.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';
import { graphql } from '$flamme';
import type { SiteFooter$key } from '$flamme';

import SyncBadge from './SyncBadge.vue';

const props = defineProps<{
  readonly site: SiteFooter$key;
}>();

const siteFooter = graphql(`
  fragment SiteFooter on Site {
    name
    description
    repo
  }
`);

const { data } = useFragment(() => props.site, siteFooter);

const footer = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const name = value.name;
  const repo = value.repo;
  const description = value.description;
  if (isPending(name) || isPending(repo) || isPending(description)) return null;
  return { name, repo, description };
});
</script>

<template>
  <footer class="footer">
    <div class="horizon" aria-hidden="true">
      <svg viewBox="0 0 1440 284" fill="none" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="horizon-light">
            <stop stop-color="var(--metal)" stop-opacity="0" />
            <stop offset=".22" stop-color="var(--metal)" />
            <stop offset=".38" stop-color="var(--accent)" />
            <stop offset=".48" stop-color="#ffe4b2" />
            <stop offset=".52" stop-color="var(--sky)" />
            <stop offset=".58" stop-color="var(--violet)" />
            <stop offset=".72" stop-color="var(--metal)" />
            <stop offset="1" stop-color="var(--metal)" stop-opacity="0" />
          </linearGradient>
          <radialGradient id="dawn" cy="1">
            <stop stop-color="#fff0bd" stop-opacity=".7" />
            <stop offset=".24" stop-color="#ff9d29" stop-opacity=".26" />
            <stop offset=".54" stop-color="#fc6908" stop-opacity=".09" />
            <stop offset="1" stop-color="#ffac2a" stop-opacity="0" />
          </radialGradient>
        </defs>
        <ellipse class="corona" cx="720" cy="165" rx="490" ry="158" fill="url(#dawn)" />
        <g stroke="url(#horizon-light)">
          <path d="M0 241Q720 6 1440 241M0 268Q720 8 1440 268" opacity=".36" />
          <path d="M0 252Q720 6 1440 252" stroke-dasharray="1 8" stroke-width="5" opacity=".4" />
          <path d="M0 276Q720 12 1440 276" stroke-width="1.5" />
          <path d="M0 276Q720 12 1440 276" stroke-width="3" pathLength="100" class="drift" />
          <path d="M140 145H1300" opacity=".5" />
          <circle cx="720" cy="145" r="82" opacity=".3" />
          <circle
            cx="720"
            cy="145"
            r="72"
            stroke-width="5"
            stroke-dasharray="1 5"
            class="azimuth"
          />
          <ellipse cx="720" cy="145" rx="185" ry="39" transform="rotate(-16 720 145)" />
          <ellipse
            cx="720"
            cy="145"
            rx="212"
            ry="51"
            transform="rotate(12 720 145)"
            opacity=".38"
          />
        </g>
        <g fill="var(--metal)">
          <circle cx="543" cy="194" r="3" />
          <circle cx="836" cy="83" r="3" />
          <path d="m387 138 3 5 5 2-5 2-3 5-3-5-5-2 5-2zm666 0 3 5 5 2-5 2-3 5-3-5-5-2 5-2z" />
        </g>
        <circle cx="720" cy="145" r="57" fill="var(--bg)" stroke="var(--metal)" />
        <circle cx="720" cy="145" r="50" fill="var(--wash)" stroke="var(--border-strong)" />
      </svg>
      <img src="/mark.svg" alt="" width="78" height="78" />
    </div>
    <div class="row">
      <div class="signature">
        <a class="wordmark" href="/" :aria-label="footer?.name ?? 'Flamme'" />
        <p>{{ footer?.description }}</p>
        <SyncBadge />
      </div>
      <nav aria-label="Footer">
        <div>
          <p class="eyebrow">Learn</p>
          <a href="/getting-started">Getting started</a><a href="/architecture">Architecture</a
          ><a href="/tutorial-pokedex">Tutorial</a>
        </div>
        <div>
          <p class="eyebrow">Reference</p>
          <a href="/api-reference">API reference</a><a href="/proofs">Proofs</a
          ><a href="/client-benchmarks">Benchmarks</a>
        </div>
        <div>
          <p class="eyebrow">Project</p>
          <a :href="footer?.repo" rel="noreferrer">Repository ↗</a
          ><a href="/limitations">Limitations</a><a href="#app">Back to top ↑</a>
        </div>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.footer {
  background: radial-gradient(ellipse 65% 60% at 50% 25%, var(--wash), transparent), var(--bg);
  padding-bottom: clamp(3rem, 6vw, 6rem);
}
.horizon {
  height: clamp(12rem, 19vw, 23rem);
  position: relative;
  mask-image: linear-gradient(0deg, transparent, #000 23%);
}
.horizon svg {
  width: 100%;
  height: 100%;
}
.horizon img {
  position: absolute;
  top: 51%;
  left: 50%;
  height: 27%;
  width: auto;
  transform: translate(-50%, -50%);
  filter: drop-shadow(0 0 15px #ff9f2955);
}
.drift {
  stroke-dasharray: 5 105;
  animation: sunrise 16s linear infinite;
  filter: drop-shadow(0 0 6px var(--accent));
}
@keyframes sunrise {
  to {
    stroke-dashoffset: -110;
  }
}
.azimuth {
  transform-origin: 720px 145px;
  animation: spin 75s linear infinite;
}
.corona {
  animation: glow 7s ease-in-out alternate infinite;
}
@keyframes glow {
  from {
    opacity: 0.55;
  }
  to {
    opacity: 1;
  }
}
.row,
nav {
  display: flex;
  gap: 2rem;
  justify-content: space-between;
}
.row {
  width: min(80rem, 88%);
  margin: auto;
}
.signature {
  max-width: 24rem;
}
.wordmark {
  width: min(15rem, 95%);
  margin: -0.6rem 0 0 -0.86rem;
}
.signature p {
  font-size: 0.92rem;
  line-height: 1.7;
  margin: 0.9rem 0 1.35rem;
  color: var(--text-soft);
}
nav {
  width: 53%;
  flex-wrap: wrap;
}
nav a {
  width: fit-content;
  display: block;
  color: var(--text-soft);
  font-size: 0.95rem;
  text-decoration: none;
  padding: 0.36rem 0;
  background: var(--beam) left bottom / 0 1px no-repeat;
  transition:
    color 0.24s,
    translate 0.26s,
    background-size 0.35s;
}
nav a:hover {
  color: var(--text-strong);
  translate: 3px;
  background-size: 100% 1px;
}
.eyebrow {
  margin-bottom: 0.9rem;
}
.eyebrow::before {
  width: 1rem;
}
@media (max-width: 62rem) {
  .row {
    flex-direction: column;
  }
  nav {
    width: 100%;
    gap: 1.5rem 1rem;
  }
}
@media (max-width: 32rem) {
  .eyebrow::before {
    display: none;
  }
  nav a {
    font-size: 0.81rem;
  }
}
</style>
