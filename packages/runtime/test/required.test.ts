/**
 * `@required` at runtime: the compiler types a required field non-null and its direct parent
 * nullable, so the read must null the enclosing object (never hand back a `null` where the type
 * promises a value), report `partial: true`, and make the null observable through the DEV warning
 * channel. An abstract parent with `abstractHasRequired` is poisoned instead of nulled, because
 * only some of its branches declare the required child.
 *
 * The selections mirror the emitter's output; `packages/core/test/required-directive.test.ts`
 * drives the same behaviour off the generated selection.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Cache,
  CACHE_MISS,
  Client,
  REQUIRED_MISSING_TYPENAME,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
} from '../src/index.js';
import { createClient } from '../src/core.js';
import { asRecord } from './cache/assert.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const ID: FieldSpec = { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true };
const NAME_REQUIRED: FieldSpec = {
  type: 'String',
  modifiers: 'String',
  keyRaw: 'name',
  required: true,
  visible: true,
};
const NAME_PLAIN: FieldSpec = {
  type: 'String',
  modifiers: 'String',
  keyRaw: 'name',
  visible: true,
};

/** `species(id: $id) { id name }` with `species: Species` nullable and `name: String` nullable. */
function speciesSelection(name: FieldSpec, visible = true): SubscriptionSelection {
  return {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        nullable: true,
        visible: true,
        selection: { fields: { __typename: TYPENAME, id: ID, name: { ...name, visible } } },
      },
    },
  };
}

/** `connection { edges { cursor @required } }` with `edges: [Edge!]!` non-null in the schema. */
const listSelection: SubscriptionSelection = {
  fields: {
    connection: {
      type: 'Connection',
      modifiers: 'Connection',
      keyRaw: 'connection',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          edges: {
            type: 'Edge',
            modifiers: '[Edge!]!',
            keyRaw: 'edges',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                cursor: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'cursor',
                  required: true,
                  visible: true,
                },
              },
            },
          },
        },
      },
    },
  },
};

/** `node(id: $id) { ... on Ghost { name @required } ... on Legend { id } }`, `node: Node` abstract. */
const abstractSelection: SubscriptionSelection = {
  fields: {
    node: {
      type: 'Node',
      modifiers: 'Node',
      keyRaw: 'node(id: $id)',
      nullable: true,
      visible: true,
      abstract: true,
      abstractHasRequired: true,
      selection: {
        fields: { __typename: TYPENAME, id: ID, name: NAME_REQUIRED },
      },
      abstractFields: {
        Ghost: { fields: { __typename: TYPENAME, id: ID, name: NAME_REQUIRED } },
        '%other': { fields: { __typename: TYPENAME, id: ID } },
      },
    },
  },
};

function cacheWith(selection: SubscriptionSelection, data: Record<string, unknown>): Cache {
  const cache = new Cache({ defaultKeys: ['id'] });
  cache.write({ selection, data, variables: { id: 1 } });
  return cache;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('@required — a missing or null field nulls the enclosing object', () => {
  it('is observable, partial, and warned about in DEV', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const selection = speciesSelection(NAME_REQUIRED);
    const cache = cacheWith(selection, { species: { __typename: 'Species', id: 1 } });
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1 } });
    expect(read.data?.['species']).toBeNull();
    expect(read.partial).toBe(true);
    const messages = warn.mock.calls.map((call) => String(call[0])).join(' ');
    expect(messages).toContain('@required');
    expect(messages).toContain('"name"');
    expect(messages).toContain('Species:1');
  });

  it('bubbles an explicit server null without marking the read partial', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const selection = speciesSelection(NAME_REQUIRED);
    const cache = cacheWith(selection, {
      species: { __typename: 'Species', id: 1, name: null },
    });
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1 } });
    expect(read.data?.['species']).toBeNull();
    expect(read.partial).toBe(false);
    expect(read.requiredNullPath).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('does not warn and stays whole when the field is there', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const selection = speciesSelection(NAME_REQUIRED);
    const cache = cacheWith(selection, {
      species: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
    });
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1 } });
    const species = asRecord(read.data?.['species']);
    expect(species['name']).toBe('Bulbasaur');
    expect(read.partial).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves a nullable field without @required alone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const selection = speciesSelection(NAME_PLAIN);
    const cache = cacheWith(selection, { species: { __typename: 'Species', id: 1 } });
    const read = cache.read<Record<string, unknown>>({
      selection,
      variables: { id: 1 },
      mask: false,
    });
    expect(asRecord(read.data?.['species'])['name']).toBeNull();
    expect(read.partial).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('is skipped by a masked read of an invisible required field', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const selection = speciesSelection(NAME_REQUIRED, false);
    const cache = cacheWith(selection, { species: { __typename: 'Species', id: 1 } });
    const masked = cache.read<Record<string, unknown>>({ selection, variables: { id: 1 } });
    expect(asRecord(masked.data?.['species'])['id']).toBe(1);
    expect(masked.partial).toBe(false);
    const unmasked = cache.read<Record<string, unknown>>({
      selection,
      variables: { id: 1 },
      mask: false,
    });
    expect(unmasked.data?.['species']).toBeNull();
    expect(unmasked.partial).toBe(true);
    expect(warn).toHaveBeenCalled();
  });
});

