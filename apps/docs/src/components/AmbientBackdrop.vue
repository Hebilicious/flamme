<script setup vapor lang="ts">
const glints = [
  ['2.5%', '24%'],
  ['19%', '85%'],
  ['73%', '11%'],
  ['97.5%', '62%'],
] as const;
</script>

<template>
  <div class="ambient" aria-hidden="true">
    <svg width="100%" height="100%" fill="none">
      <defs>
        <linearGradient id="refraction" x2="1" y2=".25">
          <stop stop-color="var(--accent-bright)" />
          <stop offset=".4" stop-color="var(--metal)" />
          <stop offset=".6" stop-color="var(--sky)" />
          <stop offset="1" stop-color="var(--violet)" />
        </linearGradient>
        <g id="orbit" stroke="url(#refraction)" stroke-width=".75">
          <circle r="312" />
          <circle r="304" stroke-dasharray="1 8" stroke-width="3" />
          <ellipse rx="444" ry="138" transform="rotate(-34)" />
          <ellipse rx="386" ry="202" transform="rotate(24)" />
          <circle cx="312" r="4" fill="var(--accent)" />
        </g>
        <path
          id="prismatic-glint"
          fill="url(#refraction)"
          d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10"
        />
        <pattern id="embers" width="453" height="353" patternUnits="userSpaceOnUse">
          <g fill="var(--metal)">
            <circle cx="35" cy="77" r=".85" />
            <circle cx="66" cy="248" r="1.15" />
            <circle cx="89" cy="264" r=".6" />
            <circle cx="186" cy="42" r=".6" />
            <circle cx="304" cy="213" r=".85" />
            <circle cx="412" cy="139" r="1" />
          </g>
          <path
            stroke="var(--sky)"
            stroke-width="1.5"
            stroke-linecap="round"
            d="M136 179h.1M353 86h.1M258 298h.1M415 323h.1"
          />
          <path
            stroke="var(--accent-bright)"
            stroke-width="2"
            stroke-linecap="round"
            d="M27 307h.1M233 117h.1M387 244h.1"
          />
        </pattern>
      </defs>
      <g class="orbits">
        <use href="#orbit" x="-12%" y="71%" />
        <use href="#orbit" x="112%" y="27%" />
      </g>
      <g class="dust">
        <rect width="100%" height="100%" fill="url(#embers)" opacity=".65" />
        <use v-for="[x, y] in glints" :key="x" href="#prismatic-glint" :x="x" :y="y" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.ambient {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  overflow: hidden;
  background:
    radial-gradient(ellipse 52% 68% at -9% 74%, var(--wash), transparent),
    radial-gradient(
      ellipse 40% 65% at 103% 23%,
      color-mix(in srgb, var(--sky) 7%, transparent),
      transparent
    ),
    radial-gradient(
      ellipse 30% 55% at 98% 58%,
      color-mix(in srgb, var(--violet) 5%, transparent),
      transparent
    );
}
svg {
  mask-image: linear-gradient(90deg, #000, #0003 32% 68%, #000);
}
.orbits {
  opacity: 0.12;
}
.dust {
  opacity: 0.52;
}
@media (prefers-reduced-motion: no-preference) {
  .dust {
    animation: float 21s ease-in-out infinite alternate;
  }
  @keyframes float {
    to {
      transform: translateY(-1.25rem);
      opacity: 0.32;
    }
  }
}
</style>
