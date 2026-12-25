import { describe, expect, it } from 'vitest';

import {
  HttpError,
  MissingRecordError,
  NetworkError,
  hasFragment,
  type Artifact,
  type FragmentRef,
} from '../src/index.js';
import { createMockClient, mockFragment } from '../src/testing.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  spriteInfoSelection,
  type InfoData,
} from './client/fixture.js';

interface SpriteData {
  readonly id: number;
  readonly name: string;
  readonly sprites: { readonly front: string; readonly back: string };
}

type SpriteKey = { readonly ' $fragments': { readonly SpriteInfo: FragmentRef } };

const SpriteInfoArtifact: Artifact<'fragment', SpriteData, never, SpriteKey> = {
  name: 'SpriteInfo',
  kind: 'fragment',
  hash: 'sprite-info-testing-hash',
  raw: 'fragment SpriteInfo on Species { id name sprites { front back } }',
  rootType: 'Species',
  selection: spriteInfoSelection,
  stripVariables: [],
  pluginData: {},
};

const DeferredSpeciesArtifact: Artifact<
  'query',
  { readonly species: { readonly id: number; readonly name: string; readonly bio?: string } }
> = {
  name: 'DeferredSpecies',
  kind: 'query',
  hash: 'deferred-species-testing-hash',
  raw: 'query DeferredSpecies { species { id name ... @defer(label: "bio") { bio } } }',
  rootType: 'Query',
  deferred: [{ label: 'bio', path: ['species'], kind: 'fragment' }],
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species!',
        keyRaw: 'species',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            bio: {
              type: 'String',
              modifiers: 'String',
              keyRaw: 'bio',
              visible: true,
              defer: { label: 'bio', path: ['species'], kind: 'fragment' },
            },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const MessageSubArtifact: Artifact<
  'subscription',
  { readonly messageAdded: { readonly id: string; readonly body: string } }
> = {
  name: 'OnMessage',
  kind: 'subscription',
  hash: 'on-message-testing-hash',
  raw: 'subscription OnMessage { messageAdded { id body } }',
  rootType: 'Subscription',
  selection: {
    fields: {
      messageAdded: {
        type: 'Message',
        modifiers: 'Message!',
        keyRaw: 'messageAdded',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            body: { type: 'String', modifiers: 'String!', keyRaw: 'body', visible: true },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

async function waitUntil(predicate: () => boolean, turns = 32): Promise<void> {
  if (predicate()) {
    return;
  }
  if (turns <= 0) {
    throw new Error('waitUntil: condition never became true');
  }
  await Promise.resolve();
  return waitUntil(predicate, turns - 1);
}

describe('createMockClient', () => {
  it('serves deterministic queued FIFO responses and falls back to handlers', async () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    mock.respond(infoArtifact(), { data: infoPayload({ name: 'First' }) });
    mock.respond(infoArtifact(), (request) => ({
      data: infoPayload({ name: `Handled:${String(request.variables['id'])}` }),
    }));

    const first = await mock.client.query<InfoData>(infoArtifact(), {
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
    });
    const second = await mock.client.query<InfoData>(infoArtifact(), {
      variables: { id: 2 },
      policy: 'NetworkOnly',
    });

    expect(first.data?.species?.name).toBe('First');
    expect(second.data?.species?.name).toBe('Handled:2');
    expect(mock.requestsFor(infoArtifact())).toHaveLength(2);
    expect(mock.inFlight).toBe(0);
    mock.dispose();
  });

  it('fails fast on unmatched requests by default and supports transport failures', async () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    let unmatchedError: unknown;
    try {
      await mock.client.query(infoArtifact(), { variables: INFO_VARIABLES });
    } catch (error) {
      unmatchedError = error;
    }
    expect(unmatchedError).toBeInstanceOf(NetworkError);
    const causeMessage =
      unmatchedError instanceof NetworkError && unmatchedError.cause instanceof Error
        ? unmatchedError.cause.message
        : '';
    expect(causeMessage).toMatch(/unexpected request for operation "Info"/u);
    expect(mock.requests).toHaveLength(1);

    mock.respond('Info', { fail: { status: 503 } });
    await expect(
      mock.client.query(infoArtifact(), { variables: INFO_VARIABLES, policy: 'NetworkOnly' }),
    ).rejects.toBeInstanceOf(HttpError);

    mock.respond('Info', { fail: 'network' });
    await expect(
      mock.client.query(infoArtifact(), { variables: INFO_VARIABLES, policy: 'NetworkOnly' }),
    ).rejects.toBeInstanceOf(NetworkError);
    mock.dispose();
  });

  it('propagates AbortSignal for parked, delayed, and pre-aborted requests and resets cleanly', async () => {
    const mock = createMockClient({
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      unmatched: 'park',
    });

    const controller = new AbortController();
    const pending = mock.client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      signal: controller.signal,
    });
    await waitUntil(() => mock.inFlight === 1);
    expect(mock.inFlight).toBe(1);
    controller.abort(new Error('cancelled-by-test'));
    await expect(pending).rejects.toThrow('cancelled-by-test');
    expect(mock.inFlight).toBe(0);
    expect(mock.aborted).toBe(1);

    mock.respond('Info', { data: infoPayload(), delayMs: 50 });
    const delayedController = new AbortController();
    const delayed = mock.client.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      policy: 'NetworkOnly',
      signal: delayedController.signal,
    });
    delayedController.abort();
    await expect(delayed).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.aborted).toBe(2);

    mock.respond('Info', { data: infoPayload() });
    await mock.client.query(infoArtifact(), { variables: INFO_VARIABLES });
    expect(mock.client.readQuery(infoArtifact(), INFO_VARIABLES).data?.species?.name).toBe(
      'Bulbasaur',
    );

    mock.reset();
    expect(mock.requests).toHaveLength(0);
    expect(mock.aborted).toBe(0);
    expect(mock.client.readQuery(infoArtifact(), INFO_VARIABLES).data).toBeNull();
    mock.dispose();
  });

  it('delivers @defer incremental parts deterministically', async () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const seenFirstStates: string[] = [];
    mock.respond(DeferredSpeciesArtifact, {
      data: {
        species: { __typename: 'Species', id: 25, name: 'Pikachu' },
      },
      incremental: [
        {
          label: 'bio',
          path: ['species'],
          data: { bio: 'Electric mouse' },
        },
      ],
    });

    const finalResult = await mock.client.query(DeferredSpeciesArtifact, {
      onFirstPayload: (first) => {
        seenFirstStates.push(`${String(first.hasNext)}:${String(first.deferred['bio'])}`);
      },
    });

    expect(seenFirstStates).toEqual(['true:pending']);
    expect(finalResult.data?.species.bio).toBe('Electric mouse');
    expect(finalResult.hasNext).toBe(false);
    expect(finalResult.deferred['bio']).toBe('ready');
    mock.dispose();
  });

  it('streams async-generator subscriptions and invokes generator cleanup on unsubscribe', async () => {
    const mock = createMockClient();
    let resolveCleanup!: () => void;
    const cleanedUp = new Promise<void>((resolve) => {
      resolveCleanup = resolve;
    });
    let signalAborted = false;

    mock.respondSubscription(MessageSubArtifact, async function* (_request, signal) {
      try {
        yield {
          data: {
            messageAdded: { __typename: 'Message', id: 'm1', body: 'first' },
          },
        };
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            signalAborted = true;
            resolve();
            return;
          }
          signal.addEventListener(
            'abort',
            () => {
              signalAborted = true;
              resolve();
            },
            { once: true },
          );
        });
      } finally {
        resolveCleanup();
      }
    });

    const bodies: string[] = [];
    let firstReceived!: () => void;
    const sawFirst = new Promise<void>((resolve) => {
      firstReceived = resolve;
    });

    const unsubscribe = mock.client.subscribe(
      MessageSubArtifact,
      {},
      {
        next: () => undefined,
        payload: (result) => {
          if (result.data !== null) {
            bodies.push(result.data.messageAdded.body);
            firstReceived();
          }
        },
      },
    );

    await sawFirst;
    expect(bodies).toEqual(['first']);
    expect(mock.subscriptionRequests).toHaveLength(1);

    unsubscribe();
    await cleanedUp;
    expect(signalAborted).toBe(true);
    mock.dispose();
  });

  it('cancels pending async handlers, incremental patch streams, and throwing parked handlers cleanly on reset', async () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS, unmatched: 'park' });

    let releaseHandler!: (value: { readonly data: ReturnType<typeof infoPayload> }) => void;
    const deferredResponse = new Promise<{ readonly data: ReturnType<typeof infoPayload> }>(
      (resolve) => {
        releaseHandler = resolve;
      },
    );
    mock.respond('Info', () => deferredResponse);

    const inflight = mock.client.query(infoArtifact(), { variables: INFO_VARIABLES });
    await waitUntil(() => mock.inFlight === 1);
    mock.reset({ clearCache: false });
    await expect(inflight).rejects.toBeInstanceOf(NetworkError);
    expect(mock.inFlight).toBe(0);

    releaseHandler({ data: infoPayload({ name: 'StaleAfterReset' }) });
    await Promise.resolve();
    await Promise.resolve();
    expect(mock.client.readQuery(infoArtifact(), INFO_VARIABLES).data).toBeNull();

    let releasePatch!: () => void;
    const waitPatch = new Promise<void>((resolve) => {
      releasePatch = resolve;
    });
    mock.respond(DeferredSpeciesArtifact, {
      data: { species: { __typename: 'Species', id: 25, name: 'Pikachu' } },
      incremental: (async function* () {
        await waitPatch;
        yield {
          label: 'bio',
          path: ['species'],
          data: { bio: 'StalePatchAfterReset' },
          hasNext: false,
        };
      })(),
    });
    let sawFirst!: () => void;
    const firstPayloadReady = new Promise<void>((resolve) => {
      sawFirst = resolve;
    });
    const deferredQuery = mock.client.query(DeferredSpeciesArtifact, {
      onFirstPayload: () => sawFirst(),
    });
    await firstPayloadReady;
    mock.reset();
    await deferredQuery.catch(() => undefined);
    expect(mock.client.readQuery(DeferredSpeciesArtifact, {}).data).toBeNull();
    releasePatch();
    await Promise.resolve();
    expect(mock.client.readQuery(DeferredSpeciesArtifact, {}).data).toBeNull();

    const parked = mock.client.query(infoArtifact(), { variables: INFO_VARIABLES });
    await waitUntil(() => mock.inFlight === 1);
    expect(mock.inFlight).toBe(1);
    expect(() =>
      mock.respond('Info', () => {
        throw new Error('sync-handler-boom');
      }),
    ).not.toThrow();
    await expect(parked).rejects.toBeInstanceOf(NetworkError);
    expect(mock.inFlight).toBe(0);
    mock.dispose();
  });
});

