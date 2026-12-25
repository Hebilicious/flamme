<fragment lang="graphql">
fragment EntryArchive on Species {
  id
  flavor_text
  flavorEntries {
    version
    text
  }
}
</fragment>

<script setup vapor lang="ts">
import { useFittedContent } from '../fitted-content.js';
import { computed, ref, shallowRef } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import GameBadges from './GameBadges.vue';
import SpecimenDial from './SpecimenDial.vue';

const props = defineProps<{ readonly species: EntryArchive$key }>();
const { data: species } = useFragment(() => props.species, EntryArchive);
const entries = computed(() => species.value?.flavorEntries ?? []);
const index = ref(0);
const entry = computed(() => entries.value[index.value]);
const games = shallowRef<HTMLElement | null>(null);
useFittedContent(games, entries);
</script>

<template>
  <section
    v-if="species"
    class="chapter archive"
    aria-label="Pokédex entries"
    :class="{ single: entries.length <= 1 }"
  >
    <div class="record">
      <SpecimenDial :id="species.id" />
      <div class="transcript rail" aria-live="polite" aria-atomic="true">
        <span class="index">{{ String(index + 1).padStart(2, '0') }} / {{ entries.length }}</span>
        <GameBadges
          :version="entry?.version ?? 'Pokédex'"
          :size="22"
          :icons-only="entries.length > 1"
        />
        <p>{{ entry?.text ?? species.flavor_text }}</p>
      </div>
    </div>
    <div class="library" v-if="entries.length > 1">
      <h2 class="eyebrow">By game</h2>
      <div id="entry-list">
        <ol ref="games">
          <li v-for="(item, i) in entries" :key="item.version">
            <button type="button" :aria-pressed="index === i" @click="index = i">
              <span class="slot">{{ String(i + 1).padStart(2, '0') }}</span>
              <GameBadges :version="item.version" :size="20" />
            </button>
          </li>
        </ol>
      </div>
    </div>
  </section>
</template>

<style scoped>
.archive {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: clamp(20px, 4cqw, 72px);
  padding-inline: clamp(20px, 4cqw, 72px);
}
.archive.single {
  grid-template-columns: minmax(0, 44rem);
  justify-content: center;
}
.record {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.specimen-dial {
  width: min(100%, clamp(8rem, 100cqh - 27rem, 27rem));
}
.transcript {
  border-radius: 18px;
  padding: clamp(16px, 2cqw, 30px);
  box-shadow: var(--seam), var(--lift);
  background: linear-gradient(140deg, var(--ink-soft), var(--rail) 62%);
  min-height: 13rem;
  --game-outline: var(--on-rail);
}
.transcript .index {
  float: right;
  margin-inline-start: 12px;
  color: var(--rail-muted);
  font: 500 0.8125rem/1.5 var(--digits);
}
.transcript :deep(.editions) {
  display: flex;
  color: var(--signal);
  gap: 6px 16px;
}
.transcript :deep(.edition) {
  font-size: 0.9375rem;
}
.transcript p {
  margin-top: 16px;
  font: 400 clamp(1rem, 1.6cqw, 1.375rem)/1.5 var(--body);
  text-wrap: pretty;
}
.library {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding-block: 8px;
}
.library ol {
  list-style: none;
  margin: 0;
  padding: 0;
}
#entry-list {
  padding: 3px 8px 3px 3px;
  height: 0;
  flex: auto;
  min-height: 14rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) transparent;
}
li + li {
  margin-top: 4px;
}
.library button {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 52px;
  gap: 14px;
  text-align: start;
  background: var(--glass-face);
  border-radius: 10px;
  padding: 8px 12px;
  border: 1px solid var(--divider);
  box-shadow: var(--seam);
}
.slot {
  font: 600 0.8125rem var(--digits);
  color: var(--accent-ink);
}
.library button[aria-pressed='true'] {
  --ring: var(--contact);
  color: var(--on-rail);
  background: var(--rail);
  box-shadow:
    inset 4px 0 var(--type-color),
    var(--lift);
  --game-outline: var(--on-rail);
}
[aria-pressed='true'] .slot {
  color: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  .library button:hover {
    border-color: var(--accent-ink);
  }
  .library button[aria-pressed='false']:hover {
    background: var(--panel);
  }
}
@container scene (width < 45rem) {
  .archive {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    gap: 10px;
    padding: 12px;
  }
  .archive.single {
    grid-template-rows: 1fr;
  }
  .specimen-dial {
    width: clamp(4rem, 100cqh - 31rem, min(19cqh, 11rem));
  }
  .single .specimen-dial {
    width: min(80%, 38cqh);
  }
  .transcript {
    min-height: clamp(8rem, 100cqh - 25rem, 12rem);
    padding: 14px;
    border-radius: 12px;
  }
  .transcript :deep(.editions) {
    gap: 4px 8px;
  }
  .transcript :deep(.edition) {
    font-size: 0.8125rem;
  }
  .transcript p {
    font-size: 0.9375rem;
    margin-top: 8px;
    line-height: 1.4;
  }
  .transcript .index {
    font-size: 0.75rem;
  }
  .library {
    gap: 4px;
    padding: 0;
  }
  #entry-list {
    min-height: 6rem;
  }
  .library button {
    min-height: 46px;
    gap: 8px;
    padding: 6px 8px;
  }
}
.library [data-compact] button {
  min-height: 34px;
  padding-block: 2px;
}
[data-compact] li + li {
  margin-top: 2px;
}
.library [data-compact] :deep(.editions) {
  gap: 2px 8px;
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .transcript {
    padding-block: 7px;
  }
  .archive {
    gap: 6px;
  }
  #entry-list {
    min-height: 4rem;
  }
}
</style>
