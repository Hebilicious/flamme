/**
 * Public surface of the vendored Pokédex fixture API.
 *
 * - `createSchema(context)` builds a `GraphQLSchema` with resolvers attached.
 * - `createGraphqlHandler()` returns connect-style middleware bound to one schema.
 * - `graphqlHandler(req, res)` is a ready-made singleton handler.
 */
export { connectionFromArray, decodeCursor, encodeCursor } from './connections.js';
export type { Connection, ConnectionArgs, Edge } from './connections.js';
export { createContext } from './context.js';
export type { PokedexContext, SpeciesFavoriteToggledEvent } from './context.js';
export { dataset } from './dataset.js';
export type { MoveRecord, PokedexDataset, SpeciesMoveRecord, SpeciesRecord } from '../data/dataset.js';
export { createGraphqlHandler, graphqlHandler } from './handler.js';
export { createMemoryReceiptStore, readIdempotency, runIdempotent } from './idempotency.js';
export type {
  IdempotentOutcome,
  IdempotentRequest,
  Receipt,
  ReceiptResult,
  ReceiptStore,
} from './idempotency.js';
export type { GraphQLHandler, GraphQLHandlerOptions } from './handler.js';
export { createPubSub } from './pubsub.js';
export type { PubSub } from './pubsub.js';
export { createResolvers } from './resolvers.js';
export type { PokedexResolvers, SpeciesConnectionPayload, SpeciesMoveConnectionPayload } from './resolvers.js';
export { createSchema, loadTypeDefs } from './schema.js';
