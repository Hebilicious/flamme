<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import type { StudioHover } from '../pierre.js';
import SourceCode from './SourceCode.vue';

type FragmentStyle = 'sfc' | 'file';

const fragmentStyle = ref<FragmentStyle>('sfc');
const breakMask = ref(false);

const pageSource = `query Info($id: Int! = 1) {
  species(id: $id) {
    id
    pokedexNumber
    ...SpriteInfo
  }
}`;

const fragmentSource = `fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}`;

const closeScript = ['</', 'script>'].join('');
const closeFragment = ['</', 'fragment>'].join('');

const sfcSource = computed(() =>
  breakMask.value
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
</template>`,
);

const fileComponentSource = computed(() =>
  breakMask.value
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
</template>`,
);

const pageHovers: readonly StudioHover[] = [
  {
    text: 'species',
    type: 'Query.species(id: Int!): Species',
    docs: 'Selected on the route query; only id, pokedexNumber, and the SpriteInfo fragment reference are visible to the page.',
  },
  {
    text: 'pokedexNumber',
    type: 'Species.pokedexNumber: Int!',
    docs: 'Visible to the parent page query, masked away from Sprite.vue.',
  },
];

const componentHovers: readonly StudioHover[] = [
  {
    text: 'fragmentProp',
    type: 'function fragmentProp<A extends Artifact<"fragment">>(artifact: A, options?: { nullable?: boolean }): FragmentPropDescriptor<ArtifactKey<A>>',
    docs: 'Builds a Vue runtime Object prop descriptor validated with hasFragment() and typed to SpriteInfo$key.',
  },
  {
    text: 'useFragment',
    type: 'function useFragment<A extends Artifact<"fragment">>(ref: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>, artifact: A): FragmentHandle<ArtifactData<A>>',
    docs: 'Subscribes directly to the cache record for SpriteInfo with zero extra network requests.',
  },
  {
    text: 'SpriteInfo',
    type: 'const SpriteInfo: Artifact<"fragment", { readonly name: string; readonly sprites: { readonly front: string } }, never, SpriteInfo$key>',
    docs: 'Typed directly in TypeScript 7.1 via content mappers. No codegen watcher or barrel import.',
  },
  {
    text: 'data',
    type: 'const data: ComputedRef<{ readonly name: string; readonly sprites: { readonly front: string } } | null>',
    docs: 'Masked fragment data: only name and sprites.front exist on this type.',
  },
  {
    text: 'props',
    type: 'const props: Readonly<{ readonly species: SpriteInfo$key }>',
    docs: 'Opaque fragment reference passed from the parent route query.',
  },
  {
    text: 'pokedexNumber',
    type: 'error TS2339: Property "pokedexNumber" does not exist on type "SpriteInfo$key".',
    docs: 'Even though +page.gql selected pokedexNumber, Sprite.vue cannot read fields outside its own fragment.',
    severity: 'error',
  },
];

const componentPath = computed(() =>
  fragmentStyle.value === 'sfc' ? 'src/components/Sprite.vue' : 'src/components/Sprite/Sprite.vue',
);
</script>

