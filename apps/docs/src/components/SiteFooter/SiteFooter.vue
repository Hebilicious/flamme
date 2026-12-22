<script setup vapor lang="ts">
/**
 * The footer: the site's name and repository link, from its own fragment.
 *
 * The sync badge beside it is the local-first story on every page: it reads the store's status
 * (`useSyncStatus` from `@flamme-graphql/vue`), so a queued write or a lost connection is visible without the
 * reader opening a developer tool.
 */
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';

import SiteFooter from './SiteFooter.gql';
import SyncBadge from '../SyncBadge.vue';

const props = defineProps({
  site: fragmentProp(SiteFooter),
});

const { data } = useFragment(() => props.site, SiteFooter);

const footer = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const name = value.name;
  const repo = value.repo;
  if (isPending(name) || isPending(repo)) return null;
  return { name, repo };
});
</script>

<template>
  <footer class="footer">
    <div class="horizon" aria-hidden="true">
      <svg viewBox="-470 0 2380 284" fill="none" preserveAspectRatio="xMidYMid slice">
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
          <radialGradient id="dawn">
            <stop stop-color="#fff0bd" stop-opacity=".7" />
            <stop offset=".24" stop-color="#ff9d29" stop-opacity=".26" />
            <stop offset=".54" stop-color="#fc6908" stop-opacity=".09" />
            <stop offset="1" stop-color="#ffac2a" stop-opacity="0" />
          </radialGradient>
        </defs>
        <ellipse class="corona" cx="720" cy="145" rx="490" ry="140" fill="url(#dawn)" />
        <g stroke="url(#horizon-light)">
          <path d="M-470 255Q720 -8 1910 255M-470 270Q720 6 1910 270" opacity=".36" />
          <path
            d="M-470 262Q720 -4 1910 262"
            stroke-dasharray="1 8"
            stroke-width="5"
            opacity=".4"
          />
          <path d="M-470 276Q720 12 1910 276" stroke-width="1.5" />
          <path d="M-470 276Q720 12 1910 276" stroke-width="3" pathLength="100" class="drift" />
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
        <SyncBadge />
      </div>
      <nav aria-label="Footer">
        <a href="/errors">Errors</a>
        <a href="/editor-setup">Editor setup</a>
        <a href="/limitations">Limitations</a>
        <a href="/llms.txt">llms.txt</a>
        <a :href="footer?.repo" rel="noreferrer">Repository ↗</a>
        <a href="#app">Back to top ↑</a>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.footer {
  position: relative;
  margin-top: auto;
  padding-bottom: clamp(1.5rem, 3vw, 3rem);
}
.footer::before {
  content: '';
  position: absolute;
  pointer-events: none;
  z-index: -1;
  inset: -16rem 0 0;
  background:
    radial-gradient(ellipse 52% 66% at 47% 70%, var(--wash), transparent),
    radial-gradient(
      ellipse 34% 60% at 63% 76%,
      color-mix(in srgb, var(--violet) 6%, transparent),
      transparent
    ),
    radial-gradient(ellipse 50% 100% at 50% 100%, var(--wash), transparent);
}
.horizon {
  position: relative;
  width: min(100%, 82rem);
  margin: 0 auto;
  height: clamp(7.5rem, 11vw, 10rem);
  mask-image: linear-gradient(0deg, transparent, #000 23%);
}
.horizon svg {
  width: 100%;
  height: 100%;
  mask-image: linear-gradient(90deg, transparent, #000 15% 85%, transparent);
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
.signature {
  display: flex;
  align-items: center;
  gap: clamp(1.25rem, 2.5vw, 2.5rem);
}
.row {
  width: min(83rem, 88%);
  justify-content: space-between;
  margin: 0.6rem auto 0;
}
.wordmark {
  width: 10rem;
}
nav {
  display: grid;
  grid-template-rows: repeat(2, auto);
  grid-auto-flow: column;
  column-gap: clamp(2rem, 5vw, 5rem);
}
nav a {
  width: fit-content;
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 600;
  text-decoration: none;
  padding: 0.28rem 0;
  background: var(--beam) left bottom / 0 1px no-repeat;
  transition:
    color 0.24s,
    background-size 0.35s;
}
nav a:is(:hover, :focus-visible) {
  color: var(--accent);
  background-size: 100% 1px;
}
@media (max-width: 65rem) {
  .signature {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.6rem;
  }
}
@media (max-width: 46rem) {
  .row {
    flex-direction: column;
  }
  .signature {
    align-items: center;
  }
  nav {
    width: 100%;
    column-gap: 0.6rem;
    justify-content: space-between;
  }
  nav a {
    font-size: 0.8rem;
  }
}
@media (max-width: 23rem) {
  nav {
    grid-template-rows: repeat(3, auto);
    justify-content: space-evenly;
  }
}
</style>
