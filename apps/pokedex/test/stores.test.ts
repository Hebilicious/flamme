/**
 * Unit tests for hardware themes, offline Battle Party & Trainer Notes store, Flamme telemetry
 * transport instrumentation, and dex index ranking/sorting helpers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransportFn, TransportRequest } from '@flamme-graphql/runtime';

import {
  indexSpecies,
  selectSpecies,
  speciesRanker,
  statTier,
  statValue,
} from '../src/dex-index.js';
import type { DexNode } from '../src/dex-types.js';
import {
  clearParty,
  MAX_PARTY_SLOTS,
  removePartyMember,
  resetPartyStore,
  saveTrainerNote,
  setPartyIds,
  togglePartyMember,
  trainerNoteOf,
  usePartyStore,
} from '../src/party-store.js';
import {
  instrumentTransport,
  recordLocalRead,
  resetTelemetry,
  setActiveSpecimenTypes,
  useFlammeTelemetry,
} from '../src/telemetry.js';
import {
  cycleHardwareTheme,
  initHardwareTheme,
  setHardwareTheme,
  useHardwareTheme,
} from '../src/theme-store.js';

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

describe('theme-store', () => {
  beforeEach(() => {
    localStorage.clear();
    setHardwareTheme('crimson');
  });

  it('persists, initializes, and cycles hardware themes', () => {
    const store = useHardwareTheme();
    expect(store.theme.value).toBe('crimson');
    expect(document.documentElement.dataset['theme']).toBe('crimson');

    expect(cycleHardwareTheme()).toBe('obsidian');
    expect(document.documentElement.dataset['theme']).toBe('obsidian');
    expect(localStorage.getItem('flamme.pokedex.theme.v1')).toBe('obsidian');

    expect(cycleHardwareTheme()).toBe('olive');
    expect(cycleHardwareTheme()).toBe('crimson');

    delete document.documentElement.dataset['theme'];
    initHardwareTheme();
    expect(document.documentElement.dataset['theme']).toBe('crimson');
  });

  it('survives storage write errors gracefully', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => setHardwareTheme('obsidian')).not.toThrow();
    spy.mockRestore();
  });
});

describe('party-store', () => {
  beforeEach(() => {
    localStorage.clear();
    resetPartyStore();
  });

  it('manages up to 6 unique party slots and trainer notes', () => {
    const store = usePartyStore();
    expect(store.count.value).toBe(0);
    expect(store.isFull.value).toBe(false);

    expect(togglePartyMember(6)).toBe(true);
    expect(store.inParty(6)).toBe(true);
    expect(togglePartyMember(6)).toBe(false);
    expect(store.inParty(6)).toBe(false);

    setPartyIds([1, 4, 7, 25, 94, 149, 150, 1]);
    expect(store.partyIds.value).toEqual([1, 4, 7, 25, 94, 149]);
    expect(store.count.value).toBe(MAX_PARTY_SLOTS);
    expect(store.isFull.value).toBe(true);
    expect(togglePartyMember(150)).toBe(false);

    removePartyMember(25);
    expect(store.partyIds.value).toEqual([1, 4, 7, 94, 149]);
    clearParty();
    expect(store.partyIds.value).toEqual([]);

    saveTrainerNote(25, 'Volt Tackle lead');
    expect(trainerNoteOf(25)).toBe('Volt Tackle lead');
    expect(store.noteOf(25)).toBe('Volt Tackle lead');
    saveTrainerNote(25, '   ');
    expect(trainerNoteOf(25)).toBe('');
  });

  it('tolerates localStorage write failures', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => setPartyIds([1])).not.toThrow();
    expect(() => saveTrainerNote(1, 'note')).not.toThrow();
    spy.mockRestore();
  });
});

const okTransport: TransportFn = async () => ({ data: { ok: true } });
const failTransport: TransportFn = async () => {
  throw new Error('offline');
};

describe('telemetry', () => {
  afterEach(() => {
    resetTelemetry();
  });

  it('tracks wire requests, errors, local reads, and active specimen typing', async () => {
    resetTelemetry();
    const hud = useFlammeTelemetry();
    expect(hud.averageLatencyMs.value).toBe(0);
    expect(hud.lastEvent.value).toBeNull();

    recordLocalRead();
    expect(hud.localCacheReads.value).toBe(1);

    setActiveSpecimenTypes('Water', 'Flying');
    expect(hud.activeType.value).toBe('water');
    expect(hud.activeSecondaryType.value).toBe('flying');
    setActiveSpecimenTypes(null);
    expect(hud.activeType.value).toBe('fire');
    expect(hud.activeSecondaryType.value).toBeNull();

    const wrappedOk = instrumentTransport(okTransport);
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
    await wrappedOk(req, new AbortController().signal);
    expect(hud.totalRequests.value).toBe(1);
    expect(hud.totalBytes.value).toBeGreaterThan(0);
    expect(hud.lastEvent.value?.status).toBe('ok');
    expect(hud.averageLatencyMs.value).toBeGreaterThanOrEqual(0);

    const wrappedFail = instrumentTransport(failTransport);
    await expect(wrappedFail(req, new AbortController().signal)).rejects.toThrow('offline');
    expect(hud.totalRequests.value).toBe(2);
    expect(hud.lastEvent.value?.status).toBe('error');
  });
});

describe('dex-index helpers', () => {
  it('computes stat values, tiers, Japanese ranking, and multi-column sorting', () => {
    expect(statValue(null, 'hp')).toBeNull();
    expect(statValue({ hp: 100 }, 'hp')).toBe(100);
    expect(statValue({ hp: 'bad' }, 'hp')).toBeNull();

    expect(statTier(30)).toBe('low');
    expect(statTier(60)).toBe('fair');
    expect(statTier(90)).toBe('average');
    expect(statTier(110)).toBe('good');
    expect(statTier(130)).toBe('high');
    expect(statTier(180)).toBe('elite');

    const entries = [
      indexSpecies(makeNode({ id: 1, name: 'Bulbasaur', baseStatTotal: 318 })),
      indexSpecies(
        makeNode({
          id: 6,
          name: 'Charizard',
          types: ['Fire', 'Flying'],
          baseStatTotal: 534,
          base_stats: null,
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
          media: { has3d: false },
        }),
      ),
    ];

    const jpExact = speciesRanker('リザードン');
    expect(jpExact(entries[1]!)).toBe(0);
    expect(jpExact(entries[0]!)).toBe(-1);
    expect(speciesRanker('リザー')(entries[1]!)).toBe(1);
    expect(speciesRanker('ザード')(entries[1]!)).toBe(2);

    const byName = selectSpecies(
      entries,
      {
        search: '',
        type: null,
        type2: null,
        generation: null,
        flags: [],
        fav: false,
        party: false,
        view: 'table',
        sort: [{ key: 'name', desc: true }],
      },
      [],
    );
    expect(byName.map((n) => n.id)).toEqual([6, 1]);

    const byHp = selectSpecies(
      entries,
      {
        search: '',
        type: null,
        type2: null,
        generation: null,
        flags: ['3d'],
        fav: false,
        party: false,
        view: 'table',
        sort: [{ key: 'hp', desc: true }],
      },
      [],
    );
    expect(byHp.map((n) => n.id)).toEqual([1]);

    const byGen = selectSpecies(
      entries,
      {
        search: '',
        type: null,
        type2: null,
        generation: null,
        flags: [],
        fav: false,
        party: false,
        view: 'table',
        sort: [
          { key: 'gen', desc: false },
          { key: 'hp', desc: false },
        ],
      },
      [],
    );
    expect(byGen.map((n) => n.id)).toEqual([1, 6]);
  });
});
