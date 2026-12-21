<script setup vapor lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{ readonly type: string; readonly size?: number }>(), {
  size: 24,
});
const kind = computed(() => props.type.toLowerCase());
</script>

<template>
  <svg
    class="type-emblem"
    :data-type="kind"
    :width="props.size"
    :height="props.size"
    viewBox="0 0 24 24"
    fill="none"
    fill-rule="evenodd"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="bevel"
    aria-hidden="true"
    focusable="false"
  >
    <g v-if="kind === 'fire'">
      <path d="M14 2C14 9 5 9 5 15a7.5 7.5 0 0 0 15-1l-1-4-3 3c1-5 0-8-2-11Z" />
      <path
        class="accent lift"
        fill="currentColor"
        stroke="none"
        d="M13 12c0 2.5-4 3.3-4 6a3.4 3.4 0 0 0 6.8 0c0-2-1-4-2.8-6Z"
      />
    </g>
    <g v-else-if="kind === 'water'">
      <path d="M12 2C10 5 4.5 10 4.5 14.5a7.5 7.5 0 0 0 15 0C19.5 10 14 5 12 2Z" />
      <path class="accent lift" d="M8 14q0 3 2.5 4" />
    </g>
    <g v-else-if="kind === 'electric'">
      <path fill="currentColor" d="M14 2 4 14h7l-2 8L20 9h-7Z" />
      <path class="accent echo" d="M14 2 4 14h7l-2 8L20 9h-7Z" />
    </g>
    <g v-else-if="kind === 'grass'" class="accent leaf">
      <path d="M5 18C2 8 10 7 20 3c0 10-1 19-15 15Zm-2 3L15 9" />
      <path v-if="props.size > 16" d="M10 14v-4" />
    </g>
    <g v-else-if="kind === 'ice'" class="accent turn">
      <path d="m12 8 4 4-4 4-4-4Z" />
      <path
        v-for="n in 6"
        :key="n"
        :transform="`rotate(${n * 60} 12 12)`"
        :d="props.size > 16 ? 'M12 2v6m-3-5 3 3 3-3' : 'M12 2v6'"
      />
    </g>
    <g v-else-if="kind === 'fighting'" class="accent punch">
      <path d="M3 11V7h4V5h4V3h4v2h4l2 8-4 4-1 4H7l-1-4Z" />
      <path d="m3 11 9-2 1 4-5 1m3-9v3m4-3v3" />
    </g>
    <g v-else-if="kind === 'poison'">
      <path
        stroke="none"
        fill="currentColor"
        d="M3 15a9 8 0 0 1 18 0v3h-3v4h-3v-4h-2v4h-2v-4H9v4H6v-4H3Zm3-2a2 2 0 1 0 4 0 2 2 0 1 0-4 0m8 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0"
      />
      <circle class="accent lift" cx="16" cy="4" r="2" fill="currentColor" stroke="none" />
    </g>
    <g v-else-if="kind === 'ground'">
      <path class="accent shift" fill="currentColor" d="M4 15 8 9h3l2-4h4l-5 10Z" />
      <path d="m16 15 3-5 2 5ZM2 19h20" />
    </g>
    <g v-else-if="kind === 'flying'" class="accent wing">
      <path d="M3 12 22 4q-1 6-9 8h4q-2 4-8 4h3l-7 4Z" />
      <path v-if="props.size > 16" d="m8 13 5-1" />
    </g>
    <g v-else-if="kind === 'psychic'">
      <path class="accent spiral" d="M21 10a9 9 0 1 0-9 11 7 7 0 1 0-7-7q1 4 6 3" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
    </g>
    <g v-else-if="kind === 'bug'">
      <path d="M8 8a4 4 0 0 1 8 0ZM6 2l3 3m9-3-3 3" />
      <g fill="currentColor" stroke="none">
        <path class="accent cover" d="M11 10C1 8 1 21 11 22Z" />
        <path class="accent cover right" d="M13 10c10-2 10 11 0 12Z" />
      </g>
    </g>
    <g v-else-if="kind === 'rock'">
      <path d="m9 3 9 2 4 11-9 5L2 16ZM2 16l10-5 6-6m-6 6 1 10" />
      <path class="accent flash" fill="currentColor" stroke="none" d="m12 11 6-6 4 11-9 5Z" />
    </g>
    <g v-else-if="kind === 'ghost'">
      <path
        fill="currentColor"
        stroke="none"
        d="M4 16v-5a8 8 0 1 1 16 0v5ZM7 9l4 2v2l-4-1Zm10 0-4 2v2l4-1Z"
      />
      <path
        class="accent lift"
        fill="currentColor"
        stroke="none"
        d="M4 15h16q0 3 2 6-4 1-6-2-4 5-7 0-3 4-7 2 2-3 2-6"
      />
    </g>
    <g v-else-if="kind === 'dragon'">
      <path
        fill="currentColor"
        stroke="none"
        d="M2 3l8 2-1-3 7 3 2 4 4 2-1 4-8-3q-6 3-3 6 2 2 6-1-1 5-7 5-8-1-5-10L2 8l6 1Zm10 4 2 3h3l-2-3Z"
      />
      <path class="accent jaw" d="m13 15 6 3" />
    </g>
    <g v-else-if="kind === 'dark'" fill="currentColor" stroke="none">
      <path d="M17 3.4A10 10 0 1 0 22 14a8.5 8.5 0 1 1-5-10.6Z" />
      <circle class="accent shift" cx="16" cy="9" r="2.5" />
    </g>
    <g v-else-if="kind === 'steel'" class="accent turn">
      <path d="M12 2 21 7v10l-9 5-9-5V7Zm-4 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0Z" />
      <path v-if="props.size > 16" d="M17 2l4 2" />
    </g>
    <g v-else-if="kind === 'fairy'" fill="currentColor" stroke="none">
      <path class="accent bloom" d="M12 1q2 8 9 11-7 3-9 11-2-8-9-11 7-3 9-11Zm0 7-3 4 3 4 3-4Z" />
      <circle cx="4" cy="6" r="1.8" />
      <circle cx="20" cy="18" r="1.8" />
    </g>
    <g v-else>
      <path d="M20 12a8 8 0 1 1-4-7" />
      <circle class="accent bloom" cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    </g>
  </svg>
</template>

<style scoped>
.type-emblem {
  display: inline-block;
  flex: none;
  vertical-align: middle;
}
.accent {
  transform-origin: 12px 12px;
  --mid: scale(1.2);
}
.lift {
  --mid: translateY(-2px);
}
.echo {
  --mid: translateX(2px);
  --light: 0;
}
.leaf,
.wing {
  transform-origin: 4px 19px;
  --mid: rotate(-9deg);
}
.turn {
  --mid: rotate(30deg);
}
.punch {
  --mid: translateX(2px);
}
.shift {
  --mid: translateX(-2px);
}
.spiral {
  --mid: rotate(24deg);
}
.cover {
  transform-origin: 12px 10px;
  --mid: rotate(8deg);
}
.right {
  --mid: rotate(-8deg);
}
.flash {
  --mid: none;
  --light: 0.2;
}
.jaw {
  transform-origin: 13px 15px;
  --mid: rotate(8deg);
}
[data-type='fairy'] .bloom {
  --mid: scale(1.12);
}
:is(button:focus-visible, button:active) .accent {
  animation: accent 180ms var(--snap);
}
@keyframes accent {
  50% {
    transform: var(--mid);
    opacity: var(--light, 1);
  }
}
</style>
