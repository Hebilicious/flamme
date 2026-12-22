<script setup vapor lang="ts">
export type InstrumentIconName =
  | 'profile'
  | 'field'
  | 'evolution'
  | 'dex'
  | 'species'
  | 'chevron-down'
  | 'physical'
  | 'special'
  | 'status'
  | 'reticle'
  | 'shiny'
  | 'cube3d'
  | 'audio'
  | 'search'
  | 'grid'
  | 'table'
  | 'filter'
  | 'sort'
  | 'items'
  | 'party'
  | 'sun'
  | 'moon'
  | 'play'
  | 'pause'
  | 'turntable'
  | 'wireframe'
  | 'reset'
  | 'download'
  | 'expand'
  | 'types'
  | 'moves'
  | 'abilities'
  | 'telemetry'
  | 'random'
  | 'star'
  | 'close'
  | 'chevron-left'
  | 'chevron-right'
  | 'tools'
  | 'check'
  | 'plus'
  | 'arrow-up'
  | 'arrow-down';

const props = withDefaults(
  defineProps<{
    readonly name: InstrumentIconName;
    readonly size?: number;
    readonly filled?: boolean;
    readonly amplitude?: number;
  }>(),
  { size: 24, filled: false, amplitude: 1 },
);

const lines = {
  profile: 'M3 20h18M5 16v-5h3v5zm6 0V4h3v12zm6 0V8h3v8z',
  field: 'm2 5 7-2 6 2 7-2v16l-7 2-6-2-7 2Zm7-2v16m6-14v16',
  evolution:
    'M6 12h4l4-6h3m-7 6 4 6h3M6 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm16-6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm0 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  dex: 'M5 3h13l2 2v16H5ZM3 8h4m-4 8h4m3-9h6v5h-6zM10 16h2m3 0h1',
  species:
    'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h6.5m7 0H22M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
  'chevron-down': 'm6 9 6 6 6-6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  grid: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  table: 'M3 4h18v16H3Zm0 5h18M3 15h18M9 4v16',
  filter: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11M9 4v4m8 2v4m-9 2v4',
  sort: 'M7 20V4L3 8m4-4 4 4m6-4v16l-4-4m4 4 4-4',
  items: 'M9 6V3h6v3M5 11V9q0-3 3-3h8q3 0 3 3v2M4 11h16v10H4zm4 4h8m-4 0v2M2 14v5m20-5v5',
  party:
    'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-6 10a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm12 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM8 7h8M2 17h8m4 0h8',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5',
  moon: 'M20.8 14.1A9 9 0 0 1 9.9 3.2a9 9 0 1 0 10.9 10.9Z',
  play: 'M7 4v16l13-8Z',
  pause: 'M8 5v14m8-14v14',
  turntable: 'M7 7C4 8 2 10 2 12c0 3 4.5 5.5 10 5.5S22 15 22 12c0-2-2-4-5-5M9 14l3 3.5L9 21M12 3v7',
  wireframe: 'M12 2 3 7v10l9 5 9-5V7Zm0 0v10m-9-5 9 5 9-5m-9 5v10m-9-5 9-5 9 5',
  reset: 'M4 11a8 8 0 1 1 2 6M4 5v6h6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  expand: 'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6',
  types: 'm12 2 4 6-4 6-4-6Zm-6 9 4 6-4 5-4-5Zm12 0 4 6-4 5-4-5Z',
  moves: 'M6 15 19 2h3v4L9 18ZM4 13l7 7m-5-2-4 4M3 7h4M3 3h8',
  abilities: 'm12 2 9 4v6q0 6-9 10-9-4-9-10V6Zm0 5 4 5-4 5-4-5Z',
  telemetry: 'M2 13h4l3-9 5 16 3-10 2 3h3',
  star: 'm12 2 3 6.3 7 1-5 5 .95 7L12 18l-6 3.3 1-7-5-5 7-1Z',
  close: 'M5 5l14 14M5 19 19 5',
  'chevron-left': 'm15 5-7 7 7 7',
  'chevron-right': 'm9 5 7 7-7 7',
  tools:
    'M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  plus: 'M12 5v14M5 12h14',
  check: 'm4 12 5 5L20 6',
  'arrow-up': 'M12 20V4m-7 7 7-7 7 7',
  'arrow-down': 'M12 4v16m-7-7 7 7 7-7',
};
</script>

