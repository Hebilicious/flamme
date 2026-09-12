import { describe, expect, it } from 'vitest';

import {
  ClientDisposedError,
  FrozenSnapshotError,
  GraphQLHttpError,
  HoudiniRuntimeError,
  HttpError,
  MaskedFieldReadError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SnapshotVersionMismatchError,
  SubscriptionTransportError,
  UnknownListError,
  UnknownPaginationError,
} from '../src/index.js';

interface TaxonomyCase {
  readonly error: HoudiniRuntimeError;
  readonly name: string;
  readonly code: string;
  readonly message: string;
}

/** §12.1/§12.2: every public runtime error, its `name` and its `HVxxxx` code. */
const TAXONOMY: readonly TaxonomyCase[] = [
  { error: new NetworkError('the request failed'), name: 'NetworkError', code: 'HV3001', message: 'the request failed' },
  { error: new HttpError('bad status', 500, '<html>'), name: 'HttpError', code: 'HV3002', message: 'bad status' },
  {
    error: new GraphQLHttpError('not json', 200, 'not json'),
    name: 'GraphQLHttpError',
    code: 'HV3003',
    message: 'not json',
  },
  {
    error: new SubscriptionTransportError('closed early'),
    name: 'SubscriptionTransportError',
    code: 'HV3004',
    message: 'closed early',
  },
  { error: new MissingRecordError('no key', 'Species'), name: 'MissingRecordError', code: 'HV4001', message: 'no key' },
  {
    error: new MissingFragmentSpreadError('not spread', 'SpriteInfo', 'Species:1'),
    name: 'MissingFragmentSpreadError',
    code: 'HV4002',
    message: 'not spread',
  },
  { error: new UnknownListError('no list', 'Favorites'), name: 'UnknownListError', code: 'HV4003', message: 'no list' },
  {
    error: new UnknownPaginationError('no refetch', 'Info'),
    name: 'UnknownPaginationError',
    code: 'HV4004',
    message: 'no refetch',
  },
  {
    error: new SnapshotVersionMismatchError('version 2', 2),
    name: 'SnapshotVersionMismatchError',
    code: 'HV4005',
    message: 'version 2',
  },
  { error: new ClientDisposedError('disposed'), name: 'ClientDisposedError', code: 'HV4006', message: 'disposed' },
  {
    error: new MaskedFieldReadError('masked', 'sprites', 'Species:1'),
    name: 'MaskedFieldReadError',
    code: 'HV4007',
    message: 'masked',
  },
  {
    error: new FrozenSnapshotError('frozen', 'Species:1'),
    name: 'FrozenSnapshotError',
    code: 'HV4008',
    message: 'frozen',
  },
];

/** Reads the code off an unknown caught value without an assertion. */
const codeOf = (error: unknown): string | null =>
  error instanceof HoudiniRuntimeError ? error.code : null;

describe('the runtime error taxonomy (§12.1)', () => {
  it.each(TAXONOMY)('$name carries its name, code and message', ({ error, name, code, message }) => {
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(HoudiniRuntimeError);
    expect(error.name).toBe(name);
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
    expect(error.stack).toContain(message);
  });

  it('uses each code exactly once', () => {
    const codes = TAXONOMY.map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('is catchable as HoudiniRuntimeError', () => {
    let caught: unknown;
    try {
      throw new MissingRecordError('no key', 'Species');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HoudiniRuntimeError);
    expect(codeOf(caught)).toBe('HV4001');
  });

  it('is catchable by class', () => {
    expect(() => {
      throw new ClientDisposedError('disposed');
    }).toThrow(ClientDisposedError);
    expect(() => {
      throw new FrozenSnapshotError('frozen', 'Species:1');
    }).toThrow(FrozenSnapshotError);
  });
});

describe('error fields', () => {
  it('HttpError carries status and the raw body', () => {
    const error = new HttpError('POST /graphql failed', 503, '<html>unavailable</html>');
    expect(error.status).toBe(503);
    expect(error.body).toBe('<html>unavailable</html>');
  });

  it('GraphQLHttpError carries status and the raw body', () => {
    const error = new GraphQLHttpError('body is not JSON', 200, 'oops');
    expect(error.status).toBe(200);
    expect(error.body).toBe('oops');
  });

  it('MissingRecordError carries the type', () => {
    expect(new MissingRecordError('no key', 'SpeciesMove').type).toBe('SpeciesMove');
  });

  it('MissingFragmentSpreadError carries the fragment and the parent record', () => {
    const error = new MissingFragmentSpreadError('not spread', 'SpriteInfo', 'Species:1');
    expect(error.fragment).toBe('SpriteInfo');
    expect(error.parent).toBe('Species:1');
  });

  it('UnknownListError carries the list name', () => {
    expect(new UnknownListError('no list', 'FavoriteSpecies').list).toBe('FavoriteSpecies');
  });

  it('UnknownPaginationError carries the artifact name', () => {
    expect(new UnknownPaginationError('no refetch', 'Info').artifact).toBe('Info');
  });

  it('SnapshotVersionMismatchError carries found and the expected version 1', () => {
    const error = new SnapshotVersionMismatchError('unknown snapshot version', 2);
    expect(error.found).toBe(2);
    expect(error.expected).toBe(1);
  });

  it('MaskedFieldReadError carries the field and the record', () => {
    const error = new MaskedFieldReadError('masked read', 'sprites', 'Species:1');
    expect(error.field).toBe('sprites');
    expect(error.recordId).toBe('Species:1');
  });

  it('FrozenSnapshotError carries the record', () => {
    expect(new FrozenSnapshotError('frozen write', 'Species:1').recordId).toBe('Species:1');
  });
});

describe('error options', () => {
  it('keeps a hint when one is given and omits the property otherwise', () => {
    const hinted = new NetworkError('the request failed', { hint: 'check the endpoint' });
    expect(hinted.hint).toBe('check the endpoint');

    const bare = new NetworkError('the request failed');
    expect(bare.hint).toBeUndefined();
    expect('hint' in bare).toBe(false);
  });

  it('keeps the cause of a transport failure', () => {
    const cause = new Error('socket hang up');
    const error = new NetworkError('the request failed', { cause });
    expect(error.cause).toBe(cause);

    expect(new SubscriptionTransportError('closed early', { cause }).cause).toBe(cause);
    expect(new ClientDisposedError('disposed').cause).toBeUndefined();
  });

  it('accepts an explicit undefined cause without setting it', () => {
    const error = new NetworkError('the request failed', { cause: undefined });
    expect(error.cause).toBeUndefined();
  });
});
