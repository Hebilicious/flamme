/**
 * Lazy-loaded in-browser GraphQL executor for 100% offline Pokédex operation.
 *
 * Dynamically imported by `src/client.ts` only when the browser is offline or `/graphql` is
 * unreachable, and precached at idle by `sw.js`. Uses the exact same pure schema builder and
 * datasets as the Cloudflare Worker edge API so every unvisited species, move, ability,
 * evolution chain, comparator query, and type chart works offline with zero network calls.
 */
import { execute, parse, type ExecutionResult } from 'graphql';
import type { TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

import { createContext, type PokedexContext } from '../server/context.js';
import schemaSdl from '../server/schema.graphql?raw';
import { createSchemaFromTypeDefs } from '../server/schema-builder.js';

let cachedEngine: {
  readonly schema: ReturnType<typeof createSchemaFromTypeDefs>;
  readonly context: PokedexContext;
} | null = null;

function getOfflineEngine() {
  if (cachedEngine === null) {
    const context = createContext();
    const schema = createSchemaFromTypeDefs(schemaSdl, context);
    cachedEngine = { schema, context };
  }
  return cachedEngine;
}

/** Ensures the offline GraphQL schema and dataset indices are built in memory. */
export function initOfflineEngine(): void {
  getOfflineEngine();
}

/** Executes one Pokédex GraphQL operation locally in the browser. */
export async function executeOfflineGraphQL(request: TransportRequest): Promise<TransportResponse> {
  const { schema, context } = getOfflineEngine();
  const document = parse(request.query);
  const result = await execute({
    schema,
    document,
    variableValues: request.variables,
    operationName: request.operationName,
    contextValue: context,
  });
  return formatResult(result);
}

function formatResult(result: ExecutionResult): TransportResponse {
  const response: {
    data?: Record<string, unknown> | null;
    errors?: readonly { readonly message: string }[];
  } = {};
  if (result.data !== undefined) {
    response.data = result.data;
  }
  if (result.errors !== undefined && result.errors.length > 0) {
    response.errors = result.errors.map((error) => ({ message: error.message }));
  }
  return response;
}
