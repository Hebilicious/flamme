/**
 * Holdback of incomplete non-partial data, retention boundaries, optimistic isolation, and
 * per-client fragment status tracking (FLM-162).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Client,
  type Artifact,
  type FragmentReference,
  type FragmentStatus,
  type SubscriptionSelection,
} from '../src/index.js';

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;
const ID = { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true } as const;
const NAME = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } as const;
const BIO = { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true } as const;

function userQueryArtifact(): Artifact<
  'query',
  { readonly user: { readonly id: string; readonly name: string } | null }
> {
  return {
    name: 'UserWithBio',
    kind: 'query',
    hash: 'user-with-bio',
    raw: 'query UserWithBio($id: ID!) { user(id: $id) { id name ...UserBio } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    selection: {
      fields: {
        user: {
          type: 'User',
          modifiers: 'User',
          keyRaw: 'user(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              name: NAME,
              bio: { ...BIO, visible: false },
            },
            fragments: {
              UserBio: { arguments: {} },
            },
          },
        },
      },
    },
  };
}

function bioFragmentArtifact(): Artifact<'fragment', { readonly bio: string | null }> {
  return {
    name: 'UserBio',
    kind: 'fragment',
    hash: 'user-bio',
    raw: 'fragment UserBio on User { bio }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    selection: {
      fields: { __typename: TYPENAME, bio: BIO },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('holdback and retention boundaries (FLM-162)', () => {
  it('holds back incomplete non-partial data as null and retains last confirmed complete data until clearData()', async () => {
    let call = 0;
    const client = new Client({
      throwOnError: false,
      fetch: async () => {
        call += 1;
        if (call === 1) {
          return {
            data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Kanto' } },
          };
        }
        return { data: null, errors: [{ message: 'Temporary outage' }] };
      },
    });
    const query = userQueryArtifact();
    const frag = bioFragmentArtifact();

    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID } },
          },
        },
      },
      data: { user: { __typename: 'User', id: '1' } },
      variables: { id: '1' },
    });

    expect(client.readQuery(query, { id: '1' }).data).toBeNull();
    expect(client.readQuery(query, { id: '1' }).partial).toBe(true);
    expect(client.readFragment(frag, { parent: 'User:1', variables: {} }).data).toBeNull();
    expect(client.readFragment(frag, { parent: 'User:1', variables: {} }).partial).toBe(true);

    const store = client.observe({ artifact: query, variables: { id: '1' } });
    const stop = store.subscribe(() => undefined);
    await store.send();
    expect(store.state.data?.user?.name).toBe('Ash');

    client.cache.storage.baseLayer().fields.get('User:1')?.delete('name');
    client.cache.refresh('User:1');
    client.flushNow();
    await Promise.resolve();
    await Promise.resolve();
    expect(store.state.data?.user?.name).toBe('Ash');

    await store.send({ policy: 'NetworkOnly' });
    expect(store.state.data?.user?.name).toBe('Ash');
    expect(store.state.errors?.[0]?.message).toBe('Temporary outage');

    client.cache.clearData();
    expect(store.state.data).toBeNull();
    stop();
  });

  it('holds back incomplete optimistic writes with a DEV warning and never retains rolled-back optimistic data', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = new Client({
      throwOnError: false,
      fetch: async () => ({
        data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Kanto' } },
      }),
    });
    const frag = bioFragmentArtifact();
    const received: (string | null | undefined)[] = [];
    const stop = client.subscribeFragment(frag, { parent: 'User:2', variables: {} }, (res) => {
      received.push(res.data?.bio);
    });

    const layer = client.cache.createLayer(true);
    client.cache.storage.set('User:2', '__typename', 'User', layer);
    client.cache.storage.set('User:2', 'id', '2', layer);
    client.cache.refresh('User:2');
    client.flushNow();

    expect(received.at(-1)).toBeUndefined();
    expect(warn.mock.calls.map((c) => String(c[0])).join(' ')).toContain('bio');

    client.cache.storage.set('User:2', 'bio', 'Optimistic bio', layer);
    client.cache.refresh('User:2');
    client.flushNow();
    expect(received.at(-1)).toBe('Optimistic bio');

    client.cache.clearLayer(layer, { resolve: false });
    client.flushNow();
    expect(received.at(-1)).toBeUndefined();
    stop();
  });

  it('holds back a list when a new row misses a field the list selects, while isolating row-fragment waits', () => {
    const listSelection: SubscriptionSelection = {
      fields: {
        users: {
          type: 'User',
          modifiers: '[User!]!',
          keyRaw: 'users',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              bio: { ...BIO, visible: false },
            },
            fragments: { UserBio: { arguments: {} } },
          },
        },
      },
    };
    const listArtifact: Artifact<'query', { readonly users: readonly { readonly id: string }[] }> =
      {
        name: 'UsersList',
        kind: 'query',
        hash: 'users-list',
        raw: 'query UsersList { users { id ...UserBio } }',
        rootType: 'Query',
        stripVariables: [],
        pluginData: {},
        selection: listSelection,
      };
    const client = new Client({ fetch: async () => ({ data: null }) });
    const base = client.cache.storage.baseLayer();
    client.cache.storage.setLink('_ROOT_', 'users', ['User:1', 'User:2'], base);
    client.cache.storage.set('User:1', 'id', '1', base);
    client.cache.storage.set('User:1', 'bio', 'Complete', base);
    client.cache.storage.set('User:2', 'id', '2', base);

    const listRead = client.readQuery(listArtifact, {});
    expect(listRead.partial).toBe(false);
    expect(listRead.data?.users).toHaveLength(2);

    const row1 = client.readFragment(bioFragmentArtifact(), { parent: 'User:1', variables: {} });
    const row2 = client.readFragment(bioFragmentArtifact(), { parent: 'User:2', variables: {} });
    expect(row1.data).toEqual({ bio: 'Complete' });
    expect(row2.data).toBeNull();
    expect(row2.partial).toBe(true);
  });
});

describe('FragmentStatusTracker — pending, settled errors, superseding, and cancellation (FLM-162)', () => {
  it('tracks pending and settled errors surviving mount, ignores aborts, and clears on retry success', async () => {
    let call = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const client = new Client({
      throwOnError: false,
      fetch: async (_request, signal) => {
        call += 1;
        if (call === 1) {
          await firstGate;
          return {
            data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: null } },
            errors: [{ message: 'Bio unavailable', path: ['user', 'bio'] }],
          };
        }
        if (call === 2) {
          if (signal.aborted) {
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          }
          return await new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            });
          });
        }
        return {
          data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Recovered bio' } },
        };
      },
    });
    const query = userQueryArtifact();
    const ref = { parent: 'User:1', variables: {} };
    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID, name: NAME } },
          },
        },
      },
      data: { user: { __typename: 'User', id: '1', name: 'Ash' } },
      variables: { id: '1' },
    });

    const observed: FragmentStatus[] = [];
    const stop = client.subscribeFragmentStatus('UserBio', ref, (status) => observed.push(status));

    const first = client.query(query, { variables: { id: '1' } });
    await Promise.resolve();
    expect(client.fragmentStatus('UserBio', ref).pending).toBe(true);

    releaseFirst();
    await first;
    expect(client.fragmentStatus('UserBio', ref)).toEqual({
      pending: false,
      errors: [{ message: 'Bio unavailable', path: ['user', 'bio'] }],
    });

    const controller = new AbortController();
    const second = client
      .query(query, { variables: { id: '1' }, policy: 'NetworkOnly', signal: controller.signal })
      .catch(() => undefined);
    await Promise.resolve();
    expect(client.fragmentStatus('UserBio', ref).pending).toBe(true);
    controller.abort();
    await second;

    expect(client.fragmentStatus('UserBio', ref)).toEqual({
      pending: false,
      errors: [{ message: 'Bio unavailable', path: ['user', 'bio'] }],
    });

    await client.query(query, { variables: { id: '1' }, policy: 'NetworkOnly' });
    expect(client.fragmentStatus('UserBio', ref)).toEqual({ pending: false, errors: null });
    expect(observed.some((entry) => entry.pending)).toBe(true);
    stop();
  });

  it('isolates sibling fragment errors by selected fields and holds back unannotated missing fields under @loading', async () => {
    const bioSel: SubscriptionSelection = {
      fields: { __typename: TYPENAME, bio: BIO },
    };
    const avatarSel: SubscriptionSelection = {
      fields: {
        __typename: TYPENAME,
        avatar: { type: 'String', modifiers: 'String', keyRaw: 'avatar', visible: true },
      },
    };
    const siblingQuery: Artifact<'query'> = {
      name: 'SiblingQuery',
      kind: 'query',
      hash: 'sibling-query',
      raw: 'query SiblingQuery { user { ...Bio ...Avatar } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      selection: {
        fields: {
          __typename: TYPENAME,
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                bio: { ...BIO, visible: false },
                avatar: { type: 'String', modifiers: 'String', keyRaw: 'avatar', visible: false },
              },
              fragments: {
                Bio: { arguments: {} },
                Avatar: { arguments: {} },
              },
            },
          },
        },
      },
    };

    const client = new Client({
      fetch: async () => ({
        data: { user: { __typename: 'User', id: '1', bio: null, avatar: 'a.png' } },
        errors: [{ message: 'Bio failed', path: ['user', 'bio'] }],
      }),
    });
    client.cache.registerFragment('Bio', bioSel);
    client.cache.registerFragment('Avatar', avatarSel);

    await client.query(siblingQuery);
    const ref: FragmentReference = { parent: 'User:1', variables: {} };
    expect(client.fragmentStatus('Bio', ref).errors).toEqual([
      { message: 'Bio failed', path: ['user', 'bio'] },
    ]);
    expect(client.fragmentStatus('Avatar', ref).errors).toBeNull();

    const loadingFragment: Artifact<'fragment', { name: string; bio: string }> = {
      name: 'PartialLoadingFrag',
      kind: 'fragment',
      hash: 'partial-loading-frag',
      raw: 'fragment PartialLoadingFrag on User { name @loading bio }',
      rootType: 'User',
      stripVariables: [],
      pluginData: {},
      enableLoadingState: 'local',
      partial: false,
      selection: {
        fields: {
          __typename: TYPENAME,
          name: { ...NAME, loading: { kind: 'value' } },
          bio: BIO,
        },
      },
    };
    client.cache.clearData();
    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user',
            selection: { fields: { __typename: TYPENAME, id: ID } },
          },
        },
      },
      data: { user: { __typename: 'User', id: '2' } },
      variables: {},
    });
    expect(
      client.readFragment(loadingFragment, { parent: 'User:2', variables: {} }).data,
    ).toBeNull();
    client.dispose();
  });
});
