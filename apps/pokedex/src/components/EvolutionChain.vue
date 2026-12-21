<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { isPending } from '@flamme-graphql/vue';
import { decodedSprite, decodeSprite } from '../sprite-preload.js';
import { EVOLUTION_SLOTS, type EvolutionForm, type InfoSpecies } from '../species-types.js';
import { useSpriteUrl } from './Sprite/sprite-url.js';
import SpeciesPreview from './SpeciesPreview/SpeciesPreview.vue';
import SpeciesPreviewPlaceholder from './SpeciesPreviewPlaceholder.vue';
import InstrumentSheet from './InstrumentSheet.vue';

const props = defineProps<{ readonly species: InfoSpecies | null }>();
const spriteUrl = useSpriteUrl();
const shown = shallowRef<InfoSpecies | null>(null);
const stale = ref(true);
const focused = ref<number | null>(null);
const trigger = shallowRef<readonly string[] | null>(null);

watch(
  () => props.species,
  async (next, _, onCleanup) => {
    stale.value = true;
    focused.value = null;
    trigger.value = null;
    if (!next || isPending(next)) return;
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
  form: EvolutionForm;
  parent?: Node;
  conditions: string[];
  children: Node[];
  x: number;
  y: number;
  depth: number;
}

const tree = computed(() => {
  const nodes = new Map<number, Node>();
  const ordered: Node[] = [];
  for (const form of shown.value?.evolution_chain ?? []) {
    nodes.set(form.id, { form, conditions: [], children: [], x: 0, y: 0, depth: 0 });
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
  let height = 0;
  let width = 128;
  function place(node: Node, depth: number) {
    node.depth = depth;
    node.x = depth * 352;
    width = Math.max(width, node.x + 128);
    ordered.push(node);
    if (!node.children.length) {
      const span = Math.max(136, 64 * node.conditions.length);
      node.y = height + span / 2;
      height += span;
      return;
    }
    node.children.sort((a, b) => a.form.id - b.form.id);
    for (const child of node.children) place(child, depth + 1);
    node.y = (node.children[0]!.y + node.children.at(-1)!.y) / 2;
  }
  for (const node of nodes.values()) if (!node.parent) place(node, 0);
  const links = ordered.flatMap((node) => {
    if (!node.parent) return [];
    const x = node.parent.x + 128;
    const y = node.parent.y;
    return [{ node, x, y, d: 'M' + x + ' ' + y + 'h18V' + node.y + 'H' + node.x }];
  });
  return { ordered, links, width, height };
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
    <header class="chapter-head">
      <h2>
        {{
          shown && !tree.links.length && tree.ordered.length > 1 ? 'Related species' : 'Evolution'
        }}
      </h2>
      <small v-if="shown && tree.ordered.length <= 1">No known evolution</small>
      <small v-else-if="shown">{{ tree.ordered.length }} species</small>
    </header>
    <div
      class="family"
      :class="{ branching: tree.links.length }"
      :style="{ '--width': tree.width + 'px', '--height': tree.height + 'px' }"
    >
      <svg
        v-if="tree.links.length"
        class="wiring"
        :width="tree.width"
        :height="tree.height"
        aria-hidden="true"
      >
        <g
          v-for="link in tree.links"
          :key="link.node.form.id"
          :class="{ lit: path.has(link.node.form.id) }"
        >
          <path :d="link.d" fill="none" stroke="currentColor" stroke-width="2" />
          <circle
            v-if="path.has(link.node.form.id)"
            class="pulse"
            :cx="link.x"
            :cy="link.y"
            r="3"
            fill="currentColor"
            :style="{ '--rise': link.node.y - link.y + 'px' }"
          />
        </g>
      </svg>
      <div
        v-for="(node, i) in tree.ordered"
        :key="node.form.id"
        class="branch"
        :class="{ current: node.form.id === shown?.id, lit: path.has(node.form.id) }"
        :style="{ '--x': node.x + 'px', '--y': node.y + 'px', '--depth': node.depth }"
        @focusin="focused = node.form.id"
        @focusout="focused = null"
      >
        <button
          type="button"
          v-if="node.conditions.length"
          class="condition"
          @click="trigger = node.conditions"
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
    <InstrumentSheet v-if="trigger" title="Evolution conditions" @close="trigger = null">
      <p v-for="condition in trigger" :key="condition">{{ condition }}</p>
    </InstrumentSheet>
  </section>
</template>

<style scoped>
.evolution {
  container: evolution / inline-size;
}
.family {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  position: relative;
}
.wiring,
.unused {
  display: none;
}
.wiring {
  position: absolute;
  inset: 0;
  color: var(--rule);
}
.branch,
.vacant {
  width: 128px;
  min-height: 108px;
  position: relative;
}
.branch.current :deep(.preview) {
  outline: 2px solid var(--key);
  outline-offset: 2px;
}
.marker {
  position: absolute;
  top: -10px;
  right: 4px;
  padding: 2px 5px;
  background: var(--key);
  color: var(--on-key);
  font: 600 0.6875rem var(--digits);
  text-transform: uppercase;
  border-radius: 3px;
}
.branch :deep(.preview),
.family :deep(.preview-placeholder) {
  position: relative;
  height: 108px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
  justify-content: center;
  background:
    radial-gradient(
      ellipse at 50% 41%,
      color-mix(in srgb, var(--type-color) 36%, transparent),
      transparent 74%
    ),
    linear-gradient(135deg, var(--panel), var(--deck));
  box-shadow: var(--seam);
  border: 1px solid var(--divider);
  border-radius: 8px;
}
.branch.current :deep(.preview) {
  background-color: color-mix(in srgb, var(--type-color) 28%, var(--panel));
  border-color: var(--type-fg);
}
@media (hover: hover) and (pointer: fine) {
  .branch :deep(.preview:hover),
  .condition:hover span {
    border-color: var(--type-fg);
    box-shadow:
      var(--lift),
      inset 0 0 0 1px var(--type-fg);
  }
}
.branch :deep(.preview-sprite),
.family :deep(.preview-slot) {
  width: 80px;
  height: 80px;
  min-height: 0;
  border: 0;
  background: transparent;
}
.branch :deep(.preview-name) {
  font: 600 0.8125rem/1.2 var(--body);
  letter-spacing: 0;
  background: none;
}
.family :deep(.preview-numeral),
.family :deep(.preview-number) {
  position: absolute;
  top: 7px;
  left: 6px;
  font: 500 0.6875rem var(--digits);
  text-shadow: none;
  color: var(--muted);
}
.condition {
  display: grid;
  gap: 4px;
  align-content: center;
  min-height: 44px;
  font: 600 0.8125rem/1.3 var(--body);
  width: 176px;
  max-width: 100%;
  z-index: 1;
}
.condition span {
  background: var(--panel);
  border: 1px solid var(--rule);
  padding: 5px 8px;
  border-radius: 10px;
}
.lit,
.wiring .lit {
  color: var(--key);
}
.pulse {
  animation: travel 220ms var(--snap) both;
}
@keyframes travel {
  0% {
    opacity: 0;
    transform: translate(0);
  }
  10% {
    opacity: 1;
    transform: translateX(18px);
  }
  50% {
    transform: translate(18px, var(--rise));
  }
  100% {
    opacity: 0;
    transform: translate(224px, var(--rise));
  }
}
@container evolution (min-width: 52rem) {
  .branching {
    width: var(--width);
    height: var(--height);
    margin: auto;
  }
  .branching .wiring {
    display: block;
  }
  .branching .branch {
    position: absolute;
    left: var(--x);
    top: calc(var(--y) - 54px);
  }
  .condition {
    position: absolute;
    top: 50%;
    translate: 0 -50%;
    left: -190px;
    max-width: none;
  }
}
@container evolution (max-width:51.999rem) {
  .branching {
    display: block;
  }
  .branching .branch {
    margin-left: calc(var(--depth) * 18px);
    width: auto;
    padding-block: 4px;
  }
  .branching .branch:has(.condition) {
    border-left: 2px solid var(--divider);
    padding-left: 14px;
  }
  .branching .branch:has(.condition)::before {
    content: '';
    position: absolute;
    top: 26px;
    left: 0;
    width: 14px;
    border-top: 2px solid var(--rule);
  }
  .branching .branch.lit {
    border-color: var(--key);
  }
  .branching .branch :deep(.preview),
  .branching .branch :deep(.preview-placeholder) {
    flex-direction: row;
    height: 80px;
    gap: 8px;
    justify-content: flex-start;
  }
  .branching .branch :deep(.preview-name) {
    width: auto;
  }
  .condition {
    margin-bottom: 8px;
  }
}
</style>
