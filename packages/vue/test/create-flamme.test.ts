/**
 * Behaviour 1 (plugin/entry point) — the §8.1 canonical construction.
 *
 * `createFlamme({ fetch, keys, defaultKeys, hydrate })` is the shape `spec/spec.md` §8.1 and
 * `research/slice4-report.md` §8.1 present, and the shape an app entry point uses. It used to throw
 * because the Vue layer refused to build a client itself: the error claimed
 * `@flamme-graphql/runtime` "does not export createClient as a value" although `index.ts` exports it
 * (`research/review-slice34-adversarial.md` B3). These tests pin the real entry point and the
 * overrides it must keep supporting.
 */
import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import { createClient, type TransportRequest } from '@flamme-graphql/runtime';

import { FlammePlugin, createFlamme, useQuery } from '../src/index.js';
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

describe('createFlamme entry point', () => {
  it('builds a working client from { fetch } alone (§8.1)', () => {
    const app = createFlamme({ fetch: () => Promise.resolve({ data: {} }) });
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
    const app = createFlamme({
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({ data: infoPayload() });
      },
      keys: { Species: ['id'], Move: ['name'] },
      defaultKeys: ['id'],
      hydrate: snapshot,
    });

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

  it('reloads a mounted useQuery for the next user after clearData()', async () => {
    let calls = 0;
    const app = createFlamme({
      fetch: () => {
        calls += 1;
        return Promise.resolve({ data: infoPayload({ name: `user-${calls}` }) });
      },
      keys: { Species: ['id'], Move: ['name'] },
      defaultKeys: ['id'],
    });
    const artifact = infoArtifact();
    const seen: { name: unknown }[] = [];
    const App = defineComponent({
      setup() {
        const query = useQuery(artifact, { id: 1 });
        return () => {
          const name = query.data.value?.species?.name;
          seen.push({ name });
          return h('div', String(name));
        };
      },
    });
    const host = document.createElement('div');
    const mounted = createApp(App);
    mounted.use(app.plugin);
    mounted.mount(host);
    await settle();
    expect(host.textContent).toBe('user-1');

    app.client.cache.clearData();
    await settle();

    expect(calls).toBe(2);
    expect(host.textContent).toBe('user-2');
    mounted.unmount();
    app.dispose();
  });

  it('keeps { client } and { createClient } as overrides', () => {
    const existing = createClient({ fetch: () => Promise.resolve({ data: {} }) });
    const withClient = createFlamme({ client: existing });
    expect(withClient.client).toBe(existing);
    withClient.dispose();

    const factory =
      vi.fn<(config: Parameters<typeof createClient>[0]) => ReturnType<typeof createClient>>(
        createClient,
      );
    const withFactory = createFlamme({
      createClient: factory,
      fetch: () => Promise.resolve({ data: {} }),
    });
    expect(factory).toHaveBeenCalledOnce();
    expect(typeof withFactory.client.readQuery).toBe('function');
    withFactory.dispose();
  });

  it('warns when one client is installed into a second app on the server (§8.11, M15)', () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('window', undefined);
    try {
      const client = createClient({ fetch: () => Promise.resolve({ data: {} }) });
      const first = createApp(defineComponent({ setup: () => () => h('div') }));
      const second = createApp(defineComponent({ setup: () => () => h('div') }));
      first.use(FlammePlugin, { client });
      expect(warn).not.toHaveBeenCalled();
      second.use(FlammePlugin, { client });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(/FLM4008/);
      first.unmount();
      second.unmount();
      client.dispose();
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  });

  it('forwards persistedQueries directly without a createClient wrapper', async () => {
    const requests: TransportRequest[] = [];
    const app = createFlamme({
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({ data: infoPayload() });
      },
      persistedQueries: true,
    });

    expect(app.client.config.persistedQueries).toEqual({
      mode: 'apq',
      retryOnNotFound: true,
    });
    await app.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.persistedQuery).toEqual({
      mode: 'apq',
      hash: infoArtifact().hash,
      sendDocument: false,
      retryOnNotFound: true,
    });
    app.dispose();

    const strict = createFlamme({
      fetch: () => Promise.resolve({ data: {} }),
      persistedQueries: { retryOnNotFound: false },
    });
    expect(strict.client.config.persistedQueries).toEqual({
      mode: 'apq',
      retryOnNotFound: false,
    });
    strict.dispose();

    const multi = createFlamme({
      persistedQueries: true,
      clients: {
        catalog: { fetch: () => Promise.resolve({ data: {} }) },
        admin: {
          fetch: () => Promise.resolve({ data: {} }),
          persistedQueries: { retryOnNotFound: false },
        },
      },
    });
    expect(multi.clients['catalog']?.config.persistedQueries).toEqual({
      mode: 'apq',
      retryOnNotFound: true,
    });
    expect(multi.clients['admin']?.config.persistedQueries).toEqual({
      mode: 'apq',
      retryOnNotFound: false,
    });
    multi.dispose();
  });

  it('name the real problem when no transport and no factory were given', () => {
    expect(() => createFlamme({})).toThrowError(
      'createFlamme() needs { fetch } (or { client } / { createClient }) to build a client',
    );
  });
});
