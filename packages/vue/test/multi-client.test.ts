/**
 * Two clients in one app (`spec/spec.md` §4.10).
 *
 * The runtime half of the feature: one cache, one durable snapshot, one offline queue, one
 * subscription transport and one SSR payload entry per client; a document resolves the client it was
 * compiled for through `Artifact.client`; and `ready` waits for every client a screen can paint
 * from.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h, type App } from 'vue';
import { describe, expect, it } from 'vitest';

import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';
import type { Artifact, SubscriptionSelection, TransportFn } from '@flamme-graphql/runtime';

import { bindClient, createFlamme, useFlamme, useQuery } from '../src/index.js';

/** One field selection, the shape the emitter produces. */
function leaf(type: string, modifiers: string, keyRaw: string) {
  return { type, modifiers, keyRaw, visible: true, nullable: false };
}

/** A one-field query artifact, tagged with the client the compiler compiled it for. */
function clientArtifact(name: string, key: string, client?: string): Artifact<'query'> {
  const selection: SubscriptionSelection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', nullable: false },
      [key]: leaf('String', 'String!', key),
    },
  };
  return {
    name,
    kind: 'query',
    ...(client === undefined ? {} : { client }),
    hash: `hash-${name}`,
    raw: `query ${name} { ${key} }`,
    rootType: 'Query',
    selection,
    stripVariables: [],
    pluginData: {},
  };
}

/** A transport that answers `{ data: { <key>: value } }` and records what it was asked for. */
function transportFor(key: string, value: string, log: string[]) {
  const fetch: TransportFn = async (request) => {
    log.push(`${key}:${request.operationName}`);
    return { data: { [key]: value } };
  };
  return fetch;
}

const shopArtifact = clientArtifact('ShopInfo', 'shopName', 'shop');
const cmsArtifact = clientArtifact('CmsInfo', 'cmsTitle', 'cms');

/** Mounts a component that runs a body inside setup, with the app's plugin installed. */
function mountWith(
  plugin: { install(app: App): void },
  setup: () => Record<string, unknown>,
): ReturnType<typeof mount> {
  const component = defineComponent({
    setup,
    render: () => h('div'),
  });
  return mount(component, { global: { plugins: [plugin] } });
}

