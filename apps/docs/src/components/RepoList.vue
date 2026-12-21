<script setup vapor lang="ts">
import { ref, watch } from 'vue';
import StarButton from './StarButton.vue';

const props = defineProps<{
  size: number;
  limit: number;
  focus: string;
}>();
const emit = defineEmits<{
  inspect: [name: string];
  preview: [name: string];
  resize: [size: number];
  more: [];
  star: [name: string, count: number, starred: boolean];
}>();
const languages = {
  Vue: 'var(--accent)',
  TypeScript: 'var(--sky)',
  Rust: 'var(--metal)',
  CSS: 'var(--violet)',
};
const projects = [
  ['flamme', 'Vue', 1248],
  ['solar-atlas', 'TypeScript', 864],
  ['prism-ui', 'CSS', 352],
  ['lunar-cache', 'Rust', 261],
  ['vue-orbit', 'Vue', 203],
  ['parallax', 'TypeScript', 185],
  ['stargazer', 'Vue', 171],
  ['spectra', 'CSS', 159],
  ['event-horizon', 'Rust', 134],
  ['asterisms', 'TypeScript', 129],
  ['lighthouse', 'Rust', 112],
  ['eclipse', 'Vue', 97],
  ['moonrise', 'CSS', 91],
  ['dust', 'Rust', 82],
  ['cosmos', 'TypeScript', 78],
  ['solstice', 'Vue', 64],
  ['helium', 'CSS', 56],
  ['sky-map', 'TypeScript', 52],
  ['paper-plane', 'Vue', 42],
  ['nebula', 'CSS', 36],
  ['cassini', 'TypeScript', 28],
  ['galileo', 'Rust', 22],
  ['lumens', 'Vue', 18],
  ['nightfall', 'CSS', 11],
] as const;
const starred = ref(new Set<string>(['solar-atlas']));
const rows = ref<HTMLElement>();

function toggle(name: string, count: number) {
  if (!starred.value.delete(name)) starred.value.add(name);
  const active = starred.value.has(name);
  emit('star', name, count + Number(active), active);
}
watch(
  [() => props.limit, () => props.size],
  ([limit], [previous]) => {
    if (rows.value)
      rows.value.scrollTop = limit > props.size && limit > previous ? rows.value.scrollHeight : 0;
  },
  { flush: 'post' },
);
</script>

