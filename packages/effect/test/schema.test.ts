/**
 * The Schema bridge.
 *
 * `decodeVariables` validates an untrusted input with the caller's schema and encodes it back to
 * the client's wire variables; `decodeResult` validates the `data` of a result without touching the
 * rest of it. The generated artifact types stay the source of truth: nothing here describes an
 * artifact, a selection or the cache.
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { SchemaError } from 'effect/Schema';
import { describe, expect, it } from 'vitest';

import type { QueryResult, Variables } from '@flamme/runtime';

import { decodeResult, decodeVariables } from '../src/index.js';
import { speciesPayload } from './fakes/artifacts.js';

/** `{ id: number | string }` — the shape a route param or a form field arrives as. */
const IdVariables = Schema.Struct({ id: Schema.Union([Schema.Number, Schema.String]) });

/** A domain type with a transformation: the wire carries the ISO string, the schema carries a `Date`. */
const TimeVariables = Schema.Struct({ since: Schema.DateFromString });

/** The species payload as a schema, which is what a boundary without generated types has. */
const SpeciesSchema = Schema.Struct({
  species: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

/** A result with the fields the decoder must pass through untouched. */
function result<TData>(data: TData | null): QueryResult<TData> {
  return {
    data,
    errors: null,
    fetching: false,
    partial: false,
    stale: false,
    source: 'network',
    variables: { id: '1' },
    extensions: { trace: 'abc' },
    hasNext: false,
    deferred: {},
  };
}

describe('decodeVariables', () => {
  it('decodes an unknown input and encodes it to the wire variables', async () => {
    const decode = decodeVariables(IdVariables);

    const number = await Effect.runPromise(decode({ id: 1 }));
    const string = await Effect.runPromise(decode({ id: '1' }));

    expect(number).toEqual({ id: 1 });
    expect(string).toEqual({ id: '1' });
  });

  it('uses the schema transformation when it encodes back out', async () => {
    const decode = decodeVariables(TimeVariables);
    const wire: unknown = { since: '2020-01-02T03:04:05.000Z' };

    const variables: Variables = await Effect.runPromise(decode(wire));

    expect(variables['since']).toBe('2020-01-02T03:04:05.000Z');
  });

  it('fails with a SchemaError when the input does not match', async () => {
    const decode = decodeVariables(IdVariables);

    const error = await Effect.runPromise(Effect.flip(decode({ id: true })));

    expect(error).toBeInstanceOf(SchemaError);
    expect(error.message).toContain('id');
  });

  it('fails when a required member is missing', async () => {
    const decode = decodeVariables(IdVariables);

    const error = await Effect.runPromise(Effect.flip(decode({})));

    expect(error).toBeInstanceOf(SchemaError);
  });
});

describe('decodeResult', () => {
  it('decodes the data and passes every other member through', async () => {
    const decode = decodeResult(SpeciesSchema);
    const source = result(speciesPayload());

    const decoded = await Effect.runPromise(decode(source));

    expect(decoded.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(decoded.extensions).toEqual({ trace: 'abc' });
    expect(decoded.variables).toEqual({ id: '1' });
    expect(decoded.source).toBe('network');
  });

  it('leaves a null data alone instead of failing', async () => {
    const decode = decodeResult(SpeciesSchema);

    const decoded = await Effect.runPromise(decode(result(null)));

    expect(decoded.data).toBeNull();
  });

  it('fails with a SchemaError when the payload does not match the schema', async () => {
    const decode = decodeResult(SpeciesSchema);

    const error = await Effect.runPromise(
      Effect.flip(decode(result({ species: { id: 1, name: 'Bulbasaur' } }))),
    );

    expect(error).toBeInstanceOf(SchemaError);
  });
});
