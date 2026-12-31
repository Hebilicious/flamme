/**
 * The text formatter behind `flamme explain` and `flamme refs`: a unit-level pin
 * of every flag and marker the renderer can print, so the CLI golden only has to
 * cover the common path.
 */
import { describe, expect, it } from 'vitest';

import type { DocumentExplanation, FragmentReferences } from '@flamme-graphql/core';

import { formatExplanation, formatReferences, formatUsage } from '../src/inspect-output.js';

/** A synthetic explanation that carries every renderable flag at once. */
function richExplanation(): DocumentExplanation {
  return {
    name: 'Doc',
    kind: 'query',
    rootType: 'Query',
    hash: 'a'.repeat(64),
    source: 'src/Doc.gql',
    raw: 'query Doc {\n  items\n}\n',
    selection: [
      {
        key: 'items',
        kind: 'field',
        type: 'Item',
        modifiers: '[Item!]!',
        visible: true,
        nullable: false,
        isKey: true,
        loading: { kind: 'value', list: { depth: 1, count: 2 } },
        list: { name: 'Items', type: 'Item', connection: true },
        pagination: {
          path: ['items'],
          method: 'cursor',
          mode: 'Infinite',
          pageSize: 10,
          embedded: false,
          targetType: 'Query',
          paginated: true,
          direction: 'forward',
          supportsForward: true,
          supportsBackward: false,
        },
        updates: ['append', 'prepend'],
        fields: [
          {
            key: 'id',
            kind: 'field',
            type: 'ID',
            modifiers: 'ID!',
            visible: false,
            nullable: true,
            isKey: true,
          },
          {
            key: '...Frag',
            kind: 'fragment',
            type: 'Item',
            modifiers: '',
            visible: false,
            nullable: false,
            fragment: 'Frag',
            arguments: { first: { kind: 'IntValue', value: '1' } },
            inlined: true,
            loading: { kind: 'value' },
          },
          {
            key: 'on Node',
            kind: 'inline',
            type: 'Node',
            modifiers: '',
            visible: true,
            nullable: false,
            fields: [],
          },
        ],
      },
    ],
    keys: [
      { path: ['items[]'], type: 'Item', fields: ['id'], injected: true },
      { path: ['items[]', 'sub'], type: 'Sub', fields: [], injected: false },
    ],
    loading: 'local',
    policy: 'NetworkOnly',
    partial: true,
    lists: [{ name: 'Items', type: 'Item', connection: true }],
    paginated: [['items'], ['nowhere']],
    variables: [
      { name: 'a', type: 'Int!', hasDefault: true },
      { name: 'b', type: 'String', hasDefault: false },
    ],
    cardinality: {
      lists: [
        {
          path: ['items'],
          fieldType: '[Item!]!',
          connection: true,
          depth: 1,
          ownBound: { kind: 'default', value: 10, argument: 'first', variable: 'first' },
          effectiveBound: { kind: 'default', value: 10, argument: 'first', variable: 'first' },
        },
      ],
      maxDepth: 1,
      worstBound: { kind: 'default', value: 10, argument: 'first', variable: 'first' },
      literalCount: 0,
      defaultCount: 1,
      variableCount: 0,
      unboundedCount: 0,
    },
    types: ['Doc$result', 'Doc$input', 'Doc$unmasked', 'Doc$artifact'],
  };
}

/** The minimal explanation: every optional section absent. */
function bareExplanation(): DocumentExplanation {
  return {
    name: 'Bare',
    kind: 'fragment',
    rootType: 'Item',
    hash: 'b'.repeat(64),
    source: 'src/Bare.gql',
    raw: 'fragment Bare on Item {\n  id\n}\n',
    selection: [],
    keys: [],
    lists: [],
    paginated: [],
    variables: [],
    cardinality: {
      lists: [],
      maxDepth: 0,
      literalCount: 0,
      defaultCount: 0,
      variableCount: 0,
      unboundedCount: 0,
    },
    types: ['Bare$data', 'Bare$key', 'Bare$artifact'],
  };
}

