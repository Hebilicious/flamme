/**
 * `@when` / `@when_not` on a list-operation spread (§6.7).
 *
 * Houdini compares an operation's own conditions, resolved against the **mutation's** variables,
 * with the filters the list's declaring field was written under (`cache/lists.ts:524-553`). Flamme
 * keeps one membership array per list name, so the filter set is remembered on the manager keyed by
 * that name: the declaring field's arguments resolved at write time, replaced only by a registration
 * that carries filters of its own. A `must` entry that does not match, or a `mustNot` entry that
 * does, skips the operation entirely.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  type FieldSpec,
  type GraphQLValue,
  type ListOperation,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';

const CONFIG = { keys: { Item: ['id'] }, defaultKeys: ['id'] };
const LIST = 'All_Items';
const ITEM_1 = 'Item:1';
const ITEM_2 = 'Item:2';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const idField = (): FieldSpec => ({ type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true });

/** `items(status: $status, filter: $filter) @list(name: "All_Items") { id }`. */
const itemsSelection: SubscriptionSelection = {
  fields: {
    items: {
      type: 'Item',
      modifiers: '[Item!]!',
      keyRaw: 'items(status: $status, filter: $filter)',
      visible: true,
      list: { name: LIST, connection: false, type: 'Item' },
      filters: {
        status: { kind: 'Variable', name: 'status' },
        filter: { kind: 'Variable', name: 'filter' },
      },
      selection: { fields: { __typename: TYPENAME, id: idField() } },
    },
  },
};

const variable = (name: string): GraphQLValue => ({ kind: 'Variable', name });
const text = (value: string): GraphQLValue => ({ kind: 'StringValue', value });
const int = (value: number): GraphQLValue => ({ kind: 'IntValue', value: String(value) });
const listOf = (...values: readonly GraphQLValue[]): GraphQLValue => ({
  kind: 'ListValue',
  values,
});
const objectOf = (fields: Readonly<Record<string, GraphQLValue>>): GraphQLValue => ({
  kind: 'ObjectValue',
  fields,
});

/** A cache whose `All_Items` registration carries the declaring field's resolved filters. */
function seeded(variables: Variables): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: itemsSelection,
    data: { items: [{ __typename: 'Item', id: 1 }] },
    variables,
  });
  return cache;
}

const spec = (): {
  readonly name: string;
  readonly connection: boolean;
  readonly type: string;
} => ({
  name: LIST,
  connection: false,
  type: 'Item',
});

/** One insert operation for the list, with the caller's `@when`/`@when_not` metadata. */
function insert(
  cache: Cache,
  when: ListOperation['when'],
  variables: Variables,
  target: string = ITEM_2,
): void {
  cache.lists.apply(
    {
      action: 'insert',
      list: LIST,
      position: 'last',
      target: 'single',
      ...(when === undefined ? {} : { when }),
    },
    target,
    cache.storage.topLayer(),
    variables,
  );
}

describe('@when / @when_not list filters', () => {
  it('applies the operation when every @when entry matches the stored filters', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, { must: { status: variable('status') } }, { status: 'active' });
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('applies the operation when a @when literal matches the stored filters', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, { must: { status: text('active') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('skips the operation when a @when entry does not match', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, { must: { status: variable('status') } }, { status: 'inactive' });
    expect(cache.list(LIST).ids()).toEqual([ITEM_1]);
  });

  it('skips the operation when a variable the caller never passed cannot match', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, { must: { status: variable('status') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_1]);
  });

  it('an unpassed variable matches a filter the list never stored', () => {
    const cache = new Cache(CONFIG);
    cache.lists.register(LIST, spec());
    insert(cache, { must: { status: variable('status') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_2]);
  });

  it('skips the operation when a @when_not entry matches', () => {
    const cache = seeded({ status: 'archived' });
    insert(cache, { mustNot: { status: text('archived') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_1]);
  });

  it('applies the operation when every @when_not entry does not match', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, { mustNot: { status: text('archived') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('applies the operation when both polarities hold', () => {
    const cache = seeded({ status: 'active' });
    insert(
      cache,
      { must: { status: text('active') }, mustNot: { status: text('archived') } },
      { status: 'active' },
    );
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('compares object and array filters by deep equality', () => {
    const cache = seeded({ filter: { tags: ['a', 'b'], nested: { page: 1 } } });
    insert(
      cache,
      {
        must: {
          filter: objectOf({
            tags: listOf(text('a'), text('b')),
            nested: objectOf({ page: int(1) }),
          }),
        },
      },
      {},
    );
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('treats a different array order or a different scalar as a mismatch', () => {
    const cache = seeded({ filter: { tags: ['a', 'b'], nested: { page: 1 } } });
    insert(
      cache,
      {
        must: {
          filter: objectOf({
            tags: listOf(text('b'), text('a')),
            nested: objectOf({ page: int(1) }),
          }),
        },
      },
      {},
    );
    expect(cache.list(LIST).ids()).toEqual([ITEM_1]);
    insert(
      cache,
      {
        must: {
          filter: objectOf({
            tags: listOf(text('a'), text('b')),
            nested: objectOf({ page: int(2) }),
          }),
        },
      },
      {},
      'Item:3',
    );
    expect(cache.list(LIST).ids()).toEqual([ITEM_1]);
  });

  it('a registration without filters leaves the ones already remembered', () => {
    const cache = seeded({ status: 'active' });
    // the mutation payload's own `listSpecFor` lookup registers without filters (see the mutation
    // plugin): it must not erase what the list's own query stored
    cache.lists.register(LIST, spec());
    insert(cache, { must: { status: text('active') } }, {});
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });

  it('a registration that carries filters replaces them', () => {
    const cache = seeded({ status: 'active' });
    cache.lists.register(LIST, spec(), { status: 'archived' });
    insert(cache, { must: { status: text('active') } }, {}, 'Item:3');
    insert(cache, { must: { status: text('archived') } }, {}, 'Item:4');
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, 'Item:4']);
  });

  it('an operation with no @when metadata always applies', () => {
    const cache = seeded({ status: 'active' });
    insert(cache, undefined, { status: 'inactive' });
    expect(cache.list(LIST).ids()).toEqual([ITEM_1, ITEM_2]);
  });
});
