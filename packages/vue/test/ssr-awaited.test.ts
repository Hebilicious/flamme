/**
 * An awaited `useQuery` for SSR (§8.3, §8.11).
 *
 * A page document with no route loader starts its request at `setup` and the server render finishes
 * before it resolves, so the HTML carries the fallback and the client fetches again. `useAwaitedQuery`
 * is the awaited path: on the server it waits for the request before `setup` returns, and the client
 * hydrates from the payload. The test drives a real `renderToString` and a counting transport, so
 * "zero requests on the client" is measured rather than assumed.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { createSSRApp, toRaw } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it } from 'vitest';

import { createClient, type TransportRequest } from '@flamme/runtime';

import { createFlamme } from '../src/index.js';
import AwaitedRoot from './fixtures/AwaitedRoot.vue';
import { AWAITED_KEYS, awaitedArtifact, awaitedPayload } from './fixtures/awaited-query.js';

interface CountingClient {
  readonly client: ReturnType<typeof createClient>;
  readonly requests: TransportRequest[];
}

/** A real client whose transport counts every request and answers with the fixture payload. */
function countingClient(): CountingClient {
  const requests: TransportRequest[] = [];
  const client = createClient({
    keys: AWAITED_KEYS,
    fetch: (request) => {
      requests.push(request);
      return Promise.resolve({ data: awaitedPayload() });
    },
  });
  return { client, requests };
}

describe('an awaited useQuery for SSR', () => {
  it('renders the data on the server, then hydrates with no second request', async () => {
    // ---- the server: the component awaits its own query, no loader seeded the cache
    const server = countingClient();
    const flamme = createFlamme({ client: server.client });
    const app = createSSRApp(AwaitedRoot, { id: 1 });
    app.use(flamme.plugin);

    const html = await renderToString(app);
    const payload = toRaw(flamme.client).serialize();
    flamme.dispose();

    // the server rendered the loaded value, not the fallback
    expect(html).toContain('data-testid="awaited-name">Bulbasaur<');
    expect(html).not.toContain('data-testid="awaited-name">-<');
    expect(server.requests).toHaveLength(1);

    // ---- the client: the payload is the only source of data
    const browser = countingClient();
    browser.client.hydrate(payload);
    const hydrated = createFlamme({ client: browser.client });
    const wrapper = mount(AwaitedRoot, {
      props: { id: 1 },
      global: { plugins: [hydrated.plugin] },
    });
    await flushPromises();
    await flushPromises();

    expect(browser.requests).toEqual([]);
    // Vue's SSR adds fragment markers; the markup they wrap is identical
    expect(wrapper.html()).toBe(html.replace(/<!--[\s\S]*?-->/g, ''));
    wrapper.unmount();
  });

  it('starts no request when the cache already answers the read', async () => {
    const browser = countingClient();
    browser.client.cache.write({
      selection: awaitedArtifact().selection,
      data: awaitedPayload('Charmander'),
      parent: '_ROOT_',
      variables: { id: 1 },
    });
    const flamme = createFlamme({ client: browser.client });
    const wrapper = mount(AwaitedRoot, {
      props: { id: 1 },
      global: { plugins: [flamme.plugin] },
    });
    await flushPromises();
    await flushPromises();

    expect(wrapper.text()).toContain('Charmander');
    expect(browser.requests).toEqual([]);
    wrapper.unmount();
  });
});
