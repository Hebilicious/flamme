<script setup vapor lang="ts">
import { computed, shallowRef, useId } from 'vue';
import run from '../benchmarks-data.json';

const id = useId();
const groups = [...new Set(run.workloads.map((metric) => metric.group))].map((name) => ({
  name,
  metrics: run.workloads.filter((metric) => metric.group === name),
}));
const workload = shallowRef(run.workloads[0]!);
const group = computed(() => groups.find(({ name }) => name === workload.value.group)!);
const results = computed(() => {
  const { rows, digits, hasRange } = workload.value;
  if (rows.length === 0) return [];
  const scale = Math.max(...rows.map((row) => row.high)) || 1;
  const fastest = rows[0]!.median || 1;
  return rows.map((row) => ({
    stack: run.stacks.find((stack) => stack.id === row.id)!,
    median: row.median.toFixed(digits),
    detail: hasRange
      ? `${row.low.toFixed(digits)}–${row.high.toFixed(digits)}`
      : 'detail' in row
        ? row.detail
        : undefined,
    factor: (row.median / fastest).toFixed(row.median === fastest ? 1 : 2),
    width: `${(100 * row.median) / scale}%`,
    start: `${(100 * row.low) / scale}%`,
    range: `${(100 * (row.high - row.low)) / scale}%`,
  }));
});

function navigate(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = buttons.findIndex((button) => button === event.target);
  const offset = event.key === 'ArrowRight' ? 1 : -1;
  const next = buttons[(index + offset + buttons.length) % buttons.length]!;
  event.preventDefault();
  next.focus();
  next.click();
}

function positionFallback(button: HTMLButtonElement, tooltip: HTMLElement) {
  if (typeof CSS !== 'undefined' && CSS.supports('position-anchor: auto')) return;
  const rect = button.getBoundingClientRect();
  const margin = 12;
  const top = Math.min(window.innerHeight - tooltip.offsetHeight - margin, rect.bottom + 8);
  const left = Math.min(
    window.innerWidth - tooltip.offsetWidth - margin,
    Math.max(margin, rect.left),
  );
  tooltip.style.margin = '0';
  tooltip.style.top = `${Math.max(margin, top)}px`;
  tooltip.style.left = `${left}px`;
}

function showVersions(event: PointerEvent | FocusEvent) {
  const button = event.currentTarget;
  if (!(button instanceof HTMLButtonElement)) return;
  if ('pointerType' in event) {
    if (event.pointerType === 'touch') return;
  } else if (!button.matches(':focus-visible') && matchMedia('(hover: none)').matches) return;
  const tooltip = button.popoverTargetElement;
  if (tooltip instanceof HTMLElement) {
    tooltip.showPopover({ source: button });
    positionFallback(button, tooltip);
  }
}

function onComboClick(event: MouseEvent) {
  const button = event.currentTarget;
  if (!(button instanceof HTMLButtonElement)) return;
  const tooltip = button.popoverTargetElement;
  if (!(tooltip instanceof HTMLElement)) return;
  if (!matchMedia('(hover: none)').matches && event.detail > 0) {
    tooltip.showPopover({ source: button });
    positionFallback(button, tooltip);
    return;
  }
  if (tooltip.matches(':popover-open')) {
    positionFallback(button, tooltip);
  }
}

function hideVersions(event: PointerEvent | FocusEvent) {
  if ('pointerType' in event && event.pointerType === 'touch') return;
  if (!(event.currentTarget instanceof HTMLElement)) return;
  event.currentTarget.querySelector<HTMLElement>('[popover]')?.hidePopover();
}
</script>

