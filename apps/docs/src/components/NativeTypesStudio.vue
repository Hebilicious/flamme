<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import SourceCode from './SourceCode.vue';

type GraphqlFile = 'sfc' | 'fragment' | 'page';

const activeFile = ref<GraphqlFile>('sfc');
const breakMask = ref(false);

const fragmentSource = `fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}`;

const pageSource = `query Info($id: Int! = 1) {
  species(id: $id) {
    id
    pokedexNumber
    ...SpriteInfo
  }
}`;

const closeScript = ['</', 'script>'].join('');
const closeFragment = ['</', 'fragment>'].join('');

const componentSource = computed(() => {
  if (activeFile.value === 'sfc') {
    return breakMask.value
      ? `<fragment lang="graphql">
${fragmentSource}
${closeFragment}

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);

const number = props.species.pokedexNumber;
${closeScript}`
      : `<fragment lang="graphql">
${fragmentSource}
${closeFragment}

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);
${closeScript}

<template>
  <img :src="data?.sprites.front" :alt="data?.name" />
</template>`;
  }
  return breakMask.value
    ? `<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SpriteInfo from './SpriteInfo.gql';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);

const number = props.species.pokedexNumber;
${closeScript}`
    : `<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SpriteInfo from './SpriteInfo.gql';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);
${closeScript}

<template>
  <img :src="data?.sprites.front" :alt="data?.name" />
</template>`;
});

const leftSource = computed(() => (activeFile.value === 'fragment' ? fragmentSource : pageSource));
const leftPath = computed(() =>
  activeFile.value === 'fragment'
    ? 'src/components/Sprite/SpriteInfo.gql'
    : 'src/pages/[id]/+page.gql',
);
const rightPath = computed(() =>
  activeFile.value === 'sfc' ? 'src/components/Sprite.vue' : 'src/components/Sprite/Sprite.vue',
);
</script>

<template>
  <div class="instrument studio types-studio">
    <div class="toolbar">
      <div class="tabs" role="group" aria-label="GraphQL source file">
        <button
          type="button"
          class="facet"
          :aria-pressed="activeFile === 'sfc'"
          @click="activeFile = 'sfc'"
        >
          &lt;fragment&gt; SFC block
        </button>
        <button
          type="button"
          class="facet"
          :aria-pressed="activeFile === 'fragment'"
          @click="activeFile = 'fragment'"
        >
          SpriteInfo.gql
        </button>
        <button
          type="button"
          class="facet"
          :aria-pressed="activeFile === 'page'"
          @click="activeFile = 'page'"
        >
          +page.gql
        </button>
      </div>
      <div class="tabs" role="group" aria-label="Masking check">
        <button type="button" class="facet" :aria-pressed="!breakMask" @click="breakMask = false">
          Masked read
        </button>
        <button
          type="button"
          class="facet warn"
          :aria-pressed="breakMask"
          @click="breakMask = true"
        >
          Read unselected field
        </button>
      </div>
    </div>

    <div class="panes">
      <div class="pane">
        <div class="pane-head">
          <span class="file">{{ leftPath }}</span>
          <span class="tag">GraphQL</span>
        </div>
        <div class="pane-code">
          <SourceCode :source="leftSource" lang="graphql" />
        </div>
      </div>

      <div class="pane">
        <div class="pane-head">
          <span class="file">{{ rightPath }}</span>
          <span class="tag">Vue + TypeScript</span>
        </div>
        <div class="pane-code">
          <SourceCode :source="componentSource" lang="vue" />
        </div>
      </div>
    </div>

    <div class="diagnostic" :class="{ error: breakMask }" role="status" aria-live="polite">
      <span class="badge">{{ breakMask ? 'Type error' : '0 errors' }}</span>
      <code v-if="breakMask">
        Sprite.vue: error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.
      </code>
      <span v-else class="ok-copy">
        <code>SpriteInfo</code>, <code>SpriteInfo$key</code>, and <code>data.value</code> stay typed
        natively in TypeScript 7.1, whether written inside
        <code>&lt;fragment lang="graphql"&gt;</code> or in a colocated <code>.gql</code> file. No
        codegen watcher, no generated barrel.
      </span>
    </div>
  </div>
</template>

<style scoped>
.types-studio {
  display: grid;
  gap: 0;
  overflow: hidden;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.9rem 1.2rem;
  border-bottom: 1px solid var(--border);
  background: var(--wash);
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.facet {
  font: 600 0.82rem/1 var(--sans);
  padding: 0.5rem 0.85rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-soft);
  cursor: pointer;
}
.facet[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--text-strong);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}
.facet.warn[aria-pressed='true'] {
  border-color: var(--danger, #d9483b);
  background: color-mix(in srgb, var(--danger, #d9483b) 12%, var(--surface));
}
.panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
}
.pane {
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.pane + .pane {
  border-left: 1px solid var(--border);
}
.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 1.2rem;
  border-bottom: 1px solid var(--border);
  font-size: 0.78rem;
}
.file {
  font-family: var(--mono);
  color: var(--text-strong);
  overflow-wrap: anywhere;
}
.tag {
  color: var(--text-faint);
  font-weight: 600;
  white-space: nowrap;
}
.pane-code {
  padding: 1rem 1.2rem;
}
.diagnostic {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  padding: 0.85rem 1.2rem;
  border-top: 1px solid var(--border);
  background: var(--wash);
  font-size: 0.86rem;
  color: var(--text-soft);
}
.diagnostic.error {
  background: color-mix(in srgb, var(--danger, #d9483b) 9%, var(--surface));
  color: var(--text-strong);
}
.diagnostic code {
  font-family: var(--mono);
  font-size: 0.82rem;
  overflow-wrap: anywhere;
}
.badge {
  font: 700 0.74rem/1 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 0.3rem 0.55rem;
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
  color: var(--accent);
}
.diagnostic.error .badge {
  background: color-mix(in srgb, var(--danger, #d9483b) 18%, var(--surface));
  color: var(--danger, #d9483b);
}
@media (max-width: 58rem) {
  .panes {
    grid-template-columns: 1fr;
  }
  .pane + .pane {
    border-left: 0;
    border-top: 1px solid var(--border);
  }
}
</style>