describe('@required — the null bubbles no further than the nearest nullable position', () => {
  it('nulls the nullable list whose non-null element holds the required field', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cache = cacheWith(listSelection, {
      connection: { __typename: 'Connection', edges: [{ __typename: 'Edge' }] },
    });
    const read = cache.read<Record<string, unknown>>({
      selection: listSelection,
      variables: { id: 1 },
    });
    const connection = asRecord(read.data?.['connection']);
    expect(connection['edges']).toBeNull();
    expect(read.partial).toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it('keeps a list whose elements are all complete', () => {
    const cache = cacheWith(listSelection, {
      connection: { __typename: 'Connection', edges: [{ __typename: 'Edge', cursor: 'a' }] },
    });
    const read = cache.read<Record<string, unknown>>({
      selection: listSelection,
      variables: { id: 1 },
    });
    expect(asRecord(read.data?.['connection'])['edges']).toEqual([{ cursor: 'a' }]);
  });

  it('poisons an abstract parent instead of nulling it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.write({
      selection: abstractSelection,
      data: { node: { __typename: 'Ghost', id: 'g1' } },
      variables: { id: 'g1' },
    });
    const read = cache.read<Record<string, unknown>>({
      selection: abstractSelection,
      variables: { id: 'g1' },
    });
    expect(read.data?.['node']).not.toBeNull();
    const node = asRecord(read.data?.['node']);
    expect(node['__typename']).toBe(REQUIRED_MISSING_TYPENAME);
    expect(read.partial).toBe(true);
    expect(warn).toHaveBeenCalled();
  });
});

describe('@required — root-reaching null cascade emits a synthetic failure without refetch loops', () => {
  const rootCascadeSelection: SubscriptionSelection = {
    fields: {
      viewer: {
        type: 'Viewer',
        modifiers: 'Viewer!',
        keyRaw: 'viewer',
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: ID,
            name: NAME_REQUIRED,
          },
        },
      },
    },
  };

  function rootCascadeArtifact(): Artifact<'query', Record<string, unknown>> {
    return {
      name: 'ViewerRequired',
      kind: 'query',
      hash: 'viewer-required-hash',
      raw: 'query ViewerRequired { viewer { id name } }',
      rootType: 'Query',
      selection: rootCascadeSelection,
      pluginData: {},
      stripVariables: [],
    };
  }

  it('records requiredNullPath on a root-reaching server null without setting partial', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cache = cacheWith(rootCascadeSelection, {
      viewer: { __typename: 'Viewer', id: 1, name: null },
    });
    const read = cache.read<Record<string, unknown>>({
      selection: rootCascadeSelection,
      variables: {},
    });
    expect(read.data).toBeNull();
    expect(read.partial).toBe(false);
    expect(read.requiredNullPath).toEqual(['viewer', 'name']);
  });

  it('emits a synthetic failure naming the path, does not loop on CacheOrNetwork, and clears retained data', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let calls = 0;
    let currentName: string | null = 'Ash';
    const client = new Client({
      throwOnError: false,
      fetch: async () => {
        calls += 1;
        return {
          data: { viewer: { __typename: 'Viewer', id: 1, name: currentName } },
        };
      },
    });
    const artifact = rootCascadeArtifact();
    const store = client.observe({ artifact });

    const first = await store.send();
    expect(asRecord(first.data?.['viewer'])['name']).toBe('Ash');
    expect(first.errors).toBeNull();
    expect(calls).toBe(1);

    currentName = null;
    const second = await store.send({ policy: 'NetworkOnly' });
    expect(second.data).toBeNull();
    expect(second.partial).toBe(false);
    expect(second.errors).toHaveLength(1);
    expect(second.errors?.[0]?.path).toEqual(['viewer', 'name']);
    expect(second.errors?.[0]?.message).toContain('viewer.name');
    expect(calls).toBe(2);

    const third = await client.query(artifact, { policy: 'CacheOrNetwork' });
    expect(third.data).toBeNull();
    expect(third.partial).toBe(false);
    expect(third.errors?.[0]?.path).toEqual(['viewer', 'name']);
    expect(calls).toBe(2);
  });

  it('preserves server GraphQL errors without duplicating a synthetic failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = new Client({
      throwOnError: false,
      fetch: async () => ({
        data: { viewer: { __typename: 'Viewer', id: 1, name: null } },
        errors: [{ message: 'Viewer name forbidden', path: ['viewer', 'name'] }],
      }),
    });

    const result = await client.query(rootCascadeArtifact());
    expect(result.data).toBeNull();
    expect(result.errors).toEqual([{ message: 'Viewer name forbidden', path: ['viewer', 'name'] }]);
  });

  it('keeps CacheOnly misses non-fatal when the @required field was never loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = new Client({
      fetch: async () => {
        throw new Error('network should not be called');
      },
    });
    client.cache.write({
      selection: rootCascadeSelection,
      data: { viewer: { __typename: 'Viewer', id: 1 } },
      variables: {},
    });

    const result = await client.query(rootCascadeArtifact(), { policy: 'CacheOnly' });
    expect(result.data).toBeNull();
    expect(result.partial).toBe(true);
    expect(result.errors).toEqual([CACHE_MISS]);
  });

  it('surfaces the synthetic error in CoreClient without triggering a refetch loop', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let calls = 0;
    const core = createClient({
      fetch: async () => {
        calls += 1;
        return { data: { viewer: { __typename: 'Viewer', id: 1, name: null } } };
      },
    });
    const artifact = rootCascadeArtifact();

    const first = await core.query(artifact);
    expect(first.data).toBeNull();
    expect(first.partial).toBe(false);
    expect(first.errors?.[0]?.path).toEqual(['viewer', 'name']);
    expect(calls).toBe(1);

    const second = await core.query(artifact, { policy: 'CacheOrNetwork' });
    expect(second.data).toBeNull();
    expect(second.partial).toBe(false);
    expect(second.errors?.[0]?.path).toEqual(['viewer', 'name']);
    expect(calls).toBe(1);
  });
});
