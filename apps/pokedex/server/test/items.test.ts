/**
 * The item and Pokémon Champions data through the API: every item resolves, the Champions rules hold
 * for a species in each state, and the two generated files agree with the rest of the dataset.
 */
import { readFileSync } from 'node:fs';

import { graphql } from 'graphql';
import { describe, expect, it } from 'vitest';

import { dataset } from '../dataset.js';
import { champions, items } from '../item-dataset.js';
import { createSchema } from '../schema.js';

const schema = createSchema();

async function ask(source: string): Promise<unknown> {
  const { data, errors } = await graphql({ schema, source });
  expect(errors).toBeUndefined();
  return JSON.parse(JSON.stringify(data));
}

describe('items', () => {
  it('serves one item with its effect, its Champions legality and what evolves with it', async () => {
    expect(
      await ask(`{ item(slug: "kings-rock") {
        name group cost inChampions megaSpecies { name } evolves { from { name } to { name } }
      } }`),
    ).toEqual({
      item: {
        name: "King's Rock",
        group: 'Held',
        cost: 5000,
        inChampions: true,
        megaSpecies: null,
        evolves: [
          { from: { name: 'Poliwhirl' }, to: { name: 'Politoed' } },
          { from: { name: 'Slowpoke' }, to: { name: 'Slowking' } },
        ],
      },
    });
    expect(await ask('{ item(slug: "nothing") { name } }')).toEqual({ item: null });
  });

  it('filters by words, group and Champions legality', async () => {
    expect(
      await ask('{ items(search: "charizard", group: MegaStones, champions: true) { name } }'),
    ).toEqual({ items: [{ name: 'Charizardite X' }, { name: 'Charizardite Y' }] });
    expect(await ask('{ items(search: "kings rock") { name } }')).toEqual({
      items: [{ name: "King's Rock" }],
    });
    expect(items.filter((item) => item.inChampions)).toHaveLength(178);
  });

  it('gives every item its own cell in the icon sheet', () => {
    const sheet = readFileSync(new URL('../../public/items.webp', import.meta.url));
    const width = 1 + sheet.readUIntLE(24, 3);
    const height = 1 + sheet.readUIntLE(27, 3);
    expect(width).toBe(32 * 48);
    expect(height).toBe(Math.ceil(items.length / 32) * 48);
    expect(new Set(items.map((item) => item.slug)).size).toBe(items.length);
  });
});

describe('Pokémon Champions', () => {
  it('tells a published move list from a pending one and from a species that is not in the game', async () => {
    const answer = await ask(`{
      charizard: species(id: 6) { champions { status moves { slug } megaStones { name } } }
      heatran: species(id: 485) { champions { status moves { slug } megaStones { name } } }
      caterpie: species(id: 10) { champions { status moves { slug } megaStones { name } } }
    }`);
    expect(answer).toMatchObject({
      charizard: {
        champions: {
          status: 'Ready',
          megaStones: [{ name: 'Charizardite X' }, { name: 'Charizardite Y' }],
        },
      },
      heatran: { champions: { status: 'MovesPending', megaStones: [{ name: 'Heatranite' }] } },
      caterpie: { champions: { status: 'Absent', megaStones: [] } },
    });
    expect(champions.learnsets.get(6)).toHaveLength(72);
  });

  it('knows every species and every move it names', () => {
    for (const id of champions.dex) expect(dataset.species[id - 1]?.id).toBe(id);
    const unknown = new Set(
      [...champions.learnsets.values()].flat().filter((slug) => dataset.moves[slug] === undefined),
    );
    expect([...unknown]).toEqual([]);
    expect([...champions.learnsets.keys()].filter((id) => !champions.dex.has(id))).toEqual([]);
  });
});