<template>
  <div class="repo-list" @pointermove="emit('preview', '')" @click="emit('inspect', '')">
    <div class="bar">
      <button
        type="button"
        class="label"
        aria-label="Inspect RepoList"
        @focus="emit('inspect', '')"
      >
        Repositories <b>{{ limit }}</b>
      </button>
      <div class="sizes" role="group" aria-label="Repositories per page">
        <span>first</span>
        <button
          v-for="n in [3, 6, 12]"
          :key="n"
          type="button"
          :aria-pressed="size === n"
          :aria-label="'first: ' + n"
          @click="emit('resize', n)"
        >
          {{ n }}
        </button>
      </div>
    </div>
    <div
      ref="rows"
      class="rows"
      :class="{ dense: limit > 3 }"
      tabindex="0"
      role="region"
      aria-label="Loaded repositories"
    >
      <div v-for="([name, language, count], i) in projects.slice(0, limit)" :key="name" class="row">
        <button
          type="button"
          class="project"
          :style="{ '--color': languages[language] }"
          @focus="emit('inspect', '')"
        >
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path v-if="i % 3 === 0" d="M16 3 29 26H3ZM16 13l7 13H9Z" />
            <g v-else-if="i % 3 === 1" transform="rotate(-30 16 16)">
              <circle cx="16" cy="16" r="9" />
              <ellipse cx="16" cy="16" rx="15" ry="4" />
            </g>
            <path v-else d="m16 3 12 7-12 7-12-7Zm-12 13 12 7 12-7M4 22l12 7 12-7" />
          </svg>
          <strong>{{ name }}</strong><small>{{ language }}</small>
        </button>
        <StarButton
          :name="name"
          :starred="starred.has(name)"
          :count="count + Number(starred.has(name))"
          :class="{ spotlight: focus === name }"
          @pointermove.stop="emit('preview', name)"
          @focus="emit('inspect', name)"
          @click.stop="toggle(name, count)"
        />
      </div>
    </div>
    <div class="foot">
      <span>{{ limit }} of {{ projects.length }} loaded</span>
      <button type="button" :disabled="limit === projects.length" @click="emit('more')">
        {{ limit === projects.length ? 'All loaded ✓' : 'Load more ↓' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.repo-list {
  display: grid;
  grid-template-rows: 3.8rem minmax(0, 1fr) 3.5rem;
  padding-inline: 1.2rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--glass);
  box-shadow: var(--glint);
  cursor: pointer;
}
.bar,
.sizes,
.label,
.project,
.row,
.foot {
  display: flex;
  align-items: center;
}
.bar,
.row,
.foot {
  justify-content: space-between;
}
.bar {
  border-bottom: 1px solid var(--border);
}
.bar button,
.project,
.foot button {
  background: none;
  border: none;
  padding: 0;
  color: var(--text-strong);
  font-weight: 750;
}
.label {
  gap: 0.6rem;
  font-size: 1rem;
}
.label b {
  color: var(--accent);
  background: var(--lit);
  font: 700 0.79rem var(--mono);
  padding: 0.2rem 0.45rem;
  border-radius: 6px;
}
.sizes {
  font: 0.79rem var(--mono);
  gap: 0.2rem;
  color: var(--text-soft);
}
.sizes span {
  margin-right: 0.4rem;
}
.sizes button {
  width: 2rem;
  height: 1.9rem;
  border-radius: 6px;
  color: var(--text-soft);
  border: 1px solid var(--border);
}
.sizes button:is(:hover, [aria-pressed='true']) {
  color: var(--accent);
  background: var(--lit);
  border-color: var(--border-strong);
  box-shadow: var(--glint);
}
.rows {
  overflow: clip;
  margin-right: -0.9rem;
  padding-right: 0.3rem;
}
.rows.dense {
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
}
.row {
  height: calc(100% / 3);
  gap: 0.6rem;
}
.row + .row {
  border-top: 1px solid var(--border);
}
.dense .row {
  height: max(25%, 3rem);
}
.project {
  flex: 1;
  font-size: 0.98rem;
  gap: 0.8rem;
  min-width: 0;
}
.project strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.project svg {
  width: 2.1rem;
  height: 2.1rem;
  flex: none;
  padding: 0.34rem;
  stroke: var(--color);
  fill: none;
  stroke-width: 2;
  stroke-linejoin: round;
  background:
    linear-gradient(140deg, color-mix(in srgb, var(--color) 17%, transparent), transparent),
    var(--code-bg);
  border: 1px solid color-mix(in srgb, var(--color) 35%, transparent);
  box-shadow: var(--glint);
  border-radius: 9px;
}
small {
  color: var(--text-soft);
  font-size: 0.74rem;
  font-weight: 550;
  margin-left: auto;
  margin-right: 0.6rem;
}
small::before {
  content: '';
  display: inline-block;
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  margin-right: 0.44rem;
  background: var(--color);
  box-shadow: 0 0 7px color-mix(in srgb, var(--color) 46%, transparent);
}
.foot {
  border-top: 1px solid var(--border);
  font-size: 0.81rem;
  color: var(--text-faint);
}
.foot button {
  color: var(--accent);
  padding: 0.45rem 0.75rem;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--glass);
}
.foot button:disabled {
  color: var(--text-soft);
  cursor: default;
}
@container (max-width: 27rem) {
  .repo-list {
    padding-inline: 0.7rem;
    grid-template-rows: 3.3rem minmax(0, 1fr) 3rem;
  }
  .sizes {
    font-size: 0.74rem;
  }
  .sizes button {
    width: 1.8rem;
  }
  .label {
    font-size: 0.83rem;
    gap: 0.36rem;
  }
  .project {
    gap: 0.5rem;
    font-size: 0.85rem;
  }
  .project svg {
    width: 1.85rem;
    height: 1.85rem;
  }
  small {
    display: none;
  }
  .rows {
    margin-right: -0.55rem;
    padding-right: 0;
  }
  .foot {
    font-size: 0.75rem;
  }
}
@container (max-width:20rem) {
  .sizes span {
    display: none;
  }
}
</style>
