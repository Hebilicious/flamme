<script setup lang="ts">
/**
 * Secondary species biometrics screen (`/stats/[[id]]`), demonstrating reader-visible `@defer`.
 *
 * The nameplate, sprite, and types arrive in the initial payload so the reader sees who they opened
 * immediately, while `height`, `weight`, and `base_stats` stream in through the
 * `@defer(label: "biometrics")` patch under `<Deferred>`.
 */
import { computed, watch } from 'vue';

import { Deferred, useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';

import { BASE_STAT_KEYS } from '../../../../data/compact.js';
import SpeciesStatsQuery from '../../../documents/SpeciesStats.gql';
import Container from '../../../components/Container.vue';
import ErrorPanel from '../../../components/ErrorPanel.vue';
import NavLink from '../../../components/NavLink.vue';
import Panel from '../../../components/Panel.vue';
import Shimmer from '../../../components/Shimmer.vue';
import SpeciesPreviewNumber from '../../../components/SpeciesPreviewNumber.vue';
import SpeciesTypes from '../../../components/SpeciesTypes/SpeciesTypes.vue';
import Sprite from '../../../components/Sprite/Sprite.vue';
import { generationFromQuery, GENERATION_QUERY_KEY } from '../../../generation-filter.js';
import { rememberSpecies } from '../../../last-species.js';
import { speciesIdOf } from '../../../species-id.js';
import { speciesLocation } from '../../../species-path.js';

const STAT_LABELS: Readonly<Record<(typeof BASE_STAT_KEYS)[number], string>> = {
  hp: 'HP',
  attack: 'ATK',
  defense: 'DEF',
  'special-attack': 'SP.A',
  'special-defense': 'SP.D',
  speed: 'SPD',
};

const MAX_BASE_STAT = 255;

const route = useRoute();
const id = computed(() => speciesIdOf(route.params['id']));
const chosenGeneration = computed(() => generationFromQuery(route.query[GENERATION_QUERY_KEY]));

watch(id, rememberSpecies, { immediate: true });

const query = useQuery(SpeciesStatsQuery, () => ({ id: id.value }));
const { data, errors, fetching, refetch } = query;

const species = computed(() => data.value?.species ?? null);

const biometrics = computed(() => {
  const value = species.value;
  if (value === null) {
    return null;
  }
  const height = value.height;
  const weight = value.weight;
  const rawBaseStats = value.base_stats;
  if (height === undefined || weight === undefined || rawBaseStats === undefined) {
    return null;
  }
  const rawStats =
    typeof rawBaseStats === 'object' && rawBaseStats !== null
      ? (rawBaseStats as Readonly<Record<string, unknown>>)
      : {};
  const stats = BASE_STAT_KEYS.map((key) => {
    const raw = rawStats[key];
    const amount = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    return {
      key,
      label: STAT_LABELS[key],
      value: amount,
      percent: Math.min(100, Math.round((amount / MAX_BASE_STAT) * 100)),
    };
  });
  return {
    heightMeters: `${(height / 10).toFixed(1)} m`,
    weightKilograms: `${(weight / 10).toFixed(1)} kg`,
    stats,
  };
});

const failed = computed(
  () => species.value === null && !fetching.value && (errors.value?.length ?? 0) > 0,
);
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <Container v-else :data-species-id="id">
    <Panel side="left" id="stats-species-panel" title="Species">
      <template #actions>
        <NavLink
          :to="speciesLocation(id, chosenGeneration)"
          class="back-link"
          data-testid="back-to-species"
        >
          species
        </NavLink>
      </template>

      <p class="nameplate">
        <Shimmer v-if="species === null" width="60%" height="1.4rem" />
        <span v-else class="species-heading" data-testid="stats-species-name">{{
          species.name
        }}</span>
        <SpeciesPreviewNumber :value="species?.pokedexNumber ?? '-'" />
      </p>

      <div class="species-sprite-frame sprite-panel">
        <Sprite id="stats-sprite" :species="species" class="species-sprite" :eager="true" />
      </div>

      <SpeciesTypes :species="species" />
    </Panel>

    <Panel side="right" id="biometrics-panel" title="Biometrics">
      <Deferred :result="query" label="biometrics">
        <template #default>
          <div v-if="biometrics !== null" class="biometrics" data-testid="biometrics-ready">
            <dl class="measures">
              <div class="measure">
                <dt>height</dt>
                <dd data-testid="species-height">{{ biometrics.heightMeters }}</dd>
              </div>
              <div class="measure">
                <dt>weight</dt>
                <dd data-testid="species-weight">{{ biometrics.weightKilograms }}</dd>
              </div>
            </dl>
            <dl class="base-stats" data-testid="base-stats">
              <div v-for="stat in biometrics.stats" :key="stat.key" class="stat-row">
                <dt>{{ stat.label }}</dt>
                <dd class="stat-bar-cell">
                  <span class="stat-track" aria-hidden="true">
                    <span class="stat-fill" :style="{ width: `${String(stat.percent)}%` }"></span>
                  </span>
                  <span class="stat-value" :data-testid="`stat-${stat.key}`">{{ stat.value }}</span>
                </dd>
              </div>
            </dl>
          </div>
        </template>
        <template #fallback="{ failed: patchFailed }">
          <div class="biometrics-fallback" data-testid="biometrics-pending">
            <p v-if="patchFailed" class="fallback-note" data-testid="biometrics-failed">
              Biometrics patch did not arrive.
            </p>
            <template v-else>
              <div class="measures-skeleton">
                <div class="measure-skeleton"><Shimmer width="65%" height="1.5rem" /></div>
                <div class="measure-skeleton"><Shimmer width="65%" height="1.5rem" /></div>
              </div>
              <div class="stats-skeleton">
                <Shimmer v-for="key in BASE_STAT_KEYS" :key="key" width="100%" height="1.25rem" />
              </div>
            </template>
          </div>
        </template>
      </Deferred>
    </Panel>
  </Container>
</template>

<style scoped>
.back-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 1.6rem;
  padding: 0 0.5rem;
  border: 2px solid var(--ink-soft);
  border-radius: 3px;
  background: var(--ink-soft);
  color: white;
  font-family: var(--readout);
  font-size: 1rem;
  line-height: 1;
  text-transform: uppercase;
  user-select: none;
}
.back-link:hover {
  background: var(--lcd);
  color: var(--ink);
}
.back-link:active {
  background: var(--lcd-dim);
  color: var(--ink);
}
.nameplate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  min-height: 2.45rem;
}
.species-heading {
  font-family: var(--readout);
  font-size: 1.7rem;
  line-height: 1.1;
}
.nameplate .dex-number {
  font-size: 1.5rem;
  line-height: 1;
  white-space: nowrap;
  min-width: 7ch;
  text-align: right;
}
.nameplate .dex-number::before {
  content: 'No.';
}
.species-sprite-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 10.5rem;
  min-height: 6rem;
  margin: 0.4rem 0 0;
  flex: 0 0 auto;
}
.species-sprite {
  height: 100%;
  aspect-ratio: 1 / 1;
  min-height: 0;
}
.biometrics,
.biometrics-fallback {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.measures,
.measures-skeleton {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
  margin: 0;
}
.measure,
.measure-skeleton {
  padding: 0.3rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  font-family: var(--readout);
}
.measure-skeleton {
  padding: 0.55rem 0.5rem;
}
.measure dt {
  font-size: 1rem;
  line-height: 1.1;
  text-transform: uppercase;
  opacity: 0.75;
}
.measure dd {
  margin: 0.15rem 0 0;
  font-size: 1.5rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.base-stats,
.stats-skeleton {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin: 0;
  padding: 0.4rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
}
.stats-skeleton {
  gap: 0.45rem;
  padding: 0.45rem 0.5rem;
}
.stat-row {
  display: grid;
  grid-template-columns: 3.5rem minmax(0, 1fr);
  align-items: center;
  gap: 0.5rem;
  font-family: var(--readout);
  font-size: 1.2rem;
  line-height: 1.25;
}
.stat-bar-cell {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 3ch;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}
.stat-track {
  display: block;
  height: 0.75rem;
  border: 2px solid var(--outline);
  border-radius: 2px;
  background: rgb(0 0 0 / 12%);
  overflow: hidden;
}
.stat-fill {
  display: block;
  height: 100%;
  background: var(--outline);
}
.stat-value {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.fallback-note {
  margin: 0;
  padding: 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  font-family: var(--readout);
  font-size: 1.2rem;
}
</style>
