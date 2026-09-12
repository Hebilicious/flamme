/**
 * Behaviour 9: the SSR contract (§8.11, D6).
 *
 * A pre-seeded cache renders on the server through the same composable code path the client uses, the
 * payload is plain JSON-safe data (`toRaw` applied), and hydrating a fresh client before mount means
 * the first client render issues no request and produces the same HTML.
 */
import { mount } from '@vue/test-utils';
import { createSSRApp, isReactive, reactive, toRaw } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it } from 'vitest';

import type { SerializedCache } from '@houdini-vue/runtime';

import { createHoudini } from '../src/index.js';
import { Info, registerFragments, speciesPayload } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import SsrTree from './fixtures/SsrTree.vue';

/** A client whose cache already holds `species(id: 1)`, as a route loader would leave it. */
function seededClient(): FakeClient {
  const client = new FakeClient();
  registerFragments(client.cache);
  client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
  return client;
}

/** Renders the tree on the server and returns the HTML plus the payload the entry point would emit. */
async function renderOnServer(): Promise<{ html: string; payload: SerializedCache; client: FakeClient }> {
  const client = seededClient();
  const houdini = createHoudini({ client: asClient(client) });
  const app = createSSRApp(SsrTree, { id: 1 });
  app.use(houdini.plugin);

  const html = await renderToString(app);
  const payload = toRaw(houdini.client).serialize();
  houdini.dispose();
  return { html, payload, client };
}

describe('SSR', () => {
  it('renders from the seeded cache and produces the same HTML as the client render', async () => {
    const { html, payload } = await renderOnServer();

    expect(html).toContain('Bulbasaur');
    expect(html).toContain('/bulbasaur.png');

    // the client: a fresh client hydrated with the payload, mounted before any component renders
    const fresh = new FakeClient();
    registerFragments(fresh.cache);
    fresh.hydrate(payload);
    const houdini = createHoudini({ client: asClient(fresh) });
    const wrapper = mount(SsrTree, { props: { id: 1 }, global: { plugins: [houdini.plugin] } });

    // Vue's SSR adds fragment markers around a child component's roots; the markup they wrap is
    // identical, so the comparison drops comments only.
    expect(wrapper.html()).toBe(html.replace(/<!--[\s\S]*?-->/g, ''));
    wrapper.unmount();
  });

  it('serializes plain JSON-safe data with `toRaw` applied', async () => {
    const { payload, client } = await renderOnServer();

    // the cache is never reactive, so `toRaw` is a guard rather than a fix-up (§8.11)
    expect(isReactive(client.cache)).toBe(false);
    const raw = toRaw(client);
    expect(isReactive(raw)).toBe(false);
    expect(reactive(asClient(client))).toBe(asClient(client));

    const roundTripped: unknown = JSON.parse(JSON.stringify(payload));
    expect(roundTripped).toEqual(payload);
    expect(collectUnsafe(payload)).toEqual([]);
    expect(payload).toHaveProperty('v', 1);
    expect(payload).toHaveProperty(['records', 'Species:1']);
  });

  it('issues no request when a fresh client hydrates before mount', async () => {
    const { payload } = await renderOnServer();

    const fresh = new FakeClient();
    registerFragments(fresh.cache);
    fresh.hydrate(payload);
    const houdini = createHoudini({ client: asClient(fresh) });
    const wrapper = mount(SsrTree, { props: { id: 1 }, global: { plugins: [houdini.plugin] } });

    expect(fresh.sentRequests).toHaveLength(0);
    expect(wrapper.get('[data-testid="ssr-name"]').text()).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="front"]').text()).toBe('/bulbasaur.png');
    expect(wrapper.vm.species?.name).toBe('Bulbasaur');
    wrapper.unmount();
  });
});

/** Every path whose value JSON cannot carry: functions, symbols and `undefined`. */
function collectUnsafe(value: unknown, path = ''): string[] {
  if (typeof value === 'function' || typeof value === 'symbol' || value === undefined) {
    return [path === '' ? '<root>' : path];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => collectUnsafe(entry, `${path}[${String(index)}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, entry]) => collectUnsafe(entry, `${path}.${key}`));
  }
  return [];
}
