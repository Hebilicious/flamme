<fragment lang="graphql">
fragment EvolutionFamily on Species {
  id
  evolution_chain {
    id
    ...SpeciesPreview
  }
  evolutionEdges {
    from {
      id
    }
    to {
      id
    }
    item {
      slug
    }
    heldItem {
      slug
    }
    conditionText
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import { useSheets } from '../sheet.js';
import { decodedSprite, decodeSprite } from '../sprite-preload.js';
import { useSpriteUrl } from './Sprite/sprite-url.js';
import SpeciesPreview from './SpeciesPreview/SpeciesPreview.vue';
import SpeciesPreviewPlaceholder from './SpeciesPreviewPlaceholder.vue';
import NavLink from './NavLink.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

/** The chain keeps this many slots; the rest render as placeholders. */
const EVOLUTION_SLOTS = 3;
const props = defineProps<{ readonly species: EvolutionFamily$key | null }>();
const { data } = useFragment(() => props.species, EvolutionFamily);
const spriteUrl = useSpriteUrl();
const shown = shallowRef<EvolutionFamily$data | null>(null);
const stale = ref(true);
const focused = ref<number | null>(null);

watch(
  data,
  async (next, _, onCleanup) => {
    stale.value = true;
    focused.value = null;
    if (!next) return;
    let retired = false;
    onCleanup(() => {
      retired = true;
    });
    const urls = next.evolution_chain.flatMap((form) => {
      const url = spriteUrl(form[' $fragments'].SpriteInfo);
      return url && !decodedSprite(url) ? [url] : [];
    });
    if (urls.length) await Promise.all(urls.map((url) => decodeSprite(url)));
    if (!retired) {
      shown.value = next;
      stale.value = false;
    }
  },
  { immediate: true },
);

interface Node {
  form: EvolutionFamily$data['evolution_chain'][number];
  parent?: Node;
  conditions: string[];
  children: Node[];
  x: number;
  y: number;
}

const tree = computed(() => {
  const nodes = new Map<number, Node>();
  const ordered: Node[] = [];
  for (const form of shown.value?.evolution_chain ?? []) {
    nodes.set(form.id, { form, conditions: [], children: [], x: 0, y: 0 });
  }
  for (const edge of shown.value?.evolutionEdges ?? []) {
    const parent = nodes.get(edge.from.id);
    const child = nodes.get(edge.to.id);
    if (!parent || !child) continue;
    if (!child.parent) {
      child.parent = parent;
      parent.children.push(child);
    }
    if (!child.conditions.includes(edge.conditionText)) child.conditions.push(edge.conditionText);
  }
  let rows = 0;
  let columns = 1;
  function place(node: Node, depth: number) {
    node.x = depth;
    columns = Math.max(columns, depth + 1);
    ordered.push(node);
    if (!node.children.length) {
      node.y = rows++;
      return;
    }
    node.children.sort((a, b) => a.form.id - b.form.id);
    for (const child of node.children) place(child, depth + 1);
    node.y = (node.children[0]!.y + node.children.at(-1)!.y) / 2;
  }
  for (const node of nodes.values()) if (!node.parent) place(node, 0);
  const radial = rows === 8 && columns === 2;
  ordered.forEach((node, index) => {
    if (radial) {
      const cell = !index ? 4 : index <= 4 ? index - 1 : index;
      node.x = (((cell % 3) + 0.5) * 100) / 3;
      node.y = ((Math.floor(cell / 3) + 0.5) * 100) / 3;
    } else {
      node.x = ((node.x + 0.5) * 100) / columns;
      node.y = ((node.y + 0.5) * 100) / rows;
    }
  });
  const links = ordered.flatMap((node) => {
    if (!node.parent) return [];
    const { x, y } = node.parent;
    const bend = (x + node.x) / 2;
    const route = radial ? `L${node.x} ${node.y}` : `H${bend}V${node.y}H${node.x}`;
    return [{ node, d: `M${x} ${y}${route}` }];
  });
  return { ordered, links, radial, rows, columns };
});

const sheets = useSheets();
const trigger = computed(() => {
  const id = sheets.numbered('evolve');
  return tree.value.ordered.find((node) => node.form.id === id && node.conditions.length);
});
const requiredItems = computed(() => {
  const edges = shown.value?.evolutionEdges.filter((edge) => edge.to.id === trigger.value?.form.id);
  return new Map(edges?.map((edge) => [edge.conditionText, (edge.item ?? edge.heldItem)?.slug]));
});
const path = computed(() => {
  const result = new Set<number>();
  let node = tree.value.ordered.find((item) => item.form.id === focused.value);
  while (node) {
    result.add(node.form.id);
    node = node.parent;
  }
  return result;
});
</script>

<template>
  <section class="chapter evolution" data-testid="evolution-chain">
    <h2 class="visually-hidden">
      {{ shown && !tree.links.length && tree.ordered.length > 1 ? 'Related species' : 'Evolution' }}
    </h2>
    <div
      class="family"
      :class="{ radial: tree.radial, single: tree.ordered.length === 1 }"
      :style="{
        '--rows': tree.radial ? 3 : tree.rows,
        '--columns': tree.radial ? 3 : tree.columns,
      }"
    >
      <svg
        v-if="tree.links.length"
        class="wiring"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <g>
          <path
            v-for="link in tree.links"
            :key="link.node.form.id"
            :class="{ pulse: path.has(link.node.form.id) }"
            :d="link.d"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </svg>
      <div
        v-for="(node, i) in tree.ordered"
        :key="node.form.id"
        class="branch"
        :class="{ current: node.form.id === shown?.id, lit: path.has(node.form.id) }"
        :style="{ '--x': node.x + '%', '--y': node.y + '%' }"
        @mouseenter="focused = node.form.id"
        @mouseleave="focused = null"
        @focusin="focused = node.form.id"
        @focusout="focused = null"
      >
        <button
          type="button"
          v-if="node.conditions.length"
          class="condition"
          :title="node.conditions.join(' or ')"
          @click="sheets.open('evolve-' + node.form.id)"
        >
          <span v-for="value in node.conditions" :key="value">{{ value }}</span>
        </button>
        <SpeciesPreview
          v-if="!stale"
          :species="node.form"
          :number="i + 1"
          :description="node.conditions.join(' or ')"
        />
        <SpeciesPreviewPlaceholder v-else :number="i + 1" :sprite="node.form" />
        <span v-if="node.form.id === shown?.id" class="marker">Current</span>
        <strong v-if="tree.ordered.length === 1" class="alone">No known evolution</strong>
      </div>
      <div
        v-for="i in Math.max(0, EVOLUTION_SLOTS - tree.ordered.length)"
        :key="'pending' + i"
        class="vacant"
        :class="{ unused: shown }"
      >
        <SpeciesPreviewPlaceholder :number="tree.ordered.length + i" :loading="!shown" />
      </div>
    </div>
    <InstrumentSheet v-if="trigger" title="Evolution conditions" @close="sheets.close()">
      <p v-for="condition in trigger.conditions" :key="condition">
        <NavLink
          v-if="requiredItems.get(condition)"
          class="key"
          :to="{ path: '/items', query: { item: requiredItems.get(condition) } }"
        >
          {{ condition }}<InstrumentIcon name="chevron-right" :size="18" />
        </NavLink>
        <template v-else>{{ condition }}</template>
      </p>
    </InstrumentSheet>
  </section>
</template>

<style scoped>
.evolution {
  display: flex;
  align-items: stretch;
  justify-content: center;
}
.family {
  --across: var(--columns);
  --down: var(--rows);
  --pad: clamp(5rem, min(27cqw, 36cqh, (90cqh - 9rem) / var(--down) - 5rem), 20rem);
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  min-height: calc(var(--down) * 11.25rem);
}
.family.radial {
  --pad: clamp(4rem, (100cqh - 12rem) / 3 - 6.5rem, 10rem);
  min-height: 27rem;
  max-width: 70rem;
}
.family.single {
  --pad: min(62cqw, 49cqh, 24rem);
}
.unused,
.family :deep(.preview-numeral),
.family :deep(.preview-number) {
  display: none;
}
.wiring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: color-mix(in srgb, var(--accent-ink) 50%, transparent);
  pointer-events: none;
}
.pulse {
  color: var(--accent-ink);
  stroke-width: 5;
  stroke-dasharray: 10 5;
  animation: travel 240ms var(--snap);
}
@keyframes travel {
  from {
    stroke-dashoffset: 60;
  }
}
.branch {
  width: calc(100% / var(--across) - 6px);
  position: absolute;
  left: var(--x);
  top: var(--y);
  translate: -50% -50%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.branch :deep(.preview),
.family :deep(.preview-placeholder) {
  display: grid;
  justify-items: center;
  width: 100%;
  padding: 0;
  gap: 8px;
  flex: none;
  --ring-offset: 2px;
  border-radius: 20px;
}
.branch :deep(.preview-sprite),
.family :deep(.preview-slot) {
  width: var(--pad);
  height: var(--pad);
  border: 0;
  border-radius: 50%;
  background:
    radial-gradient(circle closest-side, var(--paper) 12%, transparent 81%),
    radial-gradient(circle closest-side, var(--aura) 78%, var(--paper) 79% 85%, transparent 86%),
    repeating-conic-gradient(var(--divider) 0 2deg, var(--paper) 2deg 8deg), var(--paper);
  box-shadow:
    0 0 0 1px var(--divider),
    0 0 0 5px var(--glass-face),
    var(--lift);
  transition: transform 160ms var(--snap);
}
.branch :deep(.preview-sprite img) {
  filter: drop-shadow(0 5px 2px #18112442);
}
.branch.current :deep(.preview-sprite) {
  box-shadow:
    0 0 0 3px var(--accent-ink),
    0 0 0 7px var(--glass-face),
    var(--lift);
}
.branch :deep(.preview-name) {
  width: fit-content;
  max-width: 100%;
  font: 700 clamp(0.9375rem, 1.65cqw, 1.375rem)/1.25 var(--display);
  letter-spacing: -0.02em;
  color: var(--on-rail);
  background: var(--rail);
  border-radius: 2rem;
  padding: 0.3em 1em;
  box-shadow: var(--seam);
  overflow-wrap: anywhere;
}
.marker {
  position: absolute;
  top: -0.65rem;
  border-radius: 5px;
  padding: 3px 7px;
  background: var(--accent-ink);
  color: var(--paper);
  font: 600 0.6875rem var(--digits);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  pointer-events: none;
}
.condition,
.alone {
  order: 1;
  margin-top: 5px;
  font: 600 0.875rem/1.32 var(--body);
  max-width: min(100%, 18rem);
  background: var(--paper);
  border-radius: 12px;
  padding: 5px 12px;
}
.condition {
  min-height: 36px;
  box-shadow:
    inset 0 0 0 1px var(--rule),
    var(--seam);
}
.condition span {
  display: block;
}
.condition span + span {
  border-top: 1px solid var(--divider);
}
@media (hover: hover) and (pointer: fine) {
  .branch :deep(.preview:hover .preview-sprite) {
    transform: translateY(-4px) scale(1.04);
  }
  .condition:hover {
    box-shadow:
      inset 0 0 0 2px var(--accent-ink),
      var(--lift);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .branch :deep(.preview:active .preview-sprite) {
    transform: scale(0.96);
  }
}
@container lcd (height < 45rem) {
  .family {
    min-height: calc(var(--down) * 9rem);
    --pad: clamp(4rem, min(27cqw, 36cqh, (100cqh - 12rem) / var(--down) - 6rem), 20rem);
  }
  .family .branch :deep(.preview-name) {
    font-size: 0.9375rem;
  }
  .family.radial .condition {
    font-size: 0.8125rem;
  }
  .family.radial .branch :deep(.preview) {
    gap: 5px;
  }
}
@container scene (width < 48rem) {
  .family:not(.radial, .single) {
    --across: var(--rows);
    --down: var(--columns);
    --pad: clamp(
      3.5rem,
      min(68cqw / var(--across), (100cqh - 10rem) / var(--down) - 6.75rem),
      13rem
    );
  }
  .family:not(.radial) .wiring g {
    transform: matrix(0, 1, 1, 0, 0, 0);
  }
  .family:not(.radial) .branch {
    left: var(--y);
    top: var(--x);
  }
  .family {
    min-height: calc(var(--down) * (var(--pad) + 6.75rem));
  }
  .family.radial {
    --pad: min(22cqw, clamp(3.5rem, (100cqh - 10rem) / 3 - 6.75rem, 7rem));
    min-height: calc(3 * (var(--pad) + 6.75rem));
  }
  .branch :deep(.preview-name) {
    font-size: 0.875rem;
    padding-inline: 0.65em;
  }
  .condition {
    min-width: var(--hit);
    min-height: var(--hit);
    font-size: 0.8125rem;
    padding: 4px 8px;
  }
}
@container scene (width < 30rem) {
  .family.radial .branch :deep(.preview-name) {
    font-size: 0.75rem;
    padding-inline: 0.4em;
  }
  .condition {
    padding-inline: 5px;
    font-size: 0.75rem;
    line-height: 1.17;
  }
  .family:not(.radial) .condition span {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .marker {
    font-size: 0.625rem;
  }
}
@container lcd (height < 41rem) {
  @container scene (36rem <= width < 48rem) {
    .family.radial {
      --pad: 3rem;
      min-height: calc(3 * (var(--pad) + 5.75rem));
    }
  }
}
@media (prefers-reduced-motion: reduce) {
  .pulse {
    animation: none;
  }
}
</style>
