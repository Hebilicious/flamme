import { CompileError, ConfigError, createDiagnostic, SchemaError } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import {
  errorText,
  mapConfigOrSchemaError,
  mapCoreError,
  schemaFailureMessage,
} from '../src/errors.js';

describe('error mapping helpers', () => {
  it('formats error values safely', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText('plain')).toBe('plain');
  });

  it('extracts the first FLM2002 message or returns the fallback', () => {
    const diag = createDiagnostic({
      code: 'FLM2002',
      severity: 'error',
      message: 'schema missing',
      location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
    });
    expect(schemaFailureMessage([diag])).toBe('schema missing');
    expect(schemaFailureMessage([])).toContain('FLM2002');
  });

  it('maps ConfigError, SchemaError, and CompileError and rethrows unknown defects', () => {
    expect(mapConfigOrSchemaError(new ConfigError('FLM2001', 'bad'))).toEqual({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: 'bad',
    });
    expect(mapConfigOrSchemaError(new SchemaError('unreachable'))).toEqual({
      _tag: 'SchemaError',
      code: 'FLM2002',
      message: 'unreachable',
    });
    expect(() => mapConfigOrSchemaError(new TypeError('unexpected'))).toThrow(TypeError);

    const compileErr = new CompileError([
      createDiagnostic({
        code: 'FLM1007',
        severity: 'error',
        message: 'unknown field',
        location: { file: 'src/A.gql', line: 1, column: 1, length: 1 },
      }),
    ]);
    expect(mapCoreError(compileErr)).toMatchObject({
      _tag: 'CompileFailed',
      message: '1 error diagnostic(s); nothing was written.',
    });
  });
});
