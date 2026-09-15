/**
 * A user client plugin composes with the defaults (`apps/docs/content/plugins.md`).
 *
 * `ClientConfig.plugins` is the whole user-side surface: the client slots the list between the
 * artifact kind's plugin and `throwOnError`, so a user plugin sees the request the defaults built
 * and the result they wrote. `@flamme/vue`'s `createFlamme({ plugins })` and `@flamme/effect`'s
 * `flammeLayer({ plugins })` both forward this field unchanged; the runtime has no Vue dependency
 * (§2.2 rule 3), so this is where the composition itself is pinned.
 */
import { describe, expect, it } from 'vitest';

import { createClient, pluginsFor, type ClientPlugin } from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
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
    // A store installs its cache subscription with a `setup: true` request, which skips the
    // forward pass; the fetch the test sends is the request that runs every stage.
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

    // the forward pass in list order, then `afterNetwork` on the way back, then `end`
    expect(stages).toEqual(['start', 'beforeNetwork', 'network', 'afterNetwork', 'end']);
    // `end` runs after the kind plugin's `end`, so the write the defaults performed is visible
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
});
