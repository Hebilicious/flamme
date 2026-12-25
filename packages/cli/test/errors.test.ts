import { SchemaError } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { errorText, mapConfigOrSchemaError } from '../src/errors.js';

describe('error mapping helpers', () => {
  it('formats Error and non-Error thrown values safely', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText('plain')).toBe('plain');
  });

  it('maps SchemaError and rethrows unknown defects', () => {
    expect(mapConfigOrSchemaError(new SchemaError('unreachable'))).toEqual({
      _tag: 'SchemaError',
      code: 'FLM2002',
      message: 'unreachable',
    });
    expect(() => mapConfigOrSchemaError(new TypeError('unexpected'))).toThrow(TypeError);
  });
});
