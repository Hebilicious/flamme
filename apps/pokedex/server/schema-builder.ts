/**
 * Pure (runtime-agnostic) schema builder for the Pokédex Edge GraphQL API.
 *
 * Kept free of `node:fs` so Cloudflare Workers can bundle the SDL via Vite's `?raw` import while
 * Node hosts (`server/schema.ts`) continue loading `server/schema.graphql` from disk.
 */
import { buildSchema, isObjectType, type GraphQLFieldResolver, type GraphQLSchema } from 'graphql';

import { createContext, type PokedexContext } from './context.js';
import { createResolvers } from './resolvers.js';

function objectTypeField(schema: GraphQLSchema, typeName: string, fieldName: string) {
  const type = schema.getType(typeName);
  if (!isObjectType(type)) {
    throw new Error(`Schema is missing object type ${typeName}`);
  }
  const field = type.getFields()[fieldName];
  if (field === undefined) {
    throw new Error(`Schema is missing field ${typeName}.${fieldName}`);
  }
  return field;
}

/** Attaches one typed field resolver without casts. */
function attach<TSource, TArgs>(
  schema: GraphQLSchema,
  typeName: string,
  fieldName: string,
  fieldResolver: GraphQLFieldResolver<TSource, PokedexContext, TArgs>,
): void {
  objectTypeField(schema, typeName, fieldName).resolve = fieldResolver;
}

function applyResolvers(schema: GraphQLSchema, context: PokedexContext): void {
  const resolvers = createResolvers(context);

  const subscriptionField = objectTypeField(schema, 'Subscription', 'speciesFavoriteToggled');
  const speciesFavoriteToggled = resolvers.Subscription.speciesFavoriteToggled;
  subscriptionField.subscribe = speciesFavoriteToggled.subscribe;
  subscriptionField.resolve = speciesFavoriteToggled.resolve;

  attach(schema, 'Query', 'species', resolvers.Query.species);
  attach(schema, 'Query', 'speciesList', resolvers.Query.speciesList);
  attach(schema, 'Query', 'speciesListCount', resolvers.Query.speciesListCount);
  attach(schema, 'Query', 'types', resolvers.Query.types);
  attach(schema, 'Query', 'speciesCount', resolvers.Query.speciesCount);
  attach(schema, 'Query', 'pokemon', resolvers.Query.pokemon);
  attach(schema, 'Query', 'favorites', resolvers.Query.favorites);
  attach(schema, 'Query', 'ability', resolvers.Query.ability);
  attach(schema, 'Query', 'abilities', resolvers.Query.abilities);
  attach(schema, 'Query', 'move', resolvers.Query.move);
  attach(schema, 'Query', 'moves', resolvers.Query.moves);
  attach(schema, 'Query', 'items', resolvers.Query.items);
  attach(schema, 'Query', 'item', resolvers.Query.item);
  attach(schema, 'Query', 'typeChart', resolvers.Query.typeChart);
  attach(schema, 'Query', 'party', resolvers.Query.party);
  attach(schema, 'Query', 'compareSpecies', resolvers.Query.compareSpecies);

  attach(schema, 'Mutation', 'toggleFavorite', resolvers.Mutation.toggleFavorite);
  attach(schema, 'Mutation', 'setFavorite', resolvers.Mutation.setFavorite);
  attach(schema, 'Mutation', 'setParty', resolvers.Mutation.setParty);
  attach(schema, 'Mutation', 'setNote', resolvers.Mutation.setNote);

  attach(schema, 'Species', 'pokedexNumber', resolvers.Species.pokedexNumber);
  attach(schema, 'Species', 'name', resolvers.Species.name);
  attach(schema, 'Species', 'types', resolvers.Species.types);
  attach(schema, 'Species', 'sprites', resolvers.Species.sprites);
  attach(schema, 'Species', 'favorite', resolvers.Species.favorite);
  attach(schema, 'Species', 'evolution_chain', resolvers.Species.evolution_chain);
  attach(schema, 'Species', 'moves', resolvers.Species.moves);
  attach(schema, 'Species', 'baseStatTotal', resolvers.Species.baseStatTotal);
  attach(schema, 'Species', 'statRank', resolvers.Species.statRank);
  attach(schema, 'Species', 'statPercentile', resolvers.Species.statPercentile);
  attach(schema, 'Species', 'classification', resolvers.Species.classification);
  attach(schema, 'Species', 'abilities', resolvers.Species.abilities);
  attach(schema, 'Species', 'training', resolvers.Species.training);
  attach(schema, 'Species', 'breeding', resolvers.Species.breeding);
  attach(schema, 'Species', 'typeDefenses', resolvers.Species.typeDefenses);
  attach(schema, 'Species', 'flavorEntries', resolvers.Species.flavorEntries);
  attach(schema, 'Species', 'evolutionEdges', resolvers.Species.evolutionEdges);
  attach(schema, 'Species', 'media', resolvers.Species.media);
  attach(schema, 'Species', 'inParty', resolvers.Species.inParty);
  attach(schema, 'Species', 'note', resolvers.Species.note);
  attach(schema, 'Species', 'champions', resolvers.Species.champions);

  attach(schema, 'Move', 'slug', resolvers.Move.slug);
  attach(schema, 'Move', 'type', resolvers.Move.type);
  attach(schema, 'Move', 'damageClass', resolvers.Move.damageClass);
  attach(schema, 'Move', 'priority', resolvers.Move.priority);
  attach(schema, 'Move', 'effectChance', resolvers.Move.effectChance);
  attach(schema, 'Move', 'shortEffect', resolvers.Move.shortEffect);
  attach(schema, 'Move', 'target', resolvers.Move.target);
  attach(schema, 'Move', 'learnerCount', resolvers.Move.learnerCount);
  attach(schema, 'Move', 'learners', resolvers.Move.learners);

  attach(schema, 'Ability', 'speciesCount', resolvers.Ability.speciesCount);
  attach(schema, 'Ability', 'species', resolvers.Ability.species);

  attach(schema, 'Item', 'group', resolvers.Item.group);
  attach(schema, 'Item', 'megaSpecies', resolvers.Item.megaSpecies);
  attach(schema, 'Item', 'evolves', resolvers.Item.evolves);
}

/**
 * The incremental-delivery directives (`@defer`/`@stream`, §7.13). The compiler injects the same
 * two declarations into the schema it validates against, so a document using them is accepted on
 * both sides.
 */
const INCREMENTAL_DIRECTIVES = [
  'directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT',
  'directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD',
].join('\n');

/** Creates an independent executable Pokédex GraphQL schema from an SDL string. */
export function createSchemaFromTypeDefs(
  typeDefs: string,
  context: PokedexContext = createContext(),
): GraphQLSchema {
  const schema = buildSchema(`${typeDefs}\n${INCREMENTAL_DIRECTIVES}\n`);
  applyResolvers(schema, context);
  return schema;
}