describe('mockFragment', () => {
  it('seeds normalized cache records, returns a branded $key, and makes 0 network requests', () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const key = mockFragment(mock, SpriteInfoArtifact, {
      id: 25,
      name: 'Pikachu',
      sprites: { front: 'front.png', back: 'back.png' },
    });

    expect(hasFragment(key, 'SpriteInfo')).toBe(true);
    const read = mock.client.readFragment(SpriteInfoArtifact, key);
    expect(read.partial).toBe(false);
    expect(read.data).toEqual({
      id: 25,
      name: 'Pikachu',
      sprites: { front: 'front.png', back: 'back.png' },
    });
    expect(mock.requests).toHaveLength(0);
    mock.dispose();
  });

  it('throws with exact dotted paths on missing scalar, nested, and list-item fields', () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });

    expect(() =>
      mockFragment(mock, SpriteInfoArtifact, {
        id: 25,
        sprites: { front: 'front.png', back: 'back.png' },
      }),
    ).toThrow(/mockFragment\(SpriteInfo\).*\bname\b/u);

    expect(() =>
      mockFragment(mock, SpriteInfoArtifact, {
        id: 25,
        name: 'Pikachu',
        sprites: { front: 'front.png' },
      }),
    ).toThrow(/sprites\.back/u);

    const ListFrag: Artifact<'fragment'> = {
      name: 'MoveList',
      kind: 'fragment',
      hash: 'move-list-hash',
      raw: 'fragment MoveList on Species { id moves { name power } }',
      rootType: 'Species',
      selection: {
        fields: {
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          moves: {
            type: 'Move',
            modifiers: '[Move!]!',
            keyRaw: 'moves',
            visible: true,
            selection: {
              fields: {
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                power: { type: 'Int', modifiers: 'Int!', keyRaw: 'power', visible: true },
              },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    expect(() =>
      mockFragment(mock, ListFrag, {
        id: 1,
        moves: [{ name: 'Tackle', power: 40 }, { name: 'Vine Whip' }],
      }),
    ).toThrow(/moves\.1\.power/u);
    mock.dispose();
  });

  it('validates aliases, transitive spreads, and fragment @arguments', () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const ChildBadge: Artifact<
      'fragment',
      { readonly label: string },
      { readonly locale?: string },
      { readonly ' $fragments': { readonly ChildBadge: FragmentRef } }
    > = {
      name: 'ChildBadge',
      kind: 'fragment',
      hash: 'child-badge-hash',
      raw: 'fragment ChildBadge on Species { label: title(locale: $locale) }',
      rootType: 'Species',
      input: {
        fields: { locale: 'String' },
        types: {},
        runtimeScalars: {},
        defaults: { locale: 'en' },
      },
      selection: {
        fields: {
          label: {
            type: 'String',
            modifiers: 'String!',
            keyRaw: 'title(locale: $locale)',
            visible: true,
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const ParentCard: Artifact<
      'fragment',
      {
        readonly displayName: string;
        readonly ' $fragments': { readonly ChildBadge: FragmentRef };
      },
      never,
      { readonly ' $fragments': { readonly ParentCard: FragmentRef } }
    > = {
      name: 'ParentCard',
      kind: 'fragment',
      hash: 'parent-card-hash',
      raw: 'fragment ParentCard on Species { id displayName: name ...ChildBadge }',
      rootType: 'Species',
      selection: {
        fields: {
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
          displayName: {
            type: 'String',
            modifiers: 'String!',
            keyRaw: 'name',
            visible: true,
          },
        },
        fragments: {
          ChildBadge: {
            arguments: { locale: { kind: 'StringValue', value: 'fr' } },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    expect(() =>
      mockFragment(
        mock,
        ParentCard,
        { id: 7, displayName: 'Carapuce' },
        { fragments: [ChildBadge] },
      ),
    ).toThrow(/\blabel\b/u);

    expect(() =>
      mockFragment(mock, ParentCard, { id: 7, label: 'Eau' }, { fragments: [ChildBadge] }),
    ).toThrow(/\bdisplayName\b/u);

    const parentKey = mockFragment(
      mock,
      ParentCard,
      { id: 7, displayName: 'Carapuce', label: 'Eau' },
      { fragments: [ChildBadge] },
    );

    const parentRead = mock.client.readFragment(ParentCard, parentKey);
    expect(parentRead.data?.displayName).toBe('Carapuce');
    const childRead = mock.client.readFragment(ChildBadge, parentRead.data);
    expect(childRead.data?.label).toBe('Eau');
    mock.dispose();
  });

  it('validates and normalizes root and nested union/interface selections', () => {
    const mock = createMockClient({ keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const SearchCard: Artifact<
      'fragment',
      | { readonly __typename: 'Species'; readonly id: number; readonly name: string }
      | { readonly __typename: 'Move'; readonly name: string; readonly power: number },
      never,
      { readonly ' $fragments': { readonly SearchCard: FragmentRef } }
    > = {
      name: 'SearchCard',
      kind: 'fragment',
      hash: 'search-card-hash',
      raw: 'fragment SearchCard on SearchResult { __typename ... on Species { id name } ... on Move { name power } }',
      rootType: 'SearchResult',
      selection: {
        fields: {
          __typename: {
            type: 'String',
            modifiers: 'String!',
            keyRaw: '__typename',
            visible: true,
          },
        },
        abstractFields: {
          Species: {
            fields: {
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
          Move: {
            fields: {
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              power: { type: 'Int', modifiers: 'Int!', keyRaw: 'power', visible: true },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    expect(() => mockFragment(mock, SearchCard, { name: 'Thunderbolt', power: 90 })).toThrow(
      /__typename/u,
    );
    expect(() =>
      mockFragment(mock, SearchCard, { __typename: 'Move', name: 'Thunderbolt' }),
    ).toThrow(/\bpower\b/u);

    const moveKey = mockFragment(mock, SearchCard, {
      __typename: 'Move',
      name: 'Thunderbolt',
      power: 90,
    });
    const read = mock.client.readFragment(SearchCard, moveKey);
    expect(read.data).toEqual({
      __typename: 'Move',
      name: 'Thunderbolt',
      power: 90,
    });

    const NestedUnion: Artifact<'fragment'> = {
      name: 'FeaturedSlot',
      kind: 'fragment',
      hash: 'featured-slot-hash',
      raw: 'fragment FeaturedSlot on Species { id featured { __typename ... on Move { name power } } }',
      rootType: 'Species',
      selection: {
        fields: {
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          featured: {
            type: 'SearchResult',
            modifiers: 'SearchResult',
            keyRaw: 'featured',
            visible: true,
            abstractFields: {
              Move: {
                fields: {
                  __typename: {
                    type: 'String',
                    modifiers: 'String!',
                    keyRaw: '__typename',
                    visible: true,
                  },
                  name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                  power: { type: 'Int', modifiers: 'Int!', keyRaw: 'power', visible: true },
                },
              },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    expect(() =>
      mockFragment(mock, NestedUnion, {
        id: 25,
        featured: { name: 'Volt Tackle', power: 120 },
      }),
    ).toThrow(/featured\.__typename/u);
    expect(() =>
      mockFragment(mock, NestedUnion, {
        id: 25,
        featured: { __typename: 'Move', name: 'Volt Tackle' },
      }),
    ).toThrow(/featured\.power/u);
    mock.dispose();
  });

  it('handles composite keys and unkeyed/embedded types cleanly', () => {
    const mock = createMockClient({
      keys: {
        Repo: ['owner', 'name'],
        Address: [],
      },
    });

    const RepoCard: Artifact<
      'fragment',
      { readonly owner: string; readonly name: string; readonly stars: number },
      never,
      { readonly ' $fragments': { readonly RepoCard: FragmentRef } }
    > = {
      name: 'RepoCard',
      kind: 'fragment',
      hash: 'repo-card-hash',
      raw: 'fragment RepoCard on Repo { owner name stars }',
      rootType: 'Repo',
      selection: {
        fields: {
          owner: { type: 'String', modifiers: 'String!', keyRaw: 'owner', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          stars: { type: 'Int', modifiers: 'Int!', keyRaw: 'stars', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const repoKey = mockFragment(mock, RepoCard, {
      owner: 'flamme',
      name: 'core',
      stars: 500,
    });
    expect(repoKey[' $fragments'].RepoCard.parent).toBe('Repo:flamme__core');
    expect(mock.client.readFragment(RepoCard, repoKey).data).toEqual({
      owner: 'flamme',
      name: 'core',
      stars: 500,
    });

    const RepoStarsOnly: Artifact<'fragment'> = {
      name: 'RepoStarsOnly',
      kind: 'fragment',
      hash: 'repo-stars-only-hash',
      raw: 'fragment RepoStarsOnly on Repo { stars }',
      rootType: 'Repo',
      selection: {
        fields: {
          stars: { type: 'Int', modifiers: 'Int!', keyRaw: 'stars', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    expect(() => mockFragment(mock, RepoStarsOnly, { stars: 10 })).toThrow(MissingRecordError);
    const keyedRepoStars = mockFragment(
      mock,
      RepoStarsOnly,
      { stars: 10 },
      { key: ['flamme', 'runtime'] },
    );
    expect(mock.client.readFragment(RepoStarsOnly, keyedRepoStars).data).toEqual({ stars: 10 });

    const AddressCard: Artifact<
      'fragment',
      { readonly street: string; readonly city: string },
      never,
      { readonly ' $fragments': { readonly AddressCard: FragmentRef } }
    > = {
      name: 'AddressCard',
      kind: 'fragment',
      hash: 'address-card-hash',
      raw: 'fragment AddressCard on Address { street city }',
      rootType: 'Address',
      selection: {
        fields: {
          street: { type: 'String', modifiers: 'String!', keyRaw: 'street', visible: true },
          city: { type: 'String', modifiers: 'String!', keyRaw: 'city', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const addressKey = mockFragment(mock, AddressCard, {
      street: '10 Flame Ave',
      city: 'Pallet',
    });
    expect(mock.client.readFragment(AddressCard, addressKey).data).toEqual({
      street: '10 Flame Ave',
      city: 'Pallet',
    });
    mock.dispose();
  });
});
