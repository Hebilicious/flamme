/**
 * The Pokédex fixture's schema and resolvers (`apps/pokedex/server`), served at `/graphql` as a Nitro
 * route. The route reads the request with h3 rather than mounting the fixture's Node middleware,
 * because a server render reaches it through Nitro's in-process fetch, which carries the body on the
 * event instead of streaming it through `request.on('data')`. The SDL is bundled with the route, so
 * a built server needs no source tree to read it from.
 */
import { GraphQLError, execute, parse, validate } from 'graphql';
import { defineEventHandler, readBody, setResponseStatus } from 'nitro/h3';

import { createContext } from '../../../pokedex/server/context';
import { createSchema } from '../../../pokedex/server/schema';
import schemaFile from 'raw:../../../pokedex/server/schema.graphql';

const typeDefs = typeof schemaFile === 'string' ? schemaFile : new TextDecoder().decode(schemaFile);
const context = createContext();
const schema = createSchema(context, typeDefs);

/** A plain JSON object, as a request body's `variables` must be. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export default defineEventHandler(async (event) => {
  const body: unknown = await readBody(event);
  const query: unknown = isRecord(body) ? body['query'] : undefined;
  if (typeof query !== 'string') {
    setResponseStatus(event, 400);
    return { errors: [new GraphQLError('The request has no query.')] };
  }
  const document = parse(query);
  const errors = validate(schema, document);
  if (errors.length > 0) {
    setResponseStatus(event, 400);
    return { errors };
  }
  const variables: unknown = isRecord(body) ? body['variables'] : undefined;
  const operationName: unknown = isRecord(body) ? body['operationName'] : undefined;
  return execute({
    schema,
    document,
    contextValue: context,
    ...(typeof operationName === 'string' ? { operationName } : {}),
    ...(isRecord(variables) ? { variableValues: variables } : {}),
  });
});
