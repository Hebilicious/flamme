/**
 * Unit tests for hardware theme storage resilience, stat tiers, Japanese search ranking,
 * and transport error telemetry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';

import { indexSpecies, speciesRanker, statTier, statValue } from '../src/dex-index.js';
import type { DexNode } from '../src/dex-types.js';
import {
  instrumentTransport,
  resetTelemetry,
  setActiveSpecimenTypes,
  telemetryFor,
  useFlammeTelemetry,
} from '../src/telemetry.js';
import { createAppClient } from '../src/client.js';
import { initHardwareTheme, setHardwareTheme, useHardwareTheme } from '../src/theme-store.js';

function makeNode(overrides: Partial<DexNode> = {}): DexNode {
  return {
    id: 1,
    name: 'Bulbasaur',
    types: ['Grass', 'Poison'],
    generation: 1,
    baseStatTotal: 318,
    base_stats: {
      hp: 45,
      attack: 49,
      defense: 49,
      'special-attack': 65,
      'special-defense': 65,
      speed: 45,
    },
    classification: {
      genus: 'Seed Pokémon',
      japaneseName: 'フシギダネ',
      isStarter: true,
      isLegendary: false,
      isMythical: false,
      isBaby: false,
      isUltraBeast: false,
      isParadox: false,
    },
    media: { has3d: true },
    ' $fragments': {
      DexRow: { parent: 'Species:1', variables: {} },
      SpriteInfo: { parent: 'Species:1', variables: {} },
    },
    ...overrides,
  };
}

const failTransport: TransportFn = async () => {
  throw new Error('offline');
};

describe('theme-store', () => {
  beforeEach(() => {
    localStorage.clear();
    setHardwareTheme('crimson');
  });

  it('persists, initializes, and tolerates storage errors', () => {
    const store = useHardwareTheme();
    expect(store.theme.value).toBe('crimson');
    expect(document.documentElement.dataset['theme']).toBe('crimson');

    setHardwareTheme('obsidian');
    expect(document.documentElement.dataset['theme']).toBe('obsidian');
    expect(localStorage.getItem('flamme.pokedex.theme.v1')).toBe('obsidian');

    delete document.documentElement.dataset['theme'];
    initHardwareTheme();
    expect(document.documentElement.dataset['theme']).toBe('obsidian');

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => setHardwareTheme('crimson')).not.toThrow();
    spy.mockRestore();
  });
});

describe('telemetry', () => {
  afterEach(() => {
    resetTelemetry();
  });

  it('records failed wire requests and active specimen typing', async () => {
    resetTelemetry();
    const hud = useFlammeTelemetry();

    setActiveSpecimenTypes('Water', 'Flying');
    expect(hud.activeType.value).toBe('water');
    expect(hud.activeSecondaryType.value).toBe('flying');
    setActiveSpecimenTypes(null);
    expect(hud.activeType.value).toBe('fire');
    expect(hud.activeSecondaryType.value).toBeNull();

    const req: TransportRequest = {
      operationName: 'Info',
      hash: 'h',
      query: '{ species(id: 1) { id } }',
      variables: { id: 1 },
      artifact: {
        name: 'Info',
        kind: 'query',
        hash: 'h',
        raw: '',
        rootType: 'Query',
        stripVariables: [],
        pluginData: {},
        selection: { fields: {} },
      },
    };
    const wrappedFail = instrumentTransport(failTransport);
    await expect(wrappedFail(req, new AbortController().signal)).rejects.toThrow('offline');
    expect(hud.totalRequests.value).toBe(1);
    expect(hud.events.value[0]?.status).toBe('error');
  });

  it('isolates telemetry stores across coexisting clients', () => {
    const first = createAppClient({ fetch: failTransport });
    const second = createAppClient({ fetch: failTransport });
    const firstStore = telemetryFor(first.client);
    const secondStore = telemetryFor(second.client);

    expect(firstStore).not.toBe(secondStore);
    firstStore.recordLocalRead();
    firstStore.setActiveSpecimenTypes('Electric', 'Steel');

    expect(firstStore.localCacheReads.value).toBe(1);
    expect(firstStore.activeType.value).toBe('electric');
    expect(firstStore.activeSecondaryType.value).toBe('steel');
    expect(secondStore.localCacheReads.value).toBe(0);
    expect(secondStore.activeType.value).toBe('normal');
    expect(secondStore.activeSecondaryType.value).toBeNull();
  });
});

describe('dex-index helpers', () => {
  it('computes stat values, tiers, and Japanese search ranking', () => {
    expect(statValue(null, 'hp')).toBeNull();
    expect(statValue({ hp: 100 }, 'hp')).toBe(100);
    expect(statValue({ hp: 'bad' }, 'hp')).toBeNull();

    expect(statTier(30)).toBe('low');
    expect(statTier(60)).toBe('fair');
    expect(statTier(90)).toBe('average');
    expect(statTier(110)).toBe('good');
    expect(statTier(130)).toBe('high');
    expect(statTier(180)).toBe('elite');

    const bulbasaur = indexSpecies(makeNode());
    const charizard = indexSpecies(
      makeNode({
        id: 6,
        name: 'Charizard',
        classification: {
          genus: 'Flame Pokémon',
          japaneseName: 'リザードン',
          isStarter: true,
          isLegendary: false,
          isMythical: false,
          isBaby: false,
          isUltraBeast: false,
          isParadox: false,
        },
      }),
    );

    expect(speciesRanker('リザードン')(charizard)).toBe(0);
    expect(speciesRanker('リザードン')(bulbasaur)).toBe(-1);
    expect(speciesRanker('リザー')(charizard)).toBe(1);
    expect(speciesRanker('ザード')(charizard)).toBe(2);
  });
});