<template>
  <section class="explorer instrument" aria-label="Compare client benchmarks">
    <div class="categories" role="group" aria-label="Benchmark category" @keydown="navigate">
      <button
        v-for="category in groups"
        :key="category.name"
        type="button"
        :aria-pressed="category.name === group.name"
        @click="workload = category.metrics[0]!"
      >
        {{ category.name }} <span aria-hidden="true">{{ category.metrics.length }}</span>
      </button>
    </div>
    <div class="metrics" role="group" aria-label="Workload" @keydown="navigate">
      <button
        v-for="metric in group.metrics"
        :key="metric.id"
        type="button"
        :aria-pressed="metric.id === workload.id"
        @click="workload = metric"
      >
        {{ metric.label }}
      </button>
    </div>
    <header aria-live="polite" aria-atomic="true">
      <h2 :id="id">{{ workload.label }}</h2>
      <span>Lower is better ↓</span>
      <p>{{ workload.description }}</p>
    </header>
    <ol :aria-labelledby="id">
      <li v-for="(row, index) in results" :key="row.stack.id" :data-stack="row.stack.id">
        <span class="rank" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
        <div class="combo" @pointerleave="hideVersions" @focusout="hideVersions">
          <button
            type="button"
            :popovertarget="`${id}-${row.stack.id}`"
            :aria-describedby="`${id}-${row.stack.id}`"
            @pointerenter="showVersions"
            @focus="showVersions"
            @click="onComboClick"
          >
            <span class="tile"><img :src="row.stack.icon" alt="" width="20" height="20" /></span>
            {{ row.stack.shortName }}
            <svg
              aria-hidden="true"
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
            >
              <circle cx="8" cy="8" r="6.5" />
              <path d="M8 7v5m0-8v1.5" />
            </svg>
          </button>
          <div :id="`${id}-${row.stack.id}`" popover="auto" role="tooltip">
            <strong>{{ row.stack.name }}</strong>
            <div v-for="pkg in row.stack.packages" :key="pkg.name" class="package">
              <span>{{ pkg.name }}</span> <b>{{ pkg.version }}</b>
            </div>
          </div>
        </div>
        <div class="track" aria-hidden="true">
          <span class="bar" :style="{ width: row.width }" />
          <span
            v-if="workload.hasRange"
            class="range"
            :style="{ left: row.start, width: row.range }"
          />
        </div>
        <div class="readout">
          <b>{{ row.median }} <span>{{ workload.unit }}</span></b>
          <small v-if="row.detail">{{ row.detail }}</small>
        </div>
        <span class="factor">{{ row.factor }}×</span>
      </li>
    </ol>
    <footer>
      <div class="key">
        <span>{{ workload.hasRange ? 'Median' : 'Size' }}</span>
        <span v-if="workload.hasRange">Min–max</span>
      </div>
      <div class="run">
        <span>Commit {{ run.revision }}</span>
        <span>Node {{ run.node }}</span>
        <span>{{
          group.name === 'SSR & Reactive'
            ? `${run.lifecyclePasses} passes`
            : `${run.batches} batches`
        }}</span>
        <span>TS {{ run.typescript }}</span>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.explorer {
  --pad: clamp(0.75rem, 3vw, 1.5rem);
  overflow: visible;
  container-type: inline-size;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-soft);
  font-weight: 650;
}
button:hover,
button:focus-visible {
  color: var(--text-strong);
}
.categories,
.metrics {
  display: flex;
  border-bottom: 1px solid var(--border);
}
.categories {
  border-radius: var(--radius) var(--radius) 0 0;
  background: var(--bg-sunken);
}
.categories button {
  flex: 1 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6em;
  min-height: 3.2rem;
  font-size: 0.91rem;
  white-space: nowrap;
}
.categories button:first-child {
  border-top-left-radius: inherit;
}
.categories button:last-child {
  border-top-right-radius: inherit;
}
.categories button + button {
  border-left: 1px solid var(--border);
}
.categories span {
  color: var(--text-faint);
  font: 0.8em var(--mono);
}
.categories button[aria-pressed='true'] {
  color: var(--accent-strong);
  background: linear-gradient(var(--wash), transparent), var(--accent-soft);
  box-shadow: inset 0 2px var(--accent-bright);
}
.categories button[aria-pressed='true'] span {
  color: var(--accent);
}
.metrics {
  padding-inline: var(--pad);
  gap: clamp(0.6rem, 4cqi, 2.25rem);
}
.metrics button {
  min-height: 2.95rem;
  font-size: 0.85rem;
  text-wrap: balance;
  overflow-wrap: normal;
}
.metrics button[aria-pressed='true'] {
  color: var(--accent);
  box-shadow: inset 0 -2px var(--accent-bright);
}
header {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 0.35rem;
  padding: 1.2rem var(--pad);
}
h2 {
  margin: 0;
  font-size: 1.35rem;
  letter-spacing: -0.035em;
}
header span {
  color: var(--metal);
  font: 0.75rem var(--mono);
}
header p {
  margin: 0;
  grid-column: 1 / -1;
  color: var(--text-soft);
  font-size: 0.875rem;
  line-height: 1.55;
}
ol {
  list-style: none;
  padding: 0;
  margin: 0;
}
li {
  display: grid;
  grid-template-columns: 2ch 11.75rem 1fr 6.5rem 3.2rem;
  gap: 0.8rem;
  align-items: center;
  min-height: 3.85rem;
  padding: 0.55rem var(--pad);
  overflow: visible;
  border-top: 1px solid var(--border);
}
[data-stack='flamme'] {
  --series: var(--accent-bright);
  background: linear-gradient(90deg, var(--wash), transparent);
}
[data-stack='relay'] {
  --series: var(--palette-series-relay);
}
[data-stack='houdini'] {
  --series: var(--palette-series-houdini);
}
[data-stack='fate'] {
  --series: var(--palette-series-fate);
}
[data-stack='apollo'] {
  --series: var(--palette-series-apollo);
}
[data-stack='tada'] {
  --series: var(--palette-series-tada);
}
.rank,
.factor {
  color: var(--text-faint);
  font: 0.77rem var(--mono);
}
li:first-child :is(.rank, .factor) {
  color: var(--accent);
  font-weight: 700;
}
.combo {
  justify-self: start;
}
.combo button {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-height: 2.4rem;
  font-size: 0.9rem;
  color: var(--text-strong);
  text-align: left;
}
.tile {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  box-shadow: inset 0 1px #ffffff13;
}
.combo svg {
  flex: none;
  color: var(--text-faint);
}
.combo:is(:hover, :focus-within, :has(:popover-open)) svg {
  color: var(--accent);
}
[popover] {
  position: fixed;
  width: max-content;
  max-width: calc(100vw - 5rem);
  padding: 0.9rem 1rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--code-bg);
  color: var(--text-strong);
  box-shadow: 0 10px 32px #0004;
  font-size: 0.85rem;
}
@supports (position-anchor: auto) {
  [popover] {
    margin: 0;
    position-anchor: auto;
    inset: anchor(top) auto auto anchor(right);
    position-try-fallbacks: flip-block;
  }
  @container (max-width: 40rem) {
    [popover] {
      inset: anchor(bottom) auto auto anchor(left);
    }
  }
}
.package {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 0.45rem;
  font: 0.77rem/1.45 var(--mono);
}
.package b {
  color: var(--accent);
  white-space: nowrap;
}
.track {
  position: relative;
  height: 0.94rem;
  background:
    repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px 10%), var(--bg-sunken);
  border-radius: 3px;
}
.bar {
  display: block;
  height: 100%;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--series) 60%, var(--bg)),
    var(--series)
  );
  border-radius: 3px;
  box-shadow: inset 0 1px #fff3;
  transition: width 200ms ease;
}
.range,
.key span + span::before {
  height: 0.58rem;
  border-inline: 1.5px solid currentColor;
  background: linear-gradient(currentColor, currentColor) center / 100% 1.5px no-repeat;
}
.range {
  position: absolute;
  top: 50%;
  translate: 0 -50%;
  color: var(--text-strong);
  filter: drop-shadow(0 0 1px var(--bg));
  transition:
    left 200ms ease,
    width 200ms ease;
}
.readout,
.factor {
  text-align: right;
  white-space: nowrap;
}
.readout b {
  color: var(--text-strong);
  font-size: 1rem;
}
.readout span,
.readout small {
  color: var(--text-soft);
  font-size: 0.75rem;
}
.readout small {
  display: block;
  margin-top: 0.1rem;
}
footer,
.key,
.key span,
.run {
  display: flex;
  align-items: center;
}
footer {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.65rem;
  padding: 0.95rem var(--pad);
  border-top: 1px solid var(--border);
  color: var(--text-soft);
  font-size: 0.75rem;
}
.key {
  gap: 1rem;
}
.key span {
  gap: 0.4rem;
}
.key span::before {
  content: '';
  width: 1.15rem;
}
.key span:first-child::before {
  height: 0.5rem;
  background: var(--metal);
  border-radius: 2px;
}
.run {
  flex-wrap: wrap;
  color: var(--text-faint);
  font: 0.72rem/1.5 var(--mono);
}
.run span + span::before {
  content: '·';
  margin: 0 0.6em;
}
@container (max-width: 40rem) {
  .categories button,
  .metrics button {
    font-size: 0.8rem;
  }
  .metrics {
    gap: 0.75rem;
    justify-content: space-between;
  }
  li {
    grid-template-columns: auto 1fr auto auto;
    gap: 0.45rem 0.65rem;
    padding-block: 0.75rem;
  }
  .track {
    grid-column: 1 / -1;
    grid-row: 2;
    height: 0.7rem;
  }
  .factor {
    min-width: 3.2rem;
  }
}
@container (max-width: 27rem) {
  .metrics button,
  header span,
  .rank,
  .factor,
  .package {
    font-size: 0.7rem;
  }
  .categories button {
    font-size: 0.76rem;
    gap: 0.35em;
  }
  .metrics {
    gap: 0.45rem;
  }
  h2 {
    font-size: 1.12rem;
  }
  header p,
  .combo button {
    font-size: 0.8rem;
  }
  .combo button {
    gap: 0.35rem;
  }
  .readout b {
    font-size: 0.9rem;
  }
  .readout small {
    font-size: 0.68rem;
  }
  li {
    column-gap: 0.45rem;
  }
  .factor {
    min-width: 2.65rem;
  }
  .run {
    display: grid;
    grid-template-columns: auto auto;
    gap: 0.25rem 1.25rem;
    font-size: 0.7rem;
  }
  .run span + span::before {
    content: none;
  }
}
@container (max-width: 20rem) {
  .categories span,
  .combo svg {
    display: none;
  }
}
</style>
