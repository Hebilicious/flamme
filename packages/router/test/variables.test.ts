/**
 * Route params into variables (REQ-2, REQ-5): the coercion table and the `routing.params` override.
 *
 * The page's query declares `$id: Int!`; the route param is always a string. Everything the app used
 * to write by hand (`Number(route.params.id ?? 1)`) is asserted here instead, including the two
 * cases that are easy to get wrong: a param that is absent (so the document's default applies) and a
 * param that cannot be coerced (so the document's default applies rather than `NaN` reaching the
 * wire).
 */
import { describe, expect, it } from 'vitest';

import {
  coerceParam,
  coercionOf,
  paramSources,
  resolveRouteVariables,
  variablesOfDocument,
} from '../src/variables.js';

describe('reading a document’s variables', () => {
  it('reads the name, the written type, the named type and requiredness', () => {
    const variables = variablesOfDocument(`
      query Info($id: Int!, $after: String, $first: Int = 1) {
        species(id: $id) { id }
      }
    `);

    expect(variables.map((variable) => variable.name)).toEqual(['id', 'after', 'first']);
    expect(variables[0]).toMatchObject({
      type: 'Int!',
      namedType: 'Int',
      required: true,
      list: false,
      coercion: 'int',
    });
    expect(variables[1]).toMatchObject({ type: 'String', required: false, coercion: 'string' });
    expect(variables[2]).toMatchObject({ type: 'Int', coercion: 'int', defaultValue: 1 });
  });

  it('maps ID to string, Boolean to boolean and a list to no coercion at all', () => {
    const variables = variablesOfDocument(
      'query Q($a: ID!, $b: Boolean = false, $c: [Int!]!, $d: Float) { x(a: $a) { id } }',
    );
    const byName = new Map(variables.map((variable) => [variable.name, variable]));

    expect(byName.get('a')?.coercion).toBe('string');
    expect(byName.get('b')?.coercion).toBe('boolean');
    expect(byName.get('b')?.defaultValue).toBe(false);
    expect(byName.get('c')?.coercion).toBeUndefined();
    expect(byName.get('c')?.list).toBe(true);
    expect(byName.get('c')?.required).toBe(true);
    expect(byName.get('d')?.coercion).toBe('float');
  });

  it('honours a custom scalar’s configured TypeScript type', () => {
    expect(coercionOf('DateTime', { scalars: { DateTime: { type: 'string' } } })).toBe('string');
    expect(coercionOf('BigInt', { scalars: { BigInt: { type: 'number' } } })).toBe('float');
    expect(coercionOf('Unknown')).toBe('unknown');
  });

  it('is empty rather than throwing for a document it cannot parse', () => {
    expect(variablesOfDocument('not graphql at all')).toEqual([]);
  });
});

describe('param -> variable mapping', () => {
  it('matches variables to params by name and skips the ones with no param', () => {
    const variables = variablesOfDocument('query Q($id: Int!, $after: String) { x(id: $id) { id } }');
    const sources = paramSources('/:id?', variables, ['id'], undefined);

    expect(sources).toEqual([{ variable: 'id', param: 'id', coercion: 'int', required: true }]);
  });

  it('renames a param per document through the routing.params override', () => {
    const variables = variablesOfDocument('query Q($speciesId: Int!) { x(id: $speciesId) { id } }');
    const sources = paramSources('/pokemon/:id', variables, ['id'], {
      '/pokemon/:id': { id: 'speciesId' },
    });

    expect(sources).toEqual([
      { variable: 'speciesId', param: 'id', coercion: 'int', required: true },
    ]);
  });
});

describe('coercing one param', () => {
  it('coerces by the variable type', () => {
    expect(coerceParam('152', 'int')).toBe(152);
    expect(coerceParam('1.5', 'float')).toBe(1.5);
    expect(coerceParam('true', 'boolean')).toBe(true);
    expect(coerceParam('0', 'boolean')).toBe(false);
    expect(coerceParam('7', 'string')).toBe('7');
    expect(coerceParam('anything', 'unknown')).toBe('anything');
  });

  it('refuses a value it cannot coerce instead of producing NaN', () => {
    expect(coerceParam('bulbasaur', 'int')).toBeUndefined();
    expect(coerceParam('bulbasaur', 'float')).toBeUndefined();
    expect(coerceParam('yes', 'boolean')).toBeUndefined();
    expect(coerceParam(['1', '2'], 'int')).toBeUndefined();
    // a boolean is a value, but not an Int or a Float
    expect(coerceParam(true, 'int')).toBeUndefined();
    expect(coerceParam(false, 'float')).toBeUndefined();
    // a non-integer reaches an Int variable unchanged only when it is already a number
    expect(coerceParam('1.5', 'int')).toBeUndefined();
    expect(coerceParam(2, 'int')).toBe(2);
    // a boolean param for a String variable keeps its own spelling
    expect(coerceParam(true, 'string')).toBe('true');
    expect(coerceParam(undefined, 'int')).toBeUndefined();
    expect(coerceParam(null, 'string')).toBeUndefined();
  });
});

describe('resolving one navigation’s variables', () => {
  const sources = [
    { variable: 'id', param: 'id', coercion: 'int' as const, required: false },
    { variable: 'region', param: 'region', coercion: 'string' as const, required: false },
  ];

  it('reads, coerces and assigns each param', () => {
    expect(resolveRouteVariables(sources, { id: '2', region: 'kanto' })).toEqual({
      id: 2,
      region: 'kanto',
    });
  });

  it('drops an absent param so the document’s own default applies', () => {
    expect(resolveRouteVariables(sources, { region: 'kanto' })).toEqual({ region: 'kanto' });
  });

  it('drops an uncoercible param the same way', () => {
    expect(resolveRouteVariables(sources, { id: 'bulbasaur' })).toEqual({});
  });
});
