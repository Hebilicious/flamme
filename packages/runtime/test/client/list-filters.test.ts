/**
 * `@when` / `@when_not` on a mutation's list-operation spread, end to end (§6.7, §7.10).
 *
 * The compiler records the spread's conditions on `ListOperation.when` and the runtime has to
 * resolve them against the **mutation's** variables, not the list query's: `applyOperations` is the
 * seam that carries them (`plugins/mutation.ts`). The filter set it compares against is the one the
 * declaring field stored when its own query was written, resolved from that query's variables.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
  type TransportFn,
  type TransportResponse,
  type Variables,
} from '../../src/index.js';

const KEYS = { Item: ['id'] };
const DEFAULT_KEYS = ['id'];
const LIST = 'All_Items';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const idField = (): FieldSpec => ({ type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true });

/** `items(status: $status) @list(name: "All_Items") { id }`. */
const itemsSelection: SubscriptionSelection = {
  fields: {
    items: {
      type: 'Item',
      modifiers: '[Item!]!',
      keyRaw: 'items(status: $status)',
      visible: true,
      list: { name: LIST, connection: false, type: 'Item' },
      filters: { status: { kind: 'Variable', name: 'status' } },
      selection: { fields: { __typename: TYPENAME, id: idField() } },
    },
  },
};

function itemsArtifact(): Artifact<
  'query',
  { readonly items?: readonly { readonly id?: string }[] }
> {
  return {
    name: 'Items',
    kind: 'query',
    hash: 'items-hash',
    raw: 'query Items($status: String!) { items(status: $status) @list(name: "All_Items") { id } }',
    rootType: 'Query',
    selection: itemsSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
    input: {
      fields: { status: 'String!' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
  };
}

/** `mutation AddItem($status: String!) { addItem { item { id ...All_Items_insert @when(status: $status) } } }`. */
function addItemArtifact(): Artifact<'mutation'> {
  const item: FieldSpec = {
    type: 'Item',
    modifiers: 'Item',
    keyRaw: 'item',
    nullable: true,
    visible: true,
    operations: [
      {
        action: 'insert',
        list: LIST,
        position: 'last',
        target: 'single',
        when: { must: { status: { kind: 'Variable', name: 'status' } } },
      },
    ],
    selection: { fields: { __typename: TYPENAME, id: idField() } },
  };
  return {
    name: 'AddItem',
    kind: 'mutation',
    hash: 'add-item-hash',
    raw: 'mutation AddItem($status: String!) { addItem { item { id } } }',
    rootType: 'Mutation',
    selection: {
      fields: {
        addItem: {
          type: 'AddItemOutput',
          modifiers: 'AddItemOutput',
          keyRaw: 'addItem',
          nullable: true,
          visible: true,
          selection: { fields: { __typename: TYPENAME, item } },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: {
      fields: { status: 'String!' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
  };
}

/** A transport that answers each operation from a table; an unknown operation is a test bug. */
function tableTransport(responses: Readonly<Record<string, TransportResponse>>): TransportFn {
  return async (request) => {
    const response = responses[request.operationName ?? ''];
    if (response === undefined) {
      throw new Error(`unexpected request "${request.operationName ?? ''}"`);
    }
    return response;
  };
}

const RESPONSES = {
  Items: { data: { items: [{ __typename: 'Item', id: '1' }] } },
  AddItem: {
    data: { addItem: { __typename: 'AddItemOutput', item: { __typename: 'Item', id: '9' } } },
  },
} as const;

/** Loads the list under `status`, then applies the mutation's operation with `variables`. */
async function mutate(variables: Variables): Promise<readonly string[]> {
  const client = createClient({
    fetch: tableTransport(RESPONSES),
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  await client.query(itemsArtifact(), { variables: { status: 'active' } });
  await client.mutate(addItemArtifact(), { variables });
  return client.cache.lists.ids(LIST);
}

describe('mutation list filters', () => {
  it('applies the operation when the mutation’s variables match the stored filters', async () => {
    expect(await mutate({ status: 'active' })).toEqual(['Item:1', 'Item:9']);
  });

  it('skips the operation when the mutation’s variables do not match', async () => {
    expect(await mutate({ status: 'inactive' })).toEqual(['Item:1']);
  });

  it('skips the operation when the caller passed none of the variables it asks for', async () => {
    expect(await mutate({})).toEqual(['Item:1']);
  });
});
