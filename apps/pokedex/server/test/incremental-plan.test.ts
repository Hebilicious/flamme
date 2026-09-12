/**
 * Direct unit tests for the incremental *planner* (`server/incremental.ts`): the AST analysis behind
 * the multipart response, tested without HTTP so the follow-up operations it builds are visible.
 */
import { Kind, parse, print, type OperationDefinitionNode } from 'graphql';
import { describe, expect, it } from 'vitest';

import {
  hasIncrementalDirectives,
  planIncremental,
  streamPatches,
  trimStreamedLists,
  valueAtPath,
  wantsIncremental,
} from '../incremental.js';

/** Plans one document, returning the follow-up queries as text. */
function plan(
  source: string,
  variables: Readonly<Record<string, unknown>> = {},
): {
  readonly initial: string;
  readonly defers: readonly { readonly label?: string; readonly path: readonly string[]; readonly query: string }[];
  readonly streams: readonly { readonly label?: string; readonly path: readonly string[]; readonly initialCount: number }[];
} | null {
  const document = parse(source);
  const operation = document.definitions.find(
    (definition): definition is OperationDefinitionNode =>
      definition.kind === Kind.OPERATION_DEFINITION,
  );
  if (operation === undefined) {
    throw new Error('the fixture document has no operation');
  }
  const result = planIncremental(operation, document, variables);
  if (result === null) {
    return null;
  }
  return {
    initial: print(result.initial),
    defers: result.defers.map((target) =>
      Object.assign(
        { path: target.path, query: print(target.query) },
        target.label === undefined ? {} : { label: target.label },
      ),
    ),
    streams: result.streams.map((target) =>
      Object.assign(
        { path: target.path, initialCount: target.initialCount },
        target.label === undefined ? {} : { label: target.label },
      ),
    ),
  };
}

describe('wantsIncremental', () => {
  it('accepts the 20220824 parameter, whatever the spacing and case', () => {
    expect(wantsIncremental('multipart/mixed; deferSpec=20220824, application/json')).toBe(true);
    expect(wantsIncremental('MULTIPART/MIXED; DEFERSPEC=20220824')).toBe(true);
    expect(wantsIncremental('application/json')).toBe(false);
    expect(wantsIncremental('multipart/mixed')).toBe(false);
    expect(wantsIncremental(undefined)).toBe(false);
  });
});

describe('hasIncrementalDirectives', () => {
  it('is true only when a defer or stream is present', () => {
    expect(hasIncrementalDirectives(parse('query { species(id: 1) { id } }'))).toBe(false);
    expect(
      hasIncrementalDirectives(parse('query { species(id: 1) { ... on Species @defer { name } } }')),
    ).toBe(true);
    expect(
      hasIncrementalDirectives(parse('query { species(id: 1) { moves @stream(initialCount: 1) { id } } }')),
    ).toBe(true);
  });
});

describe('planIncremental', () => {
  it('returns null when nothing is enabled', () => {
    expect(plan('query { species(id: 1) { id } }')).toBeNull();
    expect(
      plan('query { species(id: 1) { ... on Species @defer(if: false, label: "x") { name } } }'),
    ).toBeNull();
    expect(
      plan('query Q($on: Boolean!) { species(id: 1) { ... on Species @defer(if: $on) { name } } }', {
        on: false,
      }),
    ).toBeNull();
  });

  it('treats an if: that is neither a boolean nor a variable as enabled', () => {
    // `@defer(if: "yes")` never survives `validate()`; the planner is total anyway, and a target it
    // cannot prove is off stays on (the specification's recommendation to honour the directive).
    const result = plan('query { species(id: 1) { ... on Species @defer(if: "yes", label: "x") { name } } }');
    expect(result?.defers).toHaveLength(1);
  });

  it('prunes the deferred selection from the initial document', () => {
    const result = plan(
      'query Info($id: Int! = 1) { species(id: $id) { id ... on Species @defer(label: "flavor") { flavor_text } } }',
    );
    expect(result?.initial).toContain('species(id: $id)');
    expect(result?.initial).not.toContain('flavor_text');
    expect(result?.defers[0]?.path).toEqual(['species']);
    expect(result?.defers[0]?.label).toBe('flavor');
    // the follow-up keeps the path and the operation's variables, and drops the directive
    expect(result?.defers[0]?.query).toContain('species(id: $id)');
    expect(result?.defers[0]?.query).toContain('flavor_text');
    expect(result?.defers[0]?.query).not.toContain('@defer');
    expect(result?.defers[0]?.query).toContain('$id: Int! = 1');
  });

  it('follows an inline fragment on the way to a nested defer', () => {
    const result = plan(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species {
			evolution_chain {
				id
				... on Species @defer(label: "name") {
					name
				}
			}
		}
	}
}`,
    );
    expect(result?.defers[0]?.path).toEqual(['species', 'evolution_chain']);
    expect(result?.defers[0]?.query).toContain('... on Species');
    expect(result?.defers[0]?.query).toContain('evolution_chain');
    expect(result?.defers[0]?.query).toContain('name');
  });

  it('records a stream with its initialCount and keeps the field in the initial document', () => {
    const result = plan(
      'query Info { species(id: 1) { moves @stream(initialCount: 2, label: "moves") { name } } }',
    );
    expect(result?.streams).toEqual([
      { label: 'moves', path: ['species', 'moves'], initialCount: 2 },
    ]);
    expect(result?.initial).toContain('@stream(initialCount: 2, label: "moves")');
  });
});

describe('the stream helpers', () => {
  it('produces the tail of a streamed list as an items patch', () => {
    const data = { species: { moves: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] } };
    expect(streamPatches(data, { label: 'moves', path: ['species', 'moves'], initialCount: 1 })).toEqual([
      { items: [{ name: 'b' }, { name: 'c' }], path: ['species', 'moves', 1], label: 'moves' },
    ]);
    // a list that is already complete produces nothing
    expect(streamPatches(data, { path: ['species', 'moves'], initialCount: 3 })).toEqual([]);
    // a path that names something that is not a list produces nothing
    expect(streamPatches(data, { path: ['species'], initialCount: 0 })).toEqual([]);
    expect(streamPatches(data, { path: ['species', 'nope'], initialCount: 0 })).toEqual([]);
  });

  it('trims every streamed list in the payload in place', () => {
    const data = { species: { moves: [{ name: 'a' }, { name: 'b' }] } };
    expect(trimStreamedLists(data, [{ path: ['species', 'moves'], initialCount: 1 }])).toEqual({
      species: { moves: [{ name: 'a' }] },
    });
    // nothing to trim, and a path that does not resolve, both leave the payload alone
    expect(trimStreamedLists(data, [{ path: ['species', 'nope'], initialCount: 0 }])).toEqual(data);
    expect(trimStreamedLists('scalar', [{ path: [], initialCount: 0 }])).toBe('scalar');
    expect(trimStreamedLists(data, [{ path: [], initialCount: 0 }])).toEqual(data);
    // indices address list levels, so a patch path can be read back out of a payload
    expect(valueAtPath(data, ['species', 'moves', 0])).toEqual({ name: 'a' });
    expect(valueAtPath(data, ['species', 'moves'])).toEqual([{ name: 'a' }]);
    expect(valueAtPath(data, ['species', 'moves', 5])).toBeUndefined();
    expect(valueAtPath(data, ['species', 'nope', 0])).toBeUndefined();
  });
});
