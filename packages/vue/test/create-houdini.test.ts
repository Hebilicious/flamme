/**
 * Behaviour 1 (plugin/entry point) — the §8.1 canonical construction.
 *
 * `createHoudini({ fetch, keys, defaultKeys, hydrate })` is the shape `spec/spec.md` §8.1 and
 * `research/slice4-report.md` §8.1 present, and the shape an app entry point uses. It used to throw
 * because the Vue layer refused to build a client itself: the error claimed
 * `@houdini-vue/runtime` "does not export createClient as a value" although `index.ts` exports it
 * (`research/review-slice34-adversarial.md` B3). These tests pin the real entry point and the
 * overrides it must keep supporting.
 */
import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import { createClient, type TransportRequest } from '@houdini-vue/runtime';

import { HoudiniVue, createHoudini, useQuery } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import { infoArtifact, infoPayload } from '../../runtime/test/client/fixture.js';

const settle = async (): Promise<void> => {
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await nextTick();
    }),
  );
};

describe('createHoudini entry point', () => {
  it('builds a working client from { fetch } alone (§8.1)', () => {
    const app = createHoudini({ fetch: () => Promise.resolve({ data: {} }) });
    expect(typeof app.client.readQuery).toBe('function');
    expect(typeof app.client.serialize).toBe('function');
    expect(typeof app.client.dispose).toBe('function');
    app.dispose();
  });

  it('forwards keys, defaultKeys and hydrate to the client it builds', async () => {
    const client = createClient({
      fetch: () => Promise.resolve({ data: infoPayload() }),
      keys: { Species: ['id'], Move: ['name'] },
      defaultKeys: ['id'],
    });
    await client.query(infoArtifact(), { variables: { id: 1 } });
    const snapshot = client.serialize();
    client.dispose();

    const requests: TransportRequest[] = [];
    const app = createHoudini({
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({ data: infoPayload() });
      },
      keys: { Species: ['id'], Move: ['name'] },
      defaultKeys: ['id'],
      hydrate: snapshot,
    });

    // hydration is synchronous and before mount: a read answers from the hydrated payload
    expect(app.client.readQuery(infoArtifact(), { id: 1 }).data).not.toBeNull();
    expect(Object.hasOwn(app.client.cache.config.keys ?? {}, 'Species')).toBe(true);

    const artifact = infoArtifact();
    const App = defineComponent({
      setup() {
        useQuery(artifact, { id: 1 });
        return () => h('div');
      },
    });
    const mountApp = createApp(App);
    mountApp.use(app.plugin);
    mountApp.mount(document.createElement('div'));
    await settle();
    expect(app.client.serialize().records['Species:1']).toBeDefined();
    mountApp.unmount();
  });

  it('keeps { client } and { createClient } as overrides', () => {
    const existing = createClient({ fetch: () => Promise.resolve({ data: {} }) });
    const withClient = createHoudini({ client: existing });
    expect(withClient.client).toBe(existing);
    withClient.dispose();

    const factory = vi.fn<(config: Parameters<typeof createClient>[0]) => ReturnType<typeof createClient>>(
      createClient,
    );
    const withFactory = createHoudini({ createClient: factory, fetch: () => Promise.resolve({ data: {} }) });
    expect(factory).toHaveBeenCalledOnce();
    expect(typeof withFactory.client.readQuery).toBe('function');
    withFactory.dispose();
  });

  it('warns when one client is installed into a second app on the server (§8.11, M15)', () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // a server render has no `window`; the diagnostic is inert in the browser on purpose
    vi.stubGlobal('window', undefined);
    try {
      const client = createClient({ fetch: () => Promise.resolve({ data: {} }) });
      const first = createApp(defineComponent({ setup: () => () => h('div') }));
      const second = createApp(defineComponent({ setup: () => () => h('div') }));
      first.use(HoudiniVue, { client });
      expect(warn).not.toHaveBeenCalled();
      second.use(HoudiniVue, { client });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(/HV4008/);
      first.unmount();
      second.unmount();
      client.dispose();
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  });

  it('name the real problem when no transport and no factory were given', () => {
    expect(() => createHoudini({})).toThrowError(
      'createHoudini() needs { fetch } (or { client } / { createClient }) to build a client',
    );
  });
});
