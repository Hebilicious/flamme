/**
 * The error mapping, unit by unit.
 *
 * Each test pins one runtime class (or one runtime-reported state) to one tag and asserts the fields
 * the tag carries, which is what makes `Effect.catchTag` useful: the tag is the taxonomy, and the
 * payload is what the caller needs to react. `resultError` is the reading half: a `QueryResult` that
 * carries errors rather than rejecting becomes the same two tags.
 */
import { describe, expect, it } from 'vitest';

import {
  CACHE_MISS,
  ClientDisposedError,
  GraphQLHttpError,
  HttpError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SubscriptionTransportError,
} from '@flamme-graphql/runtime';

import {
  FlammeCacheMissError,
  FlammeDisposedError,
  FlammeGraphQLError,
  FlammeGraphQLHttpError,
  FlammeHttpError,
  FlammeRuntimeFailure,
  FlammeSubscriptionError,
  FlammeTransportError,
  FlammeUnknownError,
  resultError,
  toFlammeError,
} from '../src/errors.js';

const context = { operation: 'Species', variables: { id: 1 } };

/** The runtime's own marker check, for the tests that hand `resultError` a read result. */
function isCacheMiss(error: { message: string }): boolean {
  return error.message === CACHE_MISS.message;
}

describe('toFlammeError', () => {
  it('maps a non-2xx response to FlammeHttpError, fields intact', () => {
    const mapped = toFlammeError(new HttpError('HTTP 500', 500, 'boom'), context);
    expect(mapped).toBeInstanceOf(FlammeHttpError);
    expect(mapped).toMatchObject({ _tag: 'FlammeHttpError', status: 500, body: 'boom' });
  });

  it('maps a non-GraphQL 2xx response to FlammeGraphQLHttpError', () => {
    const mapped = toFlammeError(new GraphQLHttpError('not JSON', 200, '<html>'), context);
    expect(mapped).toBeInstanceOf(FlammeGraphQLHttpError);
    expect(mapped).toMatchObject({
      _tag: 'FlammeGraphQLHttpError',
      status: 200,
      body: '<html>',
    });
  });

  it('maps a transport rejection to FlammeTransportError with the cause', () => {
    const cause = new NetworkError('offline');
    const mapped = toFlammeError(cause, context);
    expect(mapped).toBeInstanceOf(FlammeTransportError);
    expect(mapped).toMatchObject({ message: 'offline', cause });
  });

  it('maps a subscription transport failure to FlammeSubscriptionError', () => {
    const mapped = toFlammeError(new SubscriptionTransportError('socket closed'), context);
    expect(mapped).toBeInstanceOf(FlammeSubscriptionError);
    expect(mapped).toMatchObject({ _tag: 'FlammeSubscriptionError', message: 'socket closed' });
  });

  it('maps a disposed client to FlammeDisposedError', () => {
    const mapped = toFlammeError(new ClientDisposedError('gone'), context);
    expect(mapped).toBeInstanceOf(FlammeDisposedError);
    expect(mapped).toMatchObject({ _tag: 'FlammeDisposedError', message: 'gone' });
  });

  it('maps a rejected GraphQL error list to FlammeGraphQLError and names the operation', () => {
    const mapped = toFlammeError([{ message: 'nope' }, { message: 'also nope' }], context);
    expect(mapped).toBeInstanceOf(FlammeGraphQLError);
    if (!(mapped instanceof FlammeGraphQLError)) {
      throw new Error('the error list did not map to FlammeGraphQLError');
    }
    expect(mapped.errors).toHaveLength(2);
    expect(mapped.message).toContain('"Species"');
  });

  it('keeps any other runtime error selectable by its FLM code', () => {
    const cause = new MissingRecordError('no record', 'Species');
    const mapped = toFlammeError(cause, context);
    expect(mapped).toBeInstanceOf(FlammeRuntimeFailure);
    expect(mapped).toMatchObject({ _tag: 'FlammeRuntimeFailure', code: cause.code });
  });

  it('maps a value outside the taxonomy to FlammeUnknownError', () => {
    const mapped = toFlammeError('a string', context);
    expect(mapped).toBeInstanceOf(FlammeUnknownError);
    if (!(mapped instanceof FlammeUnknownError)) {
      throw new Error('the unknown value did not map to FlammeUnknownError');
    }
    expect(mapped.cause).toBe('a string');
  });

  it('carries the runtime error’s hint through FlammeRuntimeFailure', () => {
    const mapped = toFlammeError(
      new MissingRecordError('no record', 'Species', { hint: 'give the type a key field' }),
      context,
    );
    expect(mapped).toMatchObject({
      _tag: 'FlammeRuntimeFailure',
      hint: 'give the type a key field',
    });
  });

  it('does not treat a runtime error as a GraphQL error list', () => {
    const mapped = toFlammeError(
      new MissingFragmentSpreadError('spread', 'FavouriteBadge', 'Species:1'),
      context,
    );
    expect(mapped).toBeInstanceOf(FlammeRuntimeFailure);
  });
});

describe('resultError', () => {
  it('is null for a result with no errors', () => {
    expect(resultError({ data: { a: 1 }, errors: null }, 'Species', {}, isCacheMiss)).toBeNull();
    expect(resultError({ data: { a: 1 }, errors: [] }, 'Species', {}, isCacheMiss)).toBeNull();
  });

  it('reports a cache-only miss as FlammeCacheMissError', () => {
    const mapped = resultError(
      { data: null, errors: [CACHE_MISS] },
      'Species',
      { id: 1 },
      isCacheMiss,
    );
    expect(mapped).toBeInstanceOf(FlammeCacheMissError);
    expect(mapped).toMatchObject({ artifact: 'Species', variables: { id: 1 } });
  });

  it('reports a GraphQL error list as FlammeGraphQLError', () => {
    const mapped = resultError(
      { data: null, errors: [{ message: 'boom' }] },
      'Species',
      {},
      isCacheMiss,
    );
    expect(mapped).toBeInstanceOf(FlammeGraphQLError);
    if (!(mapped instanceof FlammeGraphQLError)) {
      throw new Error('the error list did not map to FlammeGraphQLError');
    }
    expect(mapped.errors).toHaveLength(1);
  });
});
