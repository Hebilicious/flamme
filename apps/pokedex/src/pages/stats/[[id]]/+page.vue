<script setup vapor lang="ts">
import { computed, watch } from 'vue';
import { useDeferred, useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatHeight, formatWeight } from '../../../../shared/type-chart.js';
import SpeciesStatsQuery from '../../../documents/SpeciesStats.gql';
import ErrorPanel from '../../../components/ErrorPanel.vue';
import NavLink from '../../../components/NavLink.vue';
import Shimmer from '../../../components/Shimmer.vue';
import SpeciesPreviewNumber from '../../../components/SpeciesPreviewNumber.vue';
import SpeciesTypes from '../../../components/SpeciesTypes/SpeciesTypes.vue';
import Sprite from '../../../components/Sprite/Sprite.vue';
import StatsCalculator from '../../../components/StatsCalculator.vue';
import { generationFromQuery, GENERATION_QUERY_KEY } from '../../../generation-filter.js';
import { rememberSpecies } from '../../../last-species.js';
import { speciesIdOf } from '../../../species-id.js';
import { speciesLocation } from '../../../species-path.js';
import { useFlammeTelemetry } from '../../../telemetry.js';

const route = useRoute();
const id = computed(() => speciesIdOf(route.params['id']));
const chosenGeneration = computed(() => generationFromQuery(route.query[GENERATION_QUERY_KEY]));
watch(id, rememberSpecies, { immediate: true });
const query = useQuery(SpeciesStatsQuery, () => ({ id: id.value }));
const { data, errors, fetching, refetch } = query;
const biometricsBoundary = useDeferred(query, 'biometrics');
const species = computed(() => (data.value?.species?.id === id.value ? data.value.species : null));
const { activeType, stream } = useFlammeTelemetry();
watch(
  [query.hasNext, biometricsBoundary.status],
  ([more, state], [wasStreaming]) => {
    if (more || wasStreaming) {
      const label = biometricsBoundary.failed.value ? 'failed' : state;
      stream.value = 'Initial result · biometrics ' + label + (more ? '' : ' · stream ended');
    }
  },
  { flush: 'sync' },
);
const biometrics = computed(() => {
  const value = species.value;
  if (
    value?.height === undefined ||
    value.weight === undefined ||
    value.base_stats === undefined ||
    !biometricsBoundary.ready.value
  )
    return null;
  return {
    height: formatHeight(value.height),
    weight: formatWeight(value.weight),
    stats: value.base_stats,
  };
});
const failed = computed(() => !species.value && !fetching.value && !!errors.value?.length);
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <div v-else class="dossier biometrics" :data-species-id="id">
    <section class="chapter identity" id="stats-species-panel">
      <header class="chapter-head">
        <NavLink
          :to="speciesLocation(id, chosenGeneration)"
          class="key"
          data-testid="back-to-species"
          >‹ Species</NavLink
        >
        <SpeciesPreviewNumber :value="species?.pokedexNumber ?? '-'" />
      </header>
      <div class="species-sprite-frame rail" :data-type="activeType">
        <div class="aura"></div>
        <Sprite id="stats-sprite" :species="species" class="species-sprite" :eager="true" />
      </div>
      <Shimmer v-if="!species" width="60%" height="2rem" />
      <h1 v-else data-testid="stats-species-name">{{ species.name }}</h1>
      <SpeciesTypes :species="species" />
    </section>
    <section class="chapter" id="biometrics-panel">
      <header class="chapter-head">
        <h2>Biometrics</h2>
        <span class="eyebrow">{{ biometrics ? 'Measured' : 'Scanning' }}</span>
      </header>
      <div v-if="biometrics" data-testid="biometrics-ready">
        <dl class="measures">
          <div>
            <dt>Height</dt>
            <dd>
              <b data-testid="species-height">{{ biometrics.height.metric }}</b> <small>{{
                biometrics.height.imperial
              }}</small>
            </dd>
          </div>
          <div>
            <dt>Weight</dt>
            <dd>
              <b data-testid="species-weight">{{ biometrics.weight.metric }}</b> <small>{{
                biometrics.weight.imperial
              }}</small>
            </dd>
          </div>
        </dl>
        <StatsCalculator :key="id" :stats="biometrics.stats" />
      </div>
      <div v-else data-testid="biometrics-pending">
        <div v-if="biometricsBoundary.failed.value" data-testid="biometrics-failed" role="alert">
          <p>Biometrics patch did not arrive.</p>
          <button class="key" type="button" @click="refetch()">Retry measurements</button>
        </div>
        <template v-else>
          <div class="measures">
            <div v-for="n in 2" :key="n"><Shimmer width="72%" height="1.5rem" /></div>
          </div>
          <div class="scanning"><Shimmer v-for="n in 6" :key="n" height="18px" /></div>
        </template>
      </div>
    </section>
  </div>
</template>

<style src="../../../dossier.css"></style>

<style scoped>
.biometrics {
  display: grid;
  grid-template-columns: minmax(0, 34fr) minmax(0, 66fr);
  gap: var(--section-gap);
}
.identity {
  text-align: center;
}
.identity h1 {
  font: 700 var(--screen-title) var(--display);
  overflow-wrap: anywhere;
  letter-spacing: -0.045em;
}
.identity :deep(.species-types) {
  justify-content: center;
}
.species-sprite-frame {
  display: grid;
  place-items: center;
  position: relative;
  border-radius: 8px;
  margin-bottom: 20px;
  height: clamp(220px, 32vw, 355px);
}
.species-sprite {
  width: min(96%, 288px);
  aspect-ratio: 1;
}
.measures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding-bottom: 16px;
}
.measures > div {
  background: var(--deck);
  border-radius: var(--radius);
  padding: 10px 12px;
  min-height: 72px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
dt {
  font-size: 0.8125rem;
  color: var(--muted);
}
dd {
  font: 600 1.125rem var(--digits);
}
.scanning {
  display: grid;
  grid-auto-rows: 48px;
  align-items: center;
  padding-block: 92px 60px;
}
@media (max-width: 48rem) {
  .biometrics {
    grid-template-columns: minmax(0, 1fr);
  }
  .species-sprite-frame {
    height: 200px;
  }
  .species-sprite {
    width: 192px;
  }
  .measures small {
    display: block;
  }
}
</style>
