/**
 * Whole-operation fetch completeness and pre-merge server-omission detection (FLM-161).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  Cache,
  Client,
  type Artifact,
  type SubscriptionSelection,
  type TransportRequest,
} from '../src/index.js';
import { createClient as createCoreClient } from '../src/core.js';

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;
const ID = { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true } as const;
const NAME = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } as const;

function userWithChildArtifact(): Artifact<'query', Record<string, unknown>> {
  return {
    name: 'UserWithBio',
    kind: 'query',
    hash: 'user-with-bio-hash',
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
              bio: {
                type: 'String',
                modifiers: 'String',
                keyRaw: 'bio',
                visible: false,
              },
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

const bioFragmentSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    bio: { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true },
  },
};

function bioFragmentArtifact(): Artifact<'fragment', { readonly bio: string | null }> {
  return {
    name: 'UserBio',
    kind: 'fragment',
    hash: 'user-bio-hash',
    raw: 'fragment UserBio on User { bio }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    selection: bioFragmentSelection,
  };
}

describe('whole-operation fetch completeness (FLM-161)', () => {
  it('fetches via client.query fast path and DocumentStore when parent fields are cached but a child fragment field is missing', async () => {
    const requests: TransportRequest[] = [];
    const client = new Client({
      fetch: async (request) => {
        requests.push(request);
        return {
          data: {
            user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Pallet Town trainer' },
          },
        };
      },
    });
    const artifact = userWithChildArtifact();
    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: {
              fields: { __typename: TYPENAME, id: ID, name: NAME },
            },
          },
        },
      },
      data: { user: { __typename: 'User', id: '1', name: 'Ash' } },
      variables: { id: '1' },
    });

    const maskedBefore = client.cache.read({
      selection: artifact.selection,
      variables: { id: '1' },
      checkFetch: true,
    });
    expect(maskedBefore.partial).toBe(false);
    expect(maskedBefore.fetchPartial).toBe(true);

    const first = await client.query(artifact, { variables: { id: '1' } });
    expect(requests).toHaveLength(1);
    expect(first.partial).toBe(false);
    expect(first.errors).toBeNull();

    const bio = client.readFragment(bioFragmentArtifact(), { parent: 'User:1', variables: {} });
    expect(bio.partial).toBe(false);
    expect(bio.data?.bio).toBe('Pallet Town trainer');

    const second = await client.query(artifact, { variables: { id: '1' } });
    expect(requests).toHaveLength(1);
    expect(second.source).toBe('cache');
  });

  it('keeps CacheOnly strictly offline even when a child fragment field is missing', async () => {
    let calls = 0;
    const client = new Client({
      fetch: async () => {
        calls += 1;
        return { data: null };
      },
    });
    const artifact = userWithChildArtifact();
    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: {
              fields: { __typename: TYPENAME, id: ID, name: NAME },
            },
          },
        },
      },
      data: { user: { __typename: 'User', id: '1', name: 'Ash' } },
      variables: { id: '1' },
    });

    const result = await client.query(artifact, {
      variables: { id: '1' },
      policy: 'CacheOnly',
    });
    expect(calls).toBe(0);
    expect(result.partial).toBe(false);
    expect(result.errors).toBeNull();
    expect(result.data).not.toBeNull();
  });

  it('triggers CoreClient.query fetch when a child fragment field is missing and hits cache once complete', async () => {
    let calls = 0;
    const parentOnly: Artifact<'query', Record<string, unknown>> = {
      name: 'UserNameOnly',
      kind: 'query',
      hash: 'user-name-only',
      raw: 'query UserNameOnly($id: ID!) { user(id: $id) { id name } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: {
              fields: { __typename: TYPENAME, id: ID, name: NAME },
            },
          },
        },
      },
    };
    const coreWarm = createCoreClient({
      fetch: async () => {
        calls += 1;
        return calls === 1
          ? { data: { user: { __typename: 'User', id: '1', name: 'Ash' } } }
          : { data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Champion' } } };
      },
    });
    await coreWarm.query(parentOnly, { variables: { id: '1' } });
    expect(calls).toBe(1);

    const artifact = userWithChildArtifact();
    const fetched = await coreWarm.query(artifact, { variables: { id: '1' } });
    expect(calls).toBe(2);
    expect(fetched.partial).toBe(false);
    expect(fetched.errors).toBeNull();

    const cached = await coreWarm.query(artifact, { variables: { id: '1' } });
    expect(calls).toBe(2);
    expect(cached.partial).toBe(false);
  });

  it('triggers queryPlugin recovery when a cache update leaves a child fragment field missing', async () => {
    let calls = 0;
    const client = new Client({
      fetch: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Kanto' } },
          };
        }
        return {
          data: { user: { __typename: 'User', id: '2', name: 'Misty', bio: 'Cerulean' } },
        };
      },
    });
    const artifact = userWithChildArtifact();
    const store = client.observe({ artifact, variables: { id: '1' } });
    const stop = store.subscribe(() => undefined);

    await store.send();
    expect(calls).toBe(1);

    client.cache.write({
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id: $id)',
            visible: true,
            selection: {
              fields: { __typename: TYPENAME, id: ID, name: NAME },
            },
          },
        },
      },
      data: { user: { __typename: 'User', id: '2', name: 'Misty' } },
      variables: { id: '1' },
    });
    await vi.waitFor(() => {
      expect(calls).toBe(2);
      expect(client.cache.storage.get('User:2', 'bio')).toBe('Cerulean');
    });
    stop();
  });

  it('handles bound fragment arguments, aliased spreads, lists, null link slots, inline objects, and abstract branches', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.registerFragment('LocalizedBio', {
      fields: {
        bio: {
          type: 'String',
          modifiers: 'String',
          keyRaw: 'bio(locale: $locale)',
          visible: true,
        },
      },
    });

    const selection: SubscriptionSelection = {
      fields: {
        items: {
          type: 'Node',
          modifiers: '[Node]',
          keyRaw: 'items',
          visible: true,
          abstractFields: {
            User: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                meta: {
                  type: 'Meta',
                  modifiers: 'Meta',
                  keyRaw: 'meta',
                  visible: false,
                  selection: {
                    fields: {
                      tag: { type: 'String', modifiers: 'String!', keyRaw: 'tag', visible: false },
                    },
                  },
                },
              },
              fragments: {
                LocalizedBio: {
                  arguments: { locale: { kind: 'StringValue', value: 'fr' } },
                },
              },
              fragmentAliases: {
                jpBio: {
                  fragment: 'LocalizedBio',
                  arguments: { locale: { kind: 'StringValue', value: 'jp' } },
                },
              },
            },
            '%other': {
              fields: { __typename: TYPENAME, id: ID },
            },
          },
        },
        roster: {
          type: 'User',
          modifiers: '[User!]!',
          keyRaw: 'roster',
          visible: true,
          list: { name: 'Roster', type: 'User', connection: false },
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              secret: { type: 'String', modifiers: 'String', keyRaw: 'secret', visible: false },
            },
          },
        },
      },
    };

    cache.storage.setLink('_ROOT_', 'items', ['User:1', null, 'Bot:2'], cache.storage.baseLayer());
    cache.storage.set('User:1', '__typename', 'User', cache.storage.baseLayer());
    cache.storage.set('User:1', 'id', '1', cache.storage.baseLayer());
    cache.storage.set('User:1', 'meta', { tag: 'starter' }, cache.storage.baseLayer());
    cache.storage.set('User:1', 'bio(locale: "fr")', 'Dresseur', cache.storage.baseLayer());
    cache.storage.set('Bot:2', '__typename', 'Bot', cache.storage.baseLayer());
    cache.storage.set('Bot:2', 'id', '2', cache.storage.baseLayer());
    cache.lists.register('Roster', { name: 'Roster', type: 'User', connection: false });
    cache.lists.seed('Roster', ['User:1'], cache.storage.baseLayer());
    cache.storage.set('User:1', 'secret', 'pikachu', cache.storage.baseLayer());

    expect(cache.read({ selection, variables: {}, checkFetch: true }).fetchPartial).toBe(true);

    cache.storage.set('User:1', 'bio(locale: "jp")', 'トレーナー', cache.storage.baseLayer());
    expect(cache.read({ selection, variables: {}, checkFetch: true }).fetchPartial).toBe(false);

    cache.storage.set('User:1', 'meta', {}, cache.storage.baseLayer());
    expect(cache.read({ selection, variables: {}, checkFetch: true }).fetchPartial).toBe(true);
  });

  it('handles deferred fields, @when, unbound args, cold lists, scalarKeys, and inline links under checkFetch', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.registerFragment('ConditionalFrag', {
      fields: {
        secret: {
          type: 'String',
          modifiers: 'String',
          keyRaw: 'secret(scope: $scope)',
          visible: true,
        },
      },
    });

    const selection: SubscriptionSelection = {
      fields: {
        user: {
          type: 'User',
          modifiers: 'User',
          keyRaw: 'user',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              deferredNote: {
                type: 'String',
                modifiers: 'String',
                keyRaw: 'deferredNote',
                visible: false,
                defer: { label: 'note', kind: 'fragment', path: ['user'] },
              },
              wrapper: {
                type: 'Wrapper',
                modifiers: 'Wrapper',
                keyRaw: 'wrapper',
                visible: false,
                selection: {
                  fields: {
                    friend: {
                      type: 'User',
                      modifiers: 'User',
                      keyRaw: 'friend',
                      visible: false,
                      selection: {
                        fields: {
                          __typename: TYPENAME,
                          id: ID,
                          name: NAME,
                        },
                        scalarKeys: ['__typename', 'id', 'name'],
                      },
                    },
                  },
                },
              },
            },
            fragments: {
              ConditionalFrag: {
                arguments: {},
                unbound: ['scope'],
                when: [{ variable: 'includeSecret', polarity: true }],
              },
            },
          },
        },
        coldList: {
          type: 'User',
          modifiers: '[User!]!',
          keyRaw: 'coldList',
          visible: false,
          list: { name: 'ColdList', type: 'User', connection: false },
          selection: {
            fields: { __typename: TYPENAME, id: ID },
            scalarKeys: ['__typename', 'id'],
          },
        },
      },
    };

    const base = cache.storage.baseLayer();
    cache.storage.setLink('_ROOT_', 'user', 'User:1', base);
    cache.storage.set('User:1', '__typename', 'User', base);
    cache.storage.set('User:1', 'id', '1', base);
    cache.storage.set('User:1', 'wrapper', { friend: 'User:2' }, base);
    cache.storage.set('User:2', '__typename', 'User', base);
    cache.storage.set('User:2', 'id', '2', base);
    cache.storage.set('User:2', 'name', 'Brock', base);

    const coldListOnly: SubscriptionSelection = {
      fields: {
        user: { type: 'User', modifiers: 'User', keyRaw: 'user', visible: true },
        coldList: selection.fields!.coldList!,
      },
    };
    expect(
      cache.read({ selection: coldListOnly, variables: {}, checkFetch: true }).fetchPartial,
    ).toBe(true);

    cache.lists.register('ColdList', { name: 'ColdList', type: 'User', connection: false });
    cache.lists.seed('ColdList', ['User:2'], base);
    expect(
      cache.read({ selection: coldListOnly, variables: {}, checkFetch: true }).fetchPartial,
    ).toBe(false);
    expect(
      cache.read({ selection, variables: { includeSecret: false }, checkFetch: true }).fetchPartial,
    ).toBe(true);

    cache.storage.set('User:1', 'deferredNote', 'arrived', base);
    expect(
      cache.read({ selection, variables: { includeSecret: false }, checkFetch: true }).fetchPartial,
    ).toBe(false);
    expect(
      cache.read({
        selection,
        variables: { includeSecret: true, scope: 'ignored' },
        checkFetch: true,
      }).fetchPartial,
    ).toBe(true);

    cache.storage.set('User:1', 'secret(scope: null)', 'ok', base);
    expect(
      cache.read({
        selection,
        variables: { includeSecret: true, scope: 'ignored' },
        checkFetch: true,
      }).fetchPartial,
    ).toBe(false);
  });
});

describe('pre-merge server-omission detection (FLM-161)', () => {
  it('emits an error naming the omitted field even when an older cached value exists', async () => {
    let call = 0;
    const client = new Client({
      throwOnError: false,
      fetch: async () => {
        call += 1;
        if (call === 1) {
          return {
            data: {
              user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Cached bio' },
            },
          };
        }
        return {
          data: {
            user: { __typename: 'User', id: '1', name: 'Ash' },
          },
        };
      },
    });
    const artifact = userWithChildArtifact();

    const first = await client.query(artifact, { variables: { id: '1' } });
    expect(first.errors).toBeNull();

    const second = await client.query(artifact, {
      variables: { id: '1' },
      policy: 'NetworkOnly',
    });
    expect(second.partial).toBe(false);
    expect(second.errors).toHaveLength(1);
    expect(second.errors?.[0]?.path).toEqual(['user', 'bio']);
    expect(second.errors?.[0]?.message).toContain('user.bio');
  });

  it('does not flag explicit null, already-errored paths, excluded branches, or active @defer fields', async () => {
    const deferredAndConditional: Artifact<'query', Record<string, unknown>> = {
      name: 'ConditionalUser',
      kind: 'query',
      hash: 'conditional-user-hash',
      raw: 'query ConditionalUser($show: Boolean!) { user { id name skipped @include(if: $show) deferred } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                name: { type: 'String', modifiers: 'String', keyRaw: 'name', visible: true },
                skipped: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'skipped',
                  visible: true,
                  directives: [
                    { name: 'include', arguments: { if: { kind: 'Variable', name: 'show' } } },
                  ],
                },
                deferred: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'deferred',
                  visible: true,
                  defer: { label: 'later', kind: 'fragment', path: ['user'] },
                },
                errored: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'errored',
                  visible: true,
                },
              },
            },
          },
        },
      },
    };

    const client = new Client({
      throwOnError: false,
      fetch: async () => ({
        data: { user: { __typename: 'User', id: '1', name: null } },
        errors: [{ message: 'Backend error', path: ['user', 'errored'] }],
      }),
    });

    const result = await client.query(deferredAndConditional, { variables: { show: false } });
    expect(result.errors).toEqual([{ message: 'Backend error', path: ['user', 'errored'] }]);
  });

  it('detects omitted fields in CoreClient before cache merge', async () => {
    let call = 0;
    const core = createCoreClient({
      fetch: async () => {
        call += 1;
        return call === 1
          ? { data: { user: { __typename: 'User', id: '1', name: 'Ash', bio: 'Old bio' } } }
          : { data: { user: { __typename: 'User', id: '1', name: 'Ash' } } };
      },
    });
    const artifact = userWithChildArtifact();
    await core.query(artifact, { variables: { id: '1' } });
    const refetched = await core.query(artifact, {
      variables: { id: '1' },
      policy: 'NetworkOnly',
    });
    expect(refetched.errors).toHaveLength(1);
    expect(refetched.errors?.[0]?.path).toEqual(['user', 'bio']);
  });

  it('detects omissions in arrays, abstract branches, registered spreads, aliases, and inactive @defer(if: false)', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.registerFragment('ExtraDetails', {
      fields: {
        nickname: { type: 'String', modifiers: 'String', keyRaw: 'nickname', visible: true },
      },
    });
    const selection: SubscriptionSelection = {
      fields: {
        feed: {
          type: 'Item',
          modifiers: '[Item]',
          keyRaw: 'feed',
          visible: true,
          abstractFields: {
            Book: {
              fields: {
                __typename: TYPENAME,
                title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
                summary: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'summary',
                  visible: true,
                  defer: {
                    label: 'summary',
                    kind: 'fragment',
                    path: ['feed'],
                    if: { kind: 'Variable', name: 'deferSummary' },
                  },
                },
              },
              fragments: {
                ExtraDetails: {
                  arguments: {},
                  when: [{ variable: 'withExtra', polarity: true }],
                },
              },
              fragmentAliases: {
                extraAlias: {
                  fragment: 'ExtraDetails',
                  arguments: {},
                },
              },
            },
            '%other': {
              fields: { __typename: TYPENAME, id: ID },
            },
          },
        },
        connection: {
          type: 'EdgeConnection',
          modifiers: 'EdgeConnection',
          keyRaw: 'connection',
          visible: true,
          list: { name: 'Conn', type: 'Edge', connection: true },
          selection: {
            fields: {
              edges: {
                type: 'Edge',
                modifiers: '[Edge!]!',
                keyRaw: 'edges',
                visible: true,
                selection: {
                  fields: {
                    cursor: {
                      type: 'String',
                      modifiers: 'String',
                      keyRaw: 'cursor',
                      visible: false,
                    },
                    node: {
                      type: 'User',
                      modifiers: 'User',
                      keyRaw: 'node',
                      visible: true,
                      selection: { fields: { id: ID } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const omissions = cache.detectPayloadOmissions(
      selection,
      {
        feed: [null, { __typename: 'Book', title: 'Dex' }, { __typename: 'Movie', id: 'm1' }],
        connection: { edges: [{ node: { id: '1' } }] },
      },
      { deferSummary: false, withExtra: true },
      null,
    );
    expect(omissions.map((entry) => entry.path)).toEqual([
      ['feed', 1, 'summary'],
      ['feed', 1, 'nickname'],
    ]);
  });

  it('ignores sibling branch fields on spec.selection when abstractFields includes %other', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    const selection: SubscriptionSelection = {
      fields: {
        item: {
          type: 'Item',
          modifiers: 'Item',
          keyRaw: 'item',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              bookOnly: { type: 'String', modifiers: 'String!', keyRaw: 'bookOnly', visible: true },
              movieOnly: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: 'movieOnly',
                visible: true,
              },
            },
          },
          abstractFields: {
            Book: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                bookOnly: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'bookOnly',
                  visible: true,
                },
              },
            },
            Movie: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                movieOnly: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'movieOnly',
                  visible: true,
                },
              },
            },
            '%other': {
              fields: { __typename: TYPENAME, id: ID },
            },
          },
        },
      },
    };

    expect(
      cache.detectPayloadOmissions(
        selection,
        { item: { __typename: 'Movie', id: 'm1', movieOnly: 'Inception' } },
        {},
        null,
      ),
    ).toEqual([]);
    expect(
      cache
        .detectPayloadOmissions(selection, { item: { __typename: 'Movie', id: 'm1' } }, {}, null)
        .map((entry) => entry.path),
    ).toEqual([['item', 'movieOnly']]);
  });
});
