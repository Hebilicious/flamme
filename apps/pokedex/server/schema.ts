/**
 * Builds the fixture API's `GraphQLSchema` from the vendored SDL
 * (`schema.graphql`) and the resolvers in `resolvers.ts`.
 *
 * `graphql` core has no resolver-map support, so the resolvers are attached to
 * the built schema directly. Prefer `createSchema(context)` over
 * `buildSchema(loadTypeDefs())`: only the former wires up resolvers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildSchema,
  isObjectType,
  type GraphQLFieldResolver,
  type GraphQLSchema,
} from 'graphql';

import { createContext, type PokedexContext } from './context.js';
import { createResolvers } from './resolvers.js';

let cachedTypeDefs: string | undefined;

/**
 * Where `schema.graphql` may live. `import.meta.url` covers vitest/node and
 * SSR-loaded modules; the `process.cwd()` candidates cover Vite dev, where the
 * config file is bundled into a temp directory and `import.meta.url` no longer
 * points at this file.
 */
function typeDefsCandidates(): string[] {
  const candidates: string[] = [];
  try {
    candidates.push(fileURLToPath(new URL('./schema.graphql', import.meta.url)));
  } catch {
    // `import.meta.url` is unavailable (bundled without ESM metadata).
  }
  candidates.push(resolve(process.cwd(), 'server/schema.graphql'));
  candidates.push(resolve(process.cwd(), 'apps/pokedex/server/schema.graphql'));
  return candidates;
}

/** Reads the vendored SDL once per process. */
export function loadTypeDefs(): string {
  if (cachedTypeDefs !== undefined) {
    return cachedTypeDefs;
  }
  const candidates = typeDefsCandidates();
  for (const candidate of candidates) {
    try {
      cachedTypeDefs = readFileSync(candidate, 'utf8');
      return cachedTypeDefs;
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error(`Unable to locate schema.graphql (looked in: ${candidates.join(', ')})`);
}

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

/**
 * Attaches one resolver. Generic in the resolver's own source/argument types,
 * which keeps this cast-free: graphql types `GraphQLField.resolve` with `any`
 * source/args, and `any` is assignable to every parameter we declare.
 */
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
  attach(schema, 'Mutation', 'toggleFavorite', resolvers.Mutation.toggleFavorite);
  attach(schema, 'Mutation', 'setFavorite', resolvers.Mutation.setFavorite);
  attach(schema, 'Species', 'pokedexNumber', resolvers.Species.pokedexNumber);
  attach(schema, 'Species', 'name', resolvers.Species.name);
  attach(schema, 'Species', 'types', resolvers.Species.types);
  attach(schema, 'Species', 'favorite', resolvers.Species.favorite);
  attach(schema, 'Species', 'evolution_chain', resolvers.Species.evolution_chain);
  attach(schema, 'Species', 'moves', resolvers.Species.moves);
  attach(schema, 'Move', 'type', resolvers.Move.type);
}

/**
 * Creates one independent schema instance: its own favourites set and its own
 * pub/sub channel. Tests and the Vite dev middleware each call this once.
 */
/**
 * The incremental-delivery directives (`@defer`/`@stream`, §7.13). The compiler injects the same
 * two declarations into the schema it validates against, so a document using them is accepted on
 * both sides; declaring them here is what lets this fixture's own `validate()` call accept one.
 */
const INCREMENTAL_DIRECTIVES = [
  'directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT',
  'directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD',
].join('\n');

export function createSchema(
  context: PokedexContext = createContext(),
  typeDefs: string = loadTypeDefs(),
): GraphQLSchema {
  const schema = buildSchema(`${typeDefs}\n${INCREMENTAL_DIRECTIVES}\n`);
  applyResolvers(schema, context);
  return schema;
}