describe('formatExplanation', () => {
  it('renders every flag and metadata line', () => {
    const text = formatExplanation(richExplanation()).join('\n');
    expect(text.startsWith('Doc — query\n')).toBe(true);
    expect(text).toContain('types       Doc$result, Doc$input, Doc$unmasked, Doc$artifact');
    expect(text).toContain('variables   a: Int! = <default>, b: String');
    expect(text).toContain('loading     local');
    expect(text).toContain('policy      NetworkOnly');
    expect(text).toContain('partial     true');
    expect(text).toContain('lists       Items (Item, connection)');
    expect(text).toContain('pagination  items (cursor, Infinite, pageSize 10), nowhere');
    expect(text).toContain('keys        items[]  Item  id [injected]');
    expect(text).toContain('            items[].sub  Sub  (none)');
    expect(text).toContain('raw:');
    expect(text).toContain('  query Doc {');
    expect(text).toContain('selection:');
    expect(text).toContain(
      'items                     [Item!]!  key @loading(value, count: 2) @list(Items) @paginate(Infinite) @updates(append,prepend)',
    );
    expect(text).toContain('  id                        ID!  key visible=false nullable');
    expect(text).toContain(
      '  ...Frag                   on Item  visible=false inlined @loading(value) arguments={"first":{"kind":"IntValue","value":"1"}}',
    );
    expect(text.split('\n')).toContain('  on Node');
  });

  it('prints (none) for every absent section', () => {
    const lines = formatExplanation(bareExplanation());
    expect(lines).toContain('variables   (none)');
    expect(lines).toContain('loading     (none)');
    expect(lines).toContain('policy      (none)');
    expect(lines).toContain('partial     false');
    expect(lines).toContain('lists       (none)');
    expect(lines).toContain('pagination  (none)');
    expect(lines).toContain('keys        (none)');
    expect(lines).toContain('selection:');
    expect(lines.at(-1)).toBe('  (none)');
  });
});

describe('formatReferences', () => {
  it('renders the definition, the count and every spread site', () => {
    const references: FragmentReferences = {
      fragment: 'Frag',
      definition: { file: 'src/Frag.gql', line: 1, column: 1, onType: 'Item' },
      references: [
        { document: 'Doc', kind: 'query', file: 'src/Doc.gql', line: 4, column: 3 },
        { document: 'Other', kind: 'fragment', file: 'src/Other.gql', line: 2, column: 5 },
      ],
    };
    expect(formatReferences(references)).toEqual([
      'Frag — fragment on Item',
      'definition  src/Frag.gql:1:1',
      'spreads     2',
      '  Doc                       src/Doc.gql:4:3  query',
      '  Other                     src/Other.gql:2:5  fragment',
    ]);
  });

  it('renders a missing definition without a type condition', () => {
    expect(formatReferences({ fragment: 'Gone', references: [] })).toEqual([
      'Gone — fragment',
      'definition  (none)',
      'spreads     0',
    ]);
  });

  it('keeps at least two spaces between columns when identifiers reach or exceed KEY_COLUMN', () => {
    const len25 = 'DocumentNameTwentyFiveChr';
    const len26 = 'DocumentNameTwentySixChars';
    const len32 = 'VeryLongDocumentIdentifierName32';
    const refLines = formatReferences({
      fragment: 'Frag',
      definition: { file: 'src/Frag.gql', line: 1, column: 1, onType: 'Item' },
      references: [
        { document: len25, kind: 'query', file: 'src/a.gql', line: 1, column: 1 },
        { document: len26, kind: 'query', file: 'src/b.gql', line: 2, column: 1 },
        { document: len32, kind: 'fragment', file: 'src/c.gql', line: 3, column: 1 },
      ],
    });
    for (const id of [len25, len26, len32]) {
      const row = refLines.find((entry) => entry.includes(id));
      expect(row).toMatch(new RegExp(`${id} {2,}\\S`, 'u'));
    }

    const usageLines = formatUsage({
      documents: 1,
      unusedOnly: false,
      diagnostics: [],
      entries: [
        {
          parentType: 'VeryLongGraphQLObjectType',
          parentKind: 'object',
          name: 'veryLongFieldName',
          memberKind: 'field',
          coordinate: 'VeryLongGraphQLObjectType.veryLongFieldName',
          type: 'String!',
          deprecated: false,
          used: true,
          aliases: [],
          operations: [len32],
          sites: [],
        },
      ],
      overlaps: [
        {
          field: 'species',
          canonicalArgs: 'id: 1',
          equality: 'exact',
          operations: [
            {
              operation: len26,
              file: 'src/op.gql',
              line: 1,
              column: 1,
              args: 'id: 1',
              hasVariables: false,
            },
          ],
        },
      ],
    });
    const coordRow = usageLines.find((entry) =>
      entry.includes('VeryLongGraphQLObjectType.veryLongFieldName'),
    );
    expect(coordRow).toMatch(/VeryLongGraphQLObjectType\.veryLongFieldName {2,}String!/u);
    const overlapRow = usageLines.find((entry) => entry.includes(len26));
    expect(overlapRow).toMatch(new RegExp(`${len26} {2,}src/op\\.gql:1:1`, 'u'));
  });
});