describe('the multi-client container', () => {
  it('builds one client per name and routes each document to its own transport', async () => {
    const log: string[] = [];
    const flamme = createFlamme({
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', log) },
        cms: { fetch: transportFor('cmsTitle', 'About', log) },
      },
    });
    expect(Object.keys(flamme.clients)).toEqual(['shop', 'cms']);
    expect(flamme.resolver.default).toBe(flamme.client);
    expect(flamme.clients.shop).not.toBe(flamme.clients.cms);

    const seen: string[] = [];
    mountWith(flamme.plugin, () => {
      const shop = useQuery(shopArtifact);
      const cms = useQuery(cmsArtifact);
      seen.push(`shop:${shop.fetching.value}`);
      seen.push(`cms:${cms.fetching.value}`);
      seen.push(`named:${useFlamme('shop') === flamme.clients.shop}`);
      return { seen };
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(log.toSorted()).toEqual(['cmsTitle:CmsInfo', 'shopName:ShopInfo']);
    expect(flamme.clients.shop?.readQuery(shopArtifact, {}).data).toEqual({ shopName: 'Lamp' });
    expect(flamme.clients.cms?.readQuery(cmsArtifact, {}).data).toEqual({ cmsTitle: 'About' });
    expect(flamme.clients.shop?.readQuery(cmsArtifact, {}).data).toBeNull();
    flamme.dispose();
  });

  it('names an unknown client instead of silently reading the default one', () => {
    const flamme = createFlamme({
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', []) },
        cms: { fetch: transportFor('cmsTitle', 'About', []) },
      },
    });
    const stranger = clientArtifact('Other', 'other', 'warehouse');
    expect(() =>
      mountWith(flamme.plugin, () => {
        useQuery(stranger);
        return {};
      }),
    ).toThrowError(/Unknown flamme client "warehouse"/);
    flamme.dispose();
  });

  it('waits for every client’s durable snapshot, and namespaces each one', async () => {
    const adapter = memoryAdapter();
    const flamme = createFlamme({
      local: (name) =>
        createLocalFirst({
          adapter,
          key: name === undefined ? 'app' : `app.${name}`,
          events: null,
        }),
      clients: {
        shop: {
          fetch: transportFor('shopName', 'Lamp', []),
        },
        cms: {
          fetch: transportFor('cmsTitle', 'About', []),
        },
      },
    });
    await flamme.ready;
    expect(Object.keys(flamme.locals)).toEqual(['shop', 'cms']);
    expect(flamme.locals.shop).not.toBe(flamme.locals.cms);
    expect(flamme.local).toBe(flamme.locals.shop);

    await flamme.clients.shop!.query(shopArtifact, {});
    await flamme.clients.cms!.query(cmsArtifact, {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flamme.locals.shop!.persist?.();
    await flamme.locals.cms!.persist?.();
    const shopSnapshot = await adapter.get('app.shop');
    const cmsSnapshot = await adapter.get('app.cms');
    expect(shopSnapshot).toContain('shopName');
    expect(shopSnapshot).not.toContain('cmsTitle');
    expect(cmsSnapshot).toContain('cmsTitle');
    flamme.dispose();
  });

  it('rejects reusing the same LocalFirst instance across multiple clients', () => {
    const shared = createLocalFirst({ adapter: memoryAdapter(), events: null });
    expect(() =>
      createFlamme({
        local: shared,
        clients: {
          shop: { fetch: transportFor('shopName', 'Lamp', []) },
          cms: { fetch: transportFor('cmsTitle', 'About', []) },
        },
      }),
    ).toThrowError(/cannot share one LocalFirst store instance/);
    expect(() =>
      createFlamme({
        local: () => shared,
        clients: {
          shop: { fetch: transportFor('shopName', 'Lamp', []) },
          cms: { fetch: transportFor('cmsTitle', 'About', []) },
        },
      }),
    ).toThrowError(/one store mirrors one client/);
    shared.dispose();
  });

  it('serializes and hydrates every client independently (the SSR payload)', async () => {
    const log: string[] = [];
    const server = createFlamme({
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', log) },
        cms: { fetch: transportFor('cmsTitle', 'About', log) },
      },
    });
    await Promise.all([
      server.clients.shop!.query(shopArtifact, {}),
      server.clients.cms!.query(cmsArtifact, {}),
    ]);
    const payload = {
      shop: server.clients.shop!.serialize(),
      cms: server.clients.cms!.serialize(),
    };
    server.dispose();

    const after: string[] = [];
    const browser = createFlamme({
      clients: {
        shop: {
          fetch: transportFor('shopName', 'Lamp', after),
          hydrate: payload.shop,
        },
        cms: {
          fetch: transportFor('cmsTitle', 'About', after),
          hydrate: payload.cms,
        },
      },
    });
    expect(browser.clients.shop?.readQuery(shopArtifact, {}).data).toEqual({ shopName: 'Lamp' });
    expect(browser.clients.cms?.readQuery(cmsArtifact, {}).data).toEqual({ cmsTitle: 'About' });
    expect(browser.clients.shop?.readQuery(cmsArtifact, {}).data).toBeNull();
    expect(after).toEqual([]);
    browser.dispose();
  });

  it('takes a shared plugin list and a shared local mode as defaults', async () => {
    const plugin = { name: 'probe', afterQuery: () => undefined };
    const flamme = createFlamme({
      plugins: [plugin],
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', []) },
        cms: { fetch: transportFor('cmsTitle', 'About', []) },
      },
    });
    await flamme.ready;
    expect(flamme.clients.shop?.config.plugins).toEqual([plugin]);
    expect(flamme.clients.cms?.config.plugins).toEqual([plugin]);
    flamme.dispose();
  });

  it('keeps the single-client entry point unchanged', () => {
    const log: string[] = [];
    const flamme = createFlamme({ fetch: transportFor('shopName', 'Lamp', log) });
    expect(flamme.clients).toEqual({});
    expect(flamme.resolver.default).toBe(flamme.client);
    expect(flamme.client.config.name).toBeUndefined();
    mountWith(flamme.plugin, () => {
      expect(useFlamme()).toBe(flamme.client);
      return {};
    });
    flamme.dispose();
  });
});

describe('bindClient', () => {
  it('binds the composables a generated barrel exports to that client', async () => {
    const log: string[] = [];
    const flamme = createFlamme({
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', log) },
        cms: { fetch: transportFor('cmsTitle', 'About', log) },
      },
    });
    const shop = bindClient('shop');
    const loose = clientArtifact('Loose', 'shopName');
    mountWith(flamme.plugin, () => {
      shop.useQuery(loose);
      return {};
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(log).toEqual(['shopName:Loose']);
    expect(flamme.clients.shop?.readQuery(loose, {}).data).toEqual({ shopName: 'Lamp' });
    expect(flamme.clients.cms?.readQuery(loose, {}).data).toBeNull();
    flamme.dispose();
  });

  it('refuses an artifact compiled for another client', () => {
    const flamme = createFlamme({
      clients: {
        shop: { fetch: transportFor('shopName', 'Lamp', []) },
        cms: { fetch: transportFor('cmsTitle', 'About', []) },
      },
    });
    const shop = bindClient('shop');
    expect(() =>
      mountWith(flamme.plugin, () => {
        shop.useQuery(cmsArtifact);
        return {};
      }),
    ).toThrowError(/belongs to the "cms" client/);
    flamme.dispose();
  });

  it('throws for a client the app does not have', () => {
    const flamme = createFlamme({ fetch: transportFor('shopName', 'Lamp', []) });
    const missing = bindClient('shop');
    expect(() => {
      mountWith(flamme.plugin, () => {
        missing.useQuery(cmsArtifact);
        return {};
      });
    }).toThrowError(/no flamme client named "shop"/);
    flamme.dispose();
  });
});
