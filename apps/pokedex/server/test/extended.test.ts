/**
 * Tests for the enriched Pokédex Edge GraphQL API and `data/pokedex-extended.json`.
 */
import { graphql } from 'graphql';
import { describe, expect, it } from 'vitest';

import { createContext } from '../context.js';
import { extendedIndex } from '../extended-dataset.js';
import { createSchema } from '../schema.js';

function entries(value: unknown, field: string): readonly unknown[] {
  if (!value || typeof value !== 'object') throw new Error('Missing ' + field);
  const rows: unknown = Reflect.get(value, field);
  if (!Array.isArray(rows)) throw new Error('Expected list for ' + field);
  return rows;
}

function hasId(value: unknown): value is { id: number } {
  return (
    typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'number'
  );
}

describe('enriched Pokédex Edge GraphQL API', () => {
  it('covers all 1,025 species with abilities, move metadata, evolution edges, and 3D forms', () => {
    expect(extendedIndex.speciesExtendedById.size).toBe(1025);
    expect(extendedIndex.data.abilityList.length).toBeGreaterThan(250);
    expect(Object.keys(extendedIndex.moveMetaBySlug)).toHaveLength(797);
    expect(extendedIndex.data.evolutionEdges.length).toBeGreaterThan(450);

    const charizard = extendedIndex.speciesExtendedById.get(6);
    expect(charizard?.genus).toBe('Flame Pokémon');
    expect(charizard?.japaneseName).toBe('リザードン');
    expect(charizard?.isStarter).toBe(true);
    expect(charizard?.models3d.some((m) => m.form === 'regular')).toBe(true);
  });

  it('resolves complete PokemonDB-grade dossier fields on Species', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const result = await graphql({
      schema,
      contextValue: context,
      source: `
        query CharizardDossier {
          species(id: 6) {
            id
            name
            baseStatTotal
            statRank
            statPercentile
            classification {
              genus
              japaneseName
              isStarter
              isLegendary
              color
              shape
            }
            abilities {
              isHidden
              slot
              ability {
                slug
                name
                shortEffect
                speciesCount
              }
            }
            training {
              captureRate
              catchProbability
              baseHappiness
              baseExperience
              growthRate
              evYield
            }
            breeding {
              eggGroups
              genderless
              malePercent
              femalePercent
              hatchCounter
              eggSteps
            }
            typeDefenses {
              type
              multiplier
              bucket
            }
            flavorEntries {
              version
              text
            }
            evolutionEdges {
              from { id name }
              to { id name }
              conditionText
            }
            media {
              artwork
              artworkShiny
              cryLatest
              has3d
              models3d {
                form
                label
                url
              }
            }
          }
        }
      `,
    });

    expect(result.errors).toBeUndefined();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const species = (result.data as { species: Record<string, unknown> }).species;
    expect(species['baseStatTotal']).toBe(534);
    expect(species['classification']).toMatchObject({
      genus: 'Flame Pokémon',
      japaneseName: 'リザードン',
      isStarter: true,
      isLegendary: false,
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const defenses = species['typeDefenses'] as {
      type: string;
      multiplier: number;
      bucket: string;
    }[];
    expect(defenses.find((d) => d.type === 'Rock')).toEqual({
      type: 'Rock',
      multiplier: 4,
      bucket: 'QuadWeak',
    });
    expect(defenses.find((d) => d.type === 'Ground')).toEqual({
      type: 'Ground',
      multiplier: 0,
      bucket: 'Immune',
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const edges = species['evolutionEdges'] as {
      from: { id: number };
      to: { id: number };
      conditionText: string;
    }[];
    expect(edges).toHaveLength(2);
    expect(edges[0]?.from.id).toBe(4);
    expect(edges[0]?.to.id).toBe(5);
    expect(edges[0]?.conditionText).toContain('16');
  });

  it('resolves Eevee branching evolution edges', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const result = await graphql({
      schema,
      contextValue: context,
      source: `{ species(id: 133) { evolutionEdges { from { id } to { id name } conditionText } } }`,
    });

    expect(result.errors).toBeUndefined();
    const edges = entries(result.data?.['species'], 'evolutionEdges').map((edge) => {
      if (
        !edge ||
        typeof edge !== 'object' ||
        !('from' in edge) ||
        !hasId(edge.from) ||
        !('to' in edge) ||
        !hasId(edge.to) ||
        !('conditionText' in edge) ||
        typeof edge.conditionText !== 'string'
      ) {
        throw new Error('Invalid evolution edge');
      }
      return { from: edge.from, to: edge.to, conditionText: edge.conditionText };
    });
    expect(edges).toHaveLength(8);
    expect(edges.every((edge) => edge.from.id === 133)).toBe(true);
    expect(edges.find((edge) => edge.to.id === 134)?.conditionText).toContain('Water Stone');
  });

  it('resolves abilities, moves, typeChart, and compareSpecies queries', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const result = await graphql({
      schema,
      contextValue: context,
      source: `
        query Compendiums {
          ability(slug: "intimidate") {
            slug
            name
            shortEffect
            speciesCount
            species { id name }
          }
          abilities(search: "levitate") { slug name }
          move(slug: "thunderbolt") {
            slug
            name
            type
            damageClass
            power
            accuracy
            pp
            shortEffect
            learnerCount
            learners(limit: 5) { id name }
          }
          moves(type: Electric, damageClass: Special, limit: 10) {
            slug
            name
            damageClass
          }
          typeChart { attack defense multiplier }
          compareSpecies(ids: [6, 9, 3]) { id name baseStatTotal }
        }
      `,
    });

    expect(result.errors).toBeUndefined();
    interface CompendiumsData {
      ability: { slug: string; name: string };
      abilities: { slug: string }[];
      move: { slug: string; name: string; damageClass: string; power: number };
      moves: { damageClass: string }[];
      typeChart: unknown[];
      compareSpecies: { id: number }[];
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const data = result.data as unknown as CompendiumsData;
    expect(data.ability).toMatchObject({ slug: 'intimidate', name: 'Intimidate' });
    expect(data.abilities.some((a) => a.slug === 'levitate')).toBe(true);
    expect(data.move).toMatchObject({
      slug: 'thunderbolt',
      name: 'Thunderbolt',
      damageClass: 'Special',
      power: 90,
    });
    expect(data.moves.every((m) => m.damageClass === 'Special')).toBe(true);
    expect(data.typeChart).toHaveLength(324);
    expect(data.compareSpecies.map((s) => s.id)).toEqual([6, 9, 3]);
  });

  it('persists battle party (deduped, max 6) and trainer field notes idempotently', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const setPartyResult = await graphql({
      schema,
      contextValue: context,
      source: `
        mutation SaveParty {
          setParty(ids: [6, 25, 6, 94, 149, 150, 248, 384]) {
            party { id name inParty }
          }
        }
      `,
    });
    expect(setPartyResult.errors).toBeUndefined();
    const party = entries(setPartyResult.data?.['setParty'], 'party').map((member) => {
      if (!hasId(member) || !('inParty' in member) || typeof member.inParty !== 'boolean') {
        throw new Error('Invalid party member');
      }
      return member;
    });
    expect(party.map((p) => p.id)).toEqual([6, 25, 94, 149, 150, 248]);
    expect(party.every((p) => p.inParty)).toBe(true);

    const setNoteResult = await graphql({
      schema,
      contextValue: context,
      source: `
        mutation SaveNote {
          setNote(id: 25, note: "Light Ball Volt Tackle sweeper") {
            note
            species { id note }
          }
        }
      `,
    });
    expect(setNoteResult.errors).toBeUndefined();
    expect(setNoteResult.data).toEqual({
      setNote: {
        note: 'Light Ball Volt Tackle sweeper',
        species: { id: 25, note: 'Light Ball Volt Tackle sweeper' },
      },
    });

    const clearNoteResult = await graphql({
      schema,
      contextValue: context,
      source: `mutation ClearNote { setNote(id: 25, note: "   ") { species { note } } }`,
    });
    expect(clearNoteResult.errors).toBeUndefined();
    expect(clearNoteResult.data).toEqual({ setNote: { species: { note: '' } } });

    const missingNoteResult = await graphql({
      schema,
      contextValue: context,
      source: `mutation MissingNote { setNote(id: 99999, note: "ignored") { species { id } note } }`,
    });
    expect(missingNoteResult.errors).toBeUndefined();
    expect(missingNoteResult.data).toEqual({ setNote: { species: null, note: '' } });
    expect(context.notes.has(99999)).toBe(false);

    const partyQueryResult = await graphql({
      schema,
      contextValue: context,
      source: `{ party { id } }`,
    });
    expect(partyQueryResult.errors).toBeUndefined();
    expect(partyQueryResult.data).toEqual({
      party: [{ id: 6 }, { id: 25 }, { id: 94 }, { id: 149 }, { id: 150 }, { id: 248 }],
    });
  });

  it('handles unknown slugs, move search filters, move metadata fields, and negative limits', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const res = await graphql({
      schema,
      contextValue: context,
      source: `
        query EdgeCases {
          missingAbility: ability(slug: "no-such-ability") { slug }
          allAbilities: abilities { slug }
          missingMove: move(slug: "no-such-move") { slug }
          searchedMoves: moves(search: "paralyze", type: Electric, damageClass: Special, offset: 0, limit: 5) {
            slug
            priority
            effectChance
            target
            learnerCount
            learners(offset: 0, limit: 2) { id }
          }
          quickAttack: move(slug: "quick-attack") {
            slug
            priority
            effectChance
            target
          }
          speciesMoves: species(id: 25) {
            inParty
            note
            moves(first: 2) {
              edges {
                node {
                  move {
                    slug
                    damageClass
                    priority
                    effectChance
                    shortEffect
                    target
                    learnerCount
                  }
                }
              }
            }
          }
        }
      `,
    });
    expect(res.errors).toBeUndefined();
    interface EdgeData {
      missingAbility: null;
      allAbilities: { slug: string }[];
      missingMove: null;
      searchedMoves: { slug: string; learnerCount: number }[];
      quickAttack: { priority: number; target: string };
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const edgeData = res.data as unknown as EdgeData;
    expect(edgeData.missingAbility).toBeNull();
    expect(edgeData.allAbilities.length).toBeGreaterThan(250);
    expect(edgeData.missingMove).toBeNull();
    expect(edgeData.searchedMoves.some((m) => m.slug === 'thunderbolt')).toBe(true);
    expect(edgeData.quickAttack.priority).toBe(1);

    const badMovesLimit = await graphql({
      schema,
      contextValue: context,
      source: `{ moves(limit: -1) { slug } }`,
    });
    expect(badMovesLimit.errors?.[0]?.message).toContain('non-negative');

    const badLearnersLimit = await graphql({
      schema,
      contextValue: context,
      source: `{ move(slug: "tackle") { learners(limit: -1) { id } } }`,
    });
    expect(badLearnersLimit.errors?.[0]?.message).toContain('non-negative');
  });

  it('resolves shiny pixel sprites and exact game/version-group learnset tags', async () => {
    const context = createContext();
    const schema = createSchema(context);

    const result = await graphql({
      schema,
      contextValue: context,
      source: `
        query ShinyAndGames {
          species(id: 25) {
            sprites {
              front
              back
              frontShiny
              backShiny
            }
            moves(generation: 1, first: 5) {
              edges {
                node {
                  generation
                  games
                  gameCodes
                  move { slug }
                }
              }
            }
          }
        }
      `,
    });
    expect(result.errors).toBeUndefined();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing GraphQL test response
    const species = result.data?.['species'] as {
      sprites: { frontShiny: string; backShiny: string };
      moves: { edges: { node: { games: string[]; gameCodes: string[] } }[] };
    };
    expect(species.sprites.frontShiny).toContain('/shiny/25.png');
    expect(species.sprites.backShiny).toContain('/back/shiny/25.png');
    expect(species.moves.edges.length).toBeGreaterThan(0);
    for (const edge of species.moves.edges) {
      expect(edge.node.games.length).toBeGreaterThan(0);
      expect(edge.node.gameCodes.length).toBe(edge.node.games.length);
    }
  });
});
