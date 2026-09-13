/**
 * The Schema bridge: two combinators where an Effect user already has a `Schema` and the runtime
 * boundary is untyped.
 *
 * The generated artifact types stay the source of truth, so nothing here models an artifact, a
 * selection or the cache snapshot: a schema for those would be a second type system that drifts
 * from the compiler's. What the runtime cannot type is what crosses a boundary at runtime (an RPC
 * or form payload read into variables, a JSON payload read back as a result), and that is exactly
 * what these two functions validate with the user's own schema.
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { Codec, SchemaError } from 'effect/Schema';

import type { QueryResult, Variables } from '@flamme/runtime';

/**
 * Decodes an untrusted input with `schema` and encodes it back to the client's wire variables, so
 * the schema's `Encoded` type is checked against `Variables` at compile time.
 */
export function decodeVariables<A, E extends Variables>(
  schema: Codec<A, E>,
): (input: unknown) => Effect.Effect<E, SchemaError> {
  return (input) =>
    Effect.flatMap(Schema.decodeUnknownEffect(schema)(input), (value) =>
      Schema.encodeEffect(schema)(value),
    );
}

/**
 * Decodes the `data` of a result with `schema`; a `null` data stays `null` and every other member of
 * the result is passed through untouched.
 */
export function decodeResult<A, E>(
  schema: Codec<A, E>,
): <TData>(result: QueryResult<TData>) => Effect.Effect<QueryResult<A>, SchemaError> {
  return <TData>(result: QueryResult<TData>) =>
    result.data === null
      ? Effect.succeed<QueryResult<A>>({ ...result, data: null })
      : Effect.map(Schema.decodeUnknownEffect(schema)(result.data), (data) => ({
          ...result,
          data,
        }));
}
