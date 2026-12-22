<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { statColumns } from '../dex-query.js';
import { statValue } from '../dex-index.js';

const props = defineProps<{
  readonly stats: unknown;
  readonly active?: string | undefined;
  readonly interactive?: boolean;
}>();
const emit = defineEmits<{ select: [field: string] }>();
const hovered = ref('');
const rim = 180;
function point(index: number, radius: number) {
  const angle = (index * Math.PI) / 3;
  return { x: 128 + radius * Math.sin(angle), y: 128 - radius * Math.cos(angle) };
}
function vertices(points: readonly { x: number; y: number }[]): string {
  return points.map(({ x, y }) => x + ',' + y).join(' ');
}
const rings = [22, 44, 66, 88].map((r) => vertices(statColumns.map((_, i) => point(i, r))));
const axes = computed(() =>
  statColumns.map(({ field, label }, i) => {
    const value = statValue(props.stats, field) ?? 0;
    const { x, y } = point(i, (88 * Math.min(value, rim)) / rim);
    return {
      field,
      label,
      value,
      end: point(i, 88),
      labelAt: point(i, 108),
      x,
      y,
    };
  }),
);
function highlight(field: string) {
  hovered.value = field;
  emit('select', field);
}
</script>

<template>
  <svg
    class="stat-radar"
    viewBox="0 0 256 256"
    width="256"
    height="256"
    :role="props.interactive ? 'group' : 'img'"
    :aria-label="'Base stats · ' + axes.map((a) => a.label + ' ' + a.value).join(', ')"
  >
    <g class="grid">
      <polygon v-for="ring in rings" :key="ring" :points="ring" />
      <line
        v-for="axis in axes"
        :key="axis.field"
        x1="128"
        y1="128"
        :x2="axis.end.x"
        :y2="axis.end.y"
      />
    </g>
    <polygon :points="vertices(axes)" class="profile" />
    <g
      v-for="axis in axes"
      :key="axis.field"
      :class="{ selected: (props.active ?? hovered) === axis.field }"
      :role="props.interactive ? 'button' : undefined"
      :tabindex="props.interactive ? 0 : undefined"
      :aria-label="axis.field + ' ' + axis.value"
      @pointerenter="highlight(axis.field)"
      @focus="highlight(axis.field)"
      @click="highlight(axis.field)"
      @keydown.enter.prevent="highlight(axis.field)"
      @keydown.space.prevent="highlight(axis.field)"
    >
      <circle :cx="axis.x" :cy="axis.y" r="4" class="node" />
      <circle :cx="axis.x" :cy="axis.y" r="11" fill="transparent" />
      <text :x="axis.labelAt.x" :y="axis.labelAt.y - 2" text-anchor="middle">
        {{ axis.label }}<tspan :x="axis.labelAt.x" dy="1.08em">{{ axis.value }}</tspan>
      </text>
    </g>
  </svg>
</template>

<style scoped>
.stat-radar {
  display: block;
  margin: auto;
  overflow: visible;
  height: auto;
  color: var(--type-fg);
  background: radial-gradient(
    circle closest-side,
    color-mix(in srgb, var(--type-color) 32%, transparent),
    color-mix(in srgb, var(--type-color) 12%, transparent) 62%,
    transparent 84%
  );
}
.grid {
  stroke: var(--rule);
  fill: none;
  opacity: 0.5;
}
.grid polygon:nth-child(odd) {
  stroke-dasharray: 3 3;
}
.profile {
  fill: currentColor;
  fill-opacity: 0.2;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
}
.node {
  fill: currentColor;
  stroke: var(--panel);
  stroke-width: 1.5;
}
text {
  font: 600 12px var(--digits);
  fill: var(--muted);
}
tspan {
  fill: var(--ink);
  font-size: 14px;
}
.selected text,
.selected tspan {
  fill: currentColor;
}
.selected .node {
  stroke: currentColor;
  stroke-width: 4;
  fill: var(--panel);
}
g[role='button'] {
  cursor: pointer;
  transform-origin: center;
  transform-box: fill-box;
  transition: transform 120ms var(--snap);
}
g[role='button']:active {
  transform: scale(0.97);
}
</style>