<template>
  <svg
    class="instrument"
    :width="props.size"
    :height="props.size"
    viewBox="0 0 24 24"
    :fill="props.filled ? 'currentColor' : 'none'"
    fill-rule="evenodd"
    stroke="currentColor"
    stroke-width="2"
    stroke-linejoin="bevel"
    stroke-linecap="round"
    focusable="false"
    aria-hidden="true"
  >
    <g v-if="props.name === 'reticle'">
      <path d="M4 10a8.25 8.25 0 0 1 16 0M4 14a8.25 8.25 0 0 0 16 0M4 12h5m6 0h5" />
      <circle cx="12" cy="12" r="3" />
      <path class="motion sight" d="M2 6V2h4M18 2h4v4M2 18v4h4m12 0h4v-4" />
    </g>
    <g v-else-if="props.name === 'shiny'" fill="currentColor" stroke="none">
      <path class="motion" d="M10 3q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10Z" />
      <path class="motion second" d="m18 1 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" />
      <path class="motion third" d="m20 14 1 2 2 1-2 1-1 3-1-3-2-1 2-1Z" />
    </g>
    <g v-else-if="props.name === 'cube3d'">
      <path class="motion lift" d="m12 2 7 4v7l-7 4-7-4V6Zm-7 4 7 4 7-4m-7 4v7" />
      <path class="motion shadow" d="M4 16q-6 5 6 6m10-6q6 5-6 6" />
    </g>
    <g v-else-if="props.name === 'random'" transform="rotate(-12 12 12)">
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
      <path stroke-width="3" d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01" />
    </g>
    <g
      v-else-if="props.name === 'audio'"
      :style="{ transform: `scaleY(${props.amplitude})`, transformOrigin: '12px 12px' }"
    >
      <path d="M4 10v4m4-7v10m4-14v18m4-13v8m4-6v4" />
    </g>
    <g v-else-if="props.name === 'physical'" class="motion impact">
      <path d="m4 5 7 4 3-7 2 6 6-1-4 6 4 4-7-1-3 6-3-6-7 1 5-5Z" />
      <path d="M2 9h2m-1 3h1" />
    </g>
    <g v-else-if="props.name === 'special'">
      <g class="motion orbit">
        <ellipse cx="12" cy="12" rx="11" ry="4.5" transform="rotate(-42 12 12)" />
        <ellipse cx="12" cy="12" rx="11" ry="4.5" transform="rotate(42 12 12)" />
      </g>
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
    </g>
    <g v-else-if="props.name === 'status'">
      <ellipse cx="10" cy="5" rx="7" ry="2.5" />
      <ellipse class="motion lift" cx="14" cy="12" rx="7" ry="2.5" />
      <ellipse cx="10" cy="19" rx="7" ry="2.5" />
    </g>
    <path v-else :d="lines[props.name]" />
  </svg>
</template>

<style scoped>
.instrument {
  flex: none;
  vertical-align: middle;
}
.motion {
  transform-origin: 12px 12px;
  --accent: scale(1.16);
}
.sight {
  --accent: scale(0.8);
  --duration: 140ms;
}
.second {
  --delay: 40ms;
  transform-origin: 18px 5px;
}
.third {
  --delay: 80ms;
  transform-origin: 20px 17px;
}
.lift {
  --accent: translateY(-2px);
}
.shadow {
  --accent: scaleX(0.85);
}
.impact {
  --accent: scaleX(0.88);
}
.orbit {
  --accent: rotate(25deg);
}
:is(button, a):is(:focus-visible, :active) .motion {
  animation: press var(--duration, 180ms) var(--snap) var(--delay, 0ms);
}
@keyframes press {
  50% {
    transform: var(--accent);
  }
}
</style>
