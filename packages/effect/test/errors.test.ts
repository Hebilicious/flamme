/**
 * The error mapping, unit by unit.
 *
 * Each test pins one runtime class (or one runtime-reported state) to one tag and asserts the
 * fields the tag carries, which is what makes `Effect.catchTag` useful: the tag is the taxonomy,
 * and the payload is what the caller needs to react.
 */
import * as Effect from 'effect/Effect';
import { describe, expect, it } from 'vitest';

import {
  ClientDisposedError,
  GraphQLHttpError,
  HttpError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SubscriptionTransportError,
} from '@flamme/runtime';

import {
  FlammeDisposedError,
  FlammeGraphQLError,
  FlammeGraphQLHttpError,
  FlammeHttpError,
  FlammeRuntimeFailure,
  FlammeSubscriptionError,
  FlammeTransportError,
  FlammeUnknownError,
  toFlammeError,
} from '../src/index.js';

/** The context every mapping is given. */
const context = { operation: 'Species', variables: { id: '1' } };

/**
 * Asserts the class of a mapped error and returns it narrowed. `instanceof` is the test's
 * narrowing tool: the `_tag` literal that `catchTag` matches on is asserted in the type suite.
 */
function assertIs<T>(value: unknown, type: new (...args: never[]) => T): T {
  expect(value).toBeInstanceOf(type);
  if (!(value instanceof type)) {
    throw new Error('the mapping produced the wrong error class');
  }
  return value;
}

describe('toFlammeError', () => {
  it('maps NetworkError to FlammeTransportError and keeps the message', () => {
    const error = assertIs(
      toFlammeError(new NetworkError('The transport rejected.'), context),
      FlammeTransportError,
    );

    expect(error).toBeInstanceOf(FlammeTransportError);
    expect(error.message).toBe('The transport rejected.');
  });

  it('maps HttpError to FlammeHttpError with the status and the body', () => {
    const error = assertIs(
      toFlammeError(new HttpError('Answered 500.', 500, 'boom'), context),
      FlammeHttpError,
    );

    expect(error.status).toBe(500);
    expect(error.body).toBe('boom');
  });

  it('maps GraphQLHttpError to FlammeGraphQLHttpError with the status and the body', () => {
    const error = assertIs(
      toFlammeError(new GraphQLHttpError('Not JSON.', 200, '<html>'), context),
      FlammeGraphQLHttpError,
    );

    expect(error.status).toBe(200);
    expect(error.body).toBe('<html>');
  });

  it('maps a GraphQL error list to FlammeGraphQLError and names the operation', () => {
    const error = assertIs(toFlammeError([{ message: 'Denied' }], context), FlammeGraphQLError);

    expect(error.errors).toEqual([{ message: 'Denied' }]);
    expect(error.message).toContain('Species');
    expect(error.message).toContain('1 GraphQL error');
  });

  it('maps SubscriptionTransportError to FlammeSubscriptionError', () => {
    const error = assertIs(
      toFlammeError(new SubscriptionTransportError('Closed early.'), context),
      FlammeSubscriptionError,
    );

    expect(error.message).toBe('Closed early.');
  });

  it('maps ClientDisposedError to FlammeDisposedError', () => {
    const error = assertIs(
      toFlammeError(new ClientDisposedError('The client was disposed.'), context),
      FlammeDisposedError,
    );

    expect(error.message).toBe('The client was disposed.');
  });

  it('maps any other runtime error to FlammeRuntimeFailure with its code and hint', () => {
    const source = new MissingFragmentSpreadError(
      'Missing SpriteInfo.',
      'SpriteInfo',
      'Species:1',
      {
        hint: 'spread the fragment in the parent document',
      },
    );
    const error = assertIs(toFlammeError(source, context), FlammeRuntimeFailure);

    expect(error.code).toBe('FLM4002');
    expect(error.hint).toBe('spread the fragment in the parent document');
  });

  it('omits the hint when the runtime error has none', () => {
    const error = assertIs(
      toFlammeError(new MissingRecordError('No key field.', 'Species'), context),
      FlammeRuntimeFailure,
    );

    expect(error.hint).toBeUndefined();
    expect(error.code).toBe('FLM4001');
  });

  it('leaves an unknown thrown value as FlammeUnknownError carrying the cause', () => {
    const error = assertIs(toFlammeError('something odd', context), FlammeUnknownError);

    expect(error.cause).toBe('something odd');
    expect(error.message).toContain('Species');
  });

  it('is a tagged error, so yielding it fails the effect with that tag', async () => {
    const program = Effect.gen(function* () {
      return yield* toFlammeError(new HttpError('Answered 404.', 404, 'not found'), context);
    }).pipe(Effect.catchTag('FlammeHttpError', (error) => Effect.succeed(error.status)));

    await expect(Effect.runPromise(program)).resolves.toBe(404);
  });
});
