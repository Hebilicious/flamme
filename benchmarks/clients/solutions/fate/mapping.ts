import { readFileSync } from 'node:fs';

export const fateGraphQL = {
  schema: readFileSync('./schema.graphql', 'utf8'),
  roots: { card: {} },
  mutations: { 'card.rename': { entity: 'Card', field: 'renameCard', inputArg: false } },
} as const;