<template>
  <div class="instrument studio types-studio">
    <div class="toolbar">
      <div class="control-group">
        <span class="control-label">Fragment style</span>
        <div class="tabs" role="group" aria-label="Fragment authoring style">
          <button
            type="button"
            class="facet"
            :aria-pressed="fragmentStyle === 'sfc'"
            @click="fragmentStyle = 'sfc'"
          >
            &lt;fragment&gt; SFC
          </button>
          <button
            type="button"
            class="facet"
            :aria-pressed="fragmentStyle === 'file'"
            @click="fragmentStyle = 'file'"
          >
            Separate .gql
          </button>
        </div>
      </div>

      <div class="control-group">
        <span class="control-label">Masking check</span>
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
    </div>

    <div class="panes">
      <div class="pane">
        <div class="pane-head">
          <span class="file">src/pages/[id]/+page.gql</span>
          <span class="tag">Parent route query</span>
        </div>
        <div class="pane-code">
          <SourceCode :source="pageSource" lang="graphql" :hovers="pageHovers" />
        </div>
        <p class="pane-note">
          Spreads <code>...SpriteInfo</code> by name with no import. Hover highlighted symbols to
          inspect types.
        </p>
      </div>

      <div class="pane component-pane">
        <template v-if="fragmentStyle === 'file'">
          <div class="pane-head">
            <span class="file">src/components/Sprite/SpriteInfo.gql</span>
            <span class="tag">Sibling fragment</span>
          </div>
          <div class="pane-code sub-code">
            <SourceCode :source="fragmentSource" lang="graphql" />
          </div>
        </template>

        <div class="pane-head">
          <span class="file">{{ componentPath }}</span>
          <span class="tag">{{
            fragmentStyle === 'sfc' ? 'Single-file Vue + GraphQL' : 'Vue + TypeScript'
          }}</span>
        </div>
        <div class="pane-code">
          <SourceCode
            :source="fragmentStyle === 'sfc' ? sfcSource : fileComponentSource"
            lang="vue"
            :hovers="componentHovers"
          />
        </div>
      </div>
    </div>

    <div class="diagnostic" :class="{ error: breakMask }" role="status" aria-live="polite">
      <span class="badge">{{ breakMask ? 'Type error' : '0 errors' }}</span>
      <code v-if="breakMask">
        {{ componentPath }}: error TS2339: Property 'pokedexNumber' does not exist on type
        'SpriteInfo$key'.
      </code>
      <span v-else class="ok-copy">
        <code>SpriteInfo</code>, <code>SpriteInfo$key</code>, and <code>data.value</code> stay typed
        directly in TypeScript 7.1
        {{
          fragmentStyle === 'sfc'
            ? 'from the inline <fragment lang="graphql"> block via @vue/content-mapper.'
            : 'from ./SpriteInfo.gql via @flamme-graphql/content-mapper.'
        }}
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
  gap: 0.85rem 1.25rem;
  padding: 0.9rem 1.2rem;
  border-bottom: 1px solid var(--border);
  background: var(--wash);
}
.control-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}
.control-label {
  font: 600 0.72rem/1 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-faint);
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.facet {
  font: 600 0.82rem/1 var(--sans);
  padding: 0.48rem 0.85rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-raised);
  color: var(--text-soft);
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease;
}
.facet:hover {
  border-color: var(--border-strong);
  color: var(--text-strong);
}
.facet[aria-pressed='true'] {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text-strong);
}
.facet.warn[aria-pressed='true'] {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 55%, transparent);
  color: var(--danger);
}
.panes {
  display: grid;
  grid-template-columns: minmax(0, 0.88fr) minmax(0, 1.12fr);
  background: var(--code-bg);
}
.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.pane + .pane {
  border-left: 1px solid var(--border);
}
.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 1.1rem;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-raised) 82%, transparent);
}
.file {
  font: 500 0.78rem/1.2 var(--mono);
  color: var(--text-strong);
  overflow-wrap: anywhere;
}
.tag {
  font: 500 0.7rem/1 var(--mono);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-faint);
  white-space: nowrap;
}
.pane-code {
  padding: 1rem 1.1rem;
  overflow-x: auto;
  flex: 1;
}
.sub-code {
  flex: 0 0 auto;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--wash) 45%, var(--code-bg));
}
.pane-note {
  margin: 0;
  padding: 0.7rem 1.1rem;
  border-top: 1px solid var(--border);
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--text-faint);
  background: color-mix(in srgb, var(--bg-raised) 55%, transparent);
}
.pane-note code {
  font: 500 0.78rem/1.4 var(--mono);
  color: var(--text-soft);
}
.diagnostic {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  padding: 0.85rem 1.2rem;
  border-top: 1px solid var(--border);
  background: var(--ok-soft);
  color: var(--text-strong);
  font-size: 0.88rem;
  line-height: 1.5;
}
.diagnostic.error {
  background: var(--danger-soft);
}
.badge {
  font: 700 0.72rem/1 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  padding: 0.35rem 0.6rem;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ok) 22%, transparent);
  color: var(--ok);
}
.diagnostic.error .badge {
  background: color-mix(in srgb, var(--danger) 22%, transparent);
  color: var(--danger);
}
.diagnostic code {
  font: 500 0.82rem/1.45 var(--mono);
  color: var(--text-strong);
}
.ok-copy {
  color: var(--text-soft);
}
.ok-copy code {
  color: var(--text-strong);
}
@media (max-width: 58rem) {
  .panes {
    grid-template-columns: 1fr;
  }
  .pane + .pane {
    border-left: none;
    border-top: 1px solid var(--border);
  }
}
</style>
