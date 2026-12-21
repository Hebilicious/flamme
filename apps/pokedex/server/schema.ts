/**
 * Builds the fixture API's `GraphQLSchema` from the vendored SDL (`schema.graphql`) on disk.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { GraphQLSchema } from 'graphql';

import { createContext, type PokedexContext } from './context.js';
import { createSchemaFromTypeDefs } from './schema-builder.js';

export { createSchemaFromTypeDefs };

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
  } catch {}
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
    } catch {}
  }
  throw new Error(`Unable to locate schema.graphql (looked in: ${candidates.join(', ')})`);
}

/** Creates one independent schema instance backed by the vendored SDL on disk. */
export function createSchema(
  context: PokedexContext = createContext(),
  typeDefs: string = loadTypeDefs(),
): GraphQLSchema {
  return createSchemaFromTypeDefs(typeDefs, context);
}
