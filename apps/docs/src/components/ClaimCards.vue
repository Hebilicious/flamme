<script setup lang="ts">
import { CLAIMS, claimHref } from '../landing.js';

function light(event: PointerEvent) {
  const plate = event.currentTarget;
  if (!(plate instanceof HTMLElement) || matchMedia('(prefers-reduced-motion: reduce)').matches)
    return;
  const rect = plate.getBoundingClientRect();
  plate.style.setProperty('--mx', event.clientX - rect.left + 'px');
  plate.style.setProperty('--my', event.clientY - rect.top + 'px');
}
</script>
<template>
  <ul class="claims" data-testid="landing-claims">
    <li
      v-for="(claim, i) in CLAIMS"
      :key="claim.proof"
      class="claim instrument"
      @pointermove="light"
    >
      <svg viewBox="0 0 110 80" fill="none" width="110" height="80" aria-hidden="true">
        <g transform="translate(49 40)" stroke="currentColor">
          <circle r="35" stroke-dasharray="1 4" class="rim" />
          <circle r="29" opacity=".4" />
          <g v-if="i === 0">
            <path
              d="M-31-16c24 0 13 16 31 16h34M-31 16c24 0 13-16 31-16M25-7l9 7-9 7"
              stroke-width="2"
            />
            <circle v-for="y in [-16, 16]" :key="y" cx="-31" :cy="y" r="3" fill="currentColor" />
          </g>
          <g v-else-if="i === 1">
            <path
              v-for="y in [13, 0, -13]"
              :key="y"
              :transform="`translate(0 ${y})`"
              d="M-27 0 0-11 27 0 0 11Z"
              fill="var(--bg-raised)"
              stroke-width="1.6"
            />
            <ellipse rx="40" ry="9" transform="rotate(-18)" stroke-dasharray="7 2" />
          </g>
          <path v-else d="m-12-13-14 13 14 13M12-13 26 0 12 13M6-21-6 21" stroke-width="2" />
          <circle r="3.5" stroke="none" fill="var(--accent-bright)" class="spark" />
        </g>
      </svg>
      <h3>{{ claim.title }}</h3>
      <p>{{ claim.detail }}</p>
      <a :href="claimHref(claim)">View proof <span aria-hidden="true">↗</span></a>
    </li>
  </ul>
</template>
<style scoped>
.claims {
  list-style: none;
  display: grid;
  padding: 0;
  margin: 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1.25rem;
}
.claim {
  position: relative;
  padding: clamp(1.25rem, 2vw, 2rem);
  display: flex;
  flex-direction: column;
  isolation: isolate;
}
.claim::before {
  content: '';
  position: absolute;
  inset: -1px;
  pointer-events: none;
  z-index: -1;
  border-radius: inherit;
  opacity: 0;
  background: radial-gradient(14rem circle at var(--mx) var(--my), #ffb30024, transparent);
  transition: opacity 0.3s;
}
.claim::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  pointer-events: none;
  background: radial-gradient(
    12rem circle at var(--mx) var(--my),
    #fffbe6,
    var(--accent-bright) 25%,
    transparent
  );
  padding: 1px;
  mask:
    linear-gradient(black 0 0) content-box,
    linear-gradient(black 0 0);
  mask-composite: exclude;
  opacity: 0;
}
.claim:hover::before,
.claim:hover::after {
  opacity: 1;
}
.claim:hover {
  border-color: var(--border-strong);
}
svg {
  color: var(--metal);
  margin-left: -0.75rem;
}
.rim {
  animation: spin 30s linear infinite;
}
.spark {
  animation: ignite 3s ease infinite;
}
h3 {
  margin: 1.25rem 0 0.75rem;
  font-size: 1.4rem;
  line-height: 1.3;
  letter-spacing: -0.038em;
}
p {
  margin: 0 0 2rem;
  font-size: 0.95rem;
  color: var(--text-soft);
}
a {
  margin-top: auto;
  display: flex;
  justify-content: space-between;
  text-decoration: none;
  font-size: 0.9rem;
  font-weight: 700;
  padding-top: 1rem;
  border-top: 1px solid var(--border);
}
a::before {
  content: '';
  position: absolute;
  inset: 0;
}
@media (max-width: 54rem) {
  .claims {
    grid-template-columns: 1fr;
  }
}
</style>
