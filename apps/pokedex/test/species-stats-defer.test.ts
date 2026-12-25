/**
 * End-to-end proof for `/stats/[[id]]` (`@defer(label: "biometrics")`) over a real HTTP socket
 * through `createTransport` and the fixture's `multipart/mixed; deferSpec=20220824` handler.
 *
 * The transport wrapper parks the real multipart `patches` stream behind a manual gate so the test
 * observes the initial payload and the deferred patch deterministically with zero timing window.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type {
  IncrementalPatch,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

import { createGraphqlHandler } from '../server/handler.js';
import { createTransport } from '../src/client.js';
import { mountApp, waitFor } from './helpers/app.js';

interface RecordedRequest {
  readonly id: unknown;
  readonly query: string;
  readonly incremental: boolean;
}

let server: Server;
let endpoint: string;

beforeAll(async () => {
  const handler = createGraphqlHandler({ deferDelayMs: 0 });
  server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the fixture server did not report a port');
  }
  endpoint = `http://127.0.0.1:${address.port}/graphql`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

/**
 * Wraps the app's real HTTP transport, recording every request and holding each multipart `patches`
 * stream until `release()` is called so the initial payload and deferred patch are observed in turn.
 */
function gatedIncrementalTransport(): {
  readonly transport: TransportFn;
  readonly calls: RecordedRequest[];
  release(): void;
} {
  const inner = createTransport(endpoint);
  const calls: RecordedRequest[] = [];
  let open: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  const transport: TransportFn = async (
    request: TransportRequest,
    signal,
  ): Promise<TransportResponse> => {
    const incremental = (request.artifact.deferred?.length ?? 0) > 0;
    calls.push({
      id: request.variables['id'],
      query: request.query,
      incremental,
    });
    const response = await inner(request, signal);
    const patches = response.patches;
    if (patches === undefined) {
      return response;
    }
    const gatedPatches: AsyncIterable<IncrementalPatch> = {
      async *[Symbol.asyncIterator]() {
        await gate;
        for await (const patch of patches) {
          yield patch;
        }
      },
    };
    return { ...response, patches: gatedPatches };
  };

  return {
    transport,
    calls,
    release: () => {
      open?.();
    },
  };
}

describe('the /stats/[[id]] @defer screen over HTTP', () => {
  it('paints the initial species payload immediately, then fills biometrics when the deferred patch arrives', async () => {
    const fixture = gatedIncrementalTransport();
    const app = await mountApp({ transport: fixture.transport, path: '/stats/1' });

    await waitFor(
      () => app.wrapper.find('[data-testid="stats-species-name"]').text() === 'Bulbasaur',
      app.client,
      'the initial species nameplate',
      8000,
    );

    const statsRequests = fixture.calls.filter((call) => call.id === 1 && call.incremental);
    expect(statsRequests).toHaveLength(1);
    expect(statsRequests[0]?.query).toContain('@defer');
    expect(statsRequests[0]?.query).toContain('biometrics');

    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('1');
    expect(app.wrapper.find('#stats-sprite img').exists()).toBe(true);
    expect(
      app.wrapper.findAll('[data-testid="species-types"] li').map((chip) => chip.text()),
    ).toEqual(['Grass', 'Poison']);
    expect(app.wrapper.find('[data-testid="biometrics-pending"]').exists()).toBe(true);
    expect(app.wrapper.find('[data-testid="biometrics-ready"]').exists()).toBe(false);

    fixture.release();

    await waitFor(
      () => app.wrapper.find('[data-testid="biometrics-ready"]').exists(),
      app.client,
      'the deferred biometrics patch',
      8000,
    );

    expect(app.wrapper.find('[data-testid="biometrics-pending"]').exists()).toBe(false);
    expect(app.wrapper.find('[data-testid="species-height"]').text()).toBe('0.7 m');
    expect(app.wrapper.find('[data-testid="species-weight"]').text()).toBe('6.9 kg');
    expect(app.wrapper.find('[data-testid="stat-hp"]').text()).toBe('45');
    expect(app.wrapper.find('[data-testid="stat-attack"]').text()).toBe('49');
    expect(app.wrapper.find('[data-testid="stat-defense"]').text()).toBe('49');
    expect(app.wrapper.find('[data-testid="stat-special-attack"]').text()).toBe('65');
    expect(app.wrapper.find('[data-testid="stat-special-defense"]').text()).toBe('65');
    expect(app.wrapper.find('[data-testid="stat-speed"]').text()).toBe('45');
    expect(fixture.calls.filter((call) => call.id === 1 && call.incremental)).toHaveLength(1);

    app.dispose();
  });

  it('is reachable from global search and preserves the generation query on return', async () => {
    const app = await mountApp({ transport: createTransport(endpoint), path: '/1?gen=1' });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    await waitFor(() => app.wrapper.find('[data-testid="omni-search"]').exists(), app.client);
    const search = app.wrapper.find('[data-testid="omni-search"]');
    await search.setValue('Stats');
    await search.trigger('keydown', { key: 'Enter' });

    await waitFor(
      () => app.wrapper.find('[data-testid="biometrics-ready"]').exists(),
      app.client,
      'the biometrics screen after opening Stats from search',
      8000,
    );
    expect(app.router.currentRoute.value.fullPath).toBe('/stats/1?gen=1');
    expect(app.wrapper.find('[data-testid="species-height"]').text()).toBe('0.7 m');
    expect(app.wrapper.find('[data-testid="back-to-species"]').attributes('href')).toBe('/1?gen=1');

    await app.wrapper.find('[data-testid="back-to-species"]').trigger('click');

    await waitFor(
      () => app.wrapper.find('.learnset .results [role="status"]').text() === '23 moves',
      app.client,
      'returning to Gen 1 learnset on species screen',
      8000,
    );
    expect(app.router.currentRoute.value.fullPath).toBe('/1?gen=1');
    app.dispose();
  });
});
