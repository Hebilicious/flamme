/**
 * A user client plugin composes with the defaults (`apps/docs/content/plugins.md`).
 *
 * `ClientConfig.plugins` is the whole user-side surface: the client slots the list between the
 * artifact kind's plugin and `throwOnError`, so a user plugin sees the request the defaults built
 * and the result they wrote. `@flamme-graphql/vue`'s `createFlamme({ plugins })` and `@flamme-graphql/effect`'s
 * `flammeLayer({ plugins })` both forward this field unchanged; the runtime has no Vue dependency
 * (§2.2 rule 3), so this is where the composition itself is pinned.
 */
import { describe, expect, it } from 'vitest';

import {
  attachObserverPlugin,
  createClient,
  pluginsFor,
  type Artifact,
  type ClientPlugin,
} from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  toggleFavoriteArtifact,
  type InfoData,
} from './fixture.js';

describe('a user client plugin composes with the defaults', () => {
  it('is placed between the kind plugin and throwOnError, for every artifact kind', () => {
    const user: ClientPlugin = { name: 'userPlugin' };
    const client = createClient({
      fetch: () => Promise.resolve({ data: null }),
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      plugins: [user],
    });
    expect(pluginsFor(client, 'query').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'queryPlugin',
      'userPlugin',
      'throwOnError',
    ]);
    expect(pluginsFor(client, 'fragment').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'fragmentPlugin',
      'userPlugin',
      'throwOnError',
    ]);
    expect(pluginsFor(client, 'mutation').map((plugin) => plugin.name)).toEqual([
      'cachePlugin',
      'fetchPlugin',
      'mutationPlugin',
      'userPlugin',
      'throwOnError',
    ]);
  });

  it('runs its stages around the defaults and reads the result the defaults committed', async () => {
    const stages: string[] = [];
    const sawData: boolean[] = [];
    const user: ClientPlugin = {
      name: 'userPlugin',
      start: (context) => {
        if (!context.setup) {
          stages.push('start');
        }
      },
      beforeNetwork: (context) => {
        if (!context.setup) {
          stages.push('beforeNetwork');
        }
      },
      network: (context) => {
        if (!context.setup) {
          stages.push('network');
        }
      },
      afterNetwork: (context) => {
        if (!context.setup) {
          stages.push('afterNetwork');
        }
      },
      end: (context) => {
        if (!context.setup) {
          sawData.push(context.result.data !== null && context.result.data !== undefined);
          stages.push('end');
        }
      },
    };
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      plugins: [user],
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});

    const sent = store.send({ variables: INFO_VARIABLES });
    await flush();
    expect(mock.requests).toHaveLength(1);

    mock.respond('Info', { data: infoPayload() });
    await sent;

    expect(stages).toEqual(['start', 'beforeNetwork', 'network', 'afterNetwork', 'end']);
    expect(sawData).toEqual([true]);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
  });

  it('may be a single end hook, the shape a persistence plugin uses', async () => {
    const ended: number[] = [];
    const mock = createMockTransport();
    const client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      plugins: [
        {
          name: 'persist',
          end: (context) => {
            ended.push(context.requestId);
          },
        },
      ],
    });
    const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});
    const sent = store.send({ variables: INFO_VARIABLES });
    await flush();
    mock.respond('Info', { data: infoPayload() });
    await sent;

    expect(ended).toContain(1);
    expect(store.state.fetching).toBe(false);
  });

  it('dispatches attached observer plugins for queries, cache hits, mutations, and subscriptions', async () => {
    const events: string[] = [];
    const client = createClient({
      fetch: async (request) => {
        if (request.operationName === 'ToggleFavorite') {
          return {
            data: {
              toggleFavorite: {
                __typename: 'ToggleFavoritePayload',
                species: { __typename: 'Species', id: 1 },
              },
            },
          };
        }
        return { data: infoPayload() };
      },
      subscribe: (_request, handlers) => {
        handlers.next({ data: { ping: 'ok' } });
        handlers.complete();
        return () => undefined;
      },
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });
    const pingSubscription: Artifact<'subscription', { readonly ping: string }> = {
      name: 'PingSub',
      kind: 'subscription',
      hash: 'ping-sub-hash',
      raw: 'subscription PingSub { ping }',
      rootType: 'Subscription',
      selection: {
        fields: {
          ping: { type: 'String', modifiers: 'String!', keyRaw: 'ping' },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    const detach = attachObserverPlugin(client, {
      name: 'observerPlugin',
      start: (context) => {
        events.push(`${context.artifact.kind}:${context.artifact.name}`);
      },
    });

    await client.query(infoArtifact(), { variables: INFO_VARIABLES });
    await client.query(infoArtifact(), { variables: INFO_VARIABLES });
    await client.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await new Promise<void>((resolve) => {
      client.subscribe(pingSubscription, {}, { next: () => undefined, close: resolve });
    });

    expect(events).toEqual([
      'query:Info',
      'query:Info',
      'mutation:ToggleFavorite',
      'subscription:PingSub',
    ]);

    detach();
    await client.query(infoArtifact(), { variables: INFO_VARIABLES });
    expect(events).toHaveLength(4);
    client.dispose();
  });
});
