/**
 * The two-client behaviour of the storefront, one claim per test.
 *
 * The app's whole point is that a screen can be composed from two schemas without a call site naming a
 * client: the navigation composes one request per client, each response lands in its own client's
 * cache, the composables a component imports from `$flamme/<client>` read that client, and `ready`
 * waits for every client before the router exists.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';

import { bindClient } from '@flamme-graphql/vue';

import { Chrome } from '$flamme/cms';
import { Product, useQuery as useShopQuery } from '$flamme/shop';

import { createStorefrontClient } from '../src/client.js';
import { createStorefrontRouter } from '../src/routes.js';
import { mountStorefront, namedClients } from './helpers/app.js';
import {
  createBarrier,
  createRecordingTransport,
  cmsResponse,
  shopResponse,
  type RecordingTransport,
  type RecordingTransportOptions,
} from './helpers/transports.js';

/** The product page: the route whose chain is a shop document under a cms layout. */
const PRODUCT_PATH = '/product/1';

/** The two recording transports one test drives. */
function transports(options: RecordingTransportOptions = {}): {
  readonly shop: RecordingTransport;
  readonly cms: RecordingTransport;
} {
  return {
    shop: createRecordingTransport('shop', shopResponse, options),
    cms: createRecordingTransport('cms', cmsResponse, options),
  };
}

/**
 * A deadline around a mount, so a navigation that waits on a request that never comes fails with the
 * claim instead of the suite's timeout.
 */
async function withDeadline<T>(work: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(message));
    }, 2000);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

describe('a navigation that spans both clients', () => {
  it('issues exactly one request per endpoint, and the two are in flight together', async () => {
    const gate = createBarrier(2);
    const { shop, cms } = transports({ gate });
    const app = await withDeadline(
      mountStorefront({ shop: shop.fetch, cms: cms.fetch, path: PRODUCT_PATH }),
      'the two endpoint requests did not overlap: the shop request waited for the cms request',
    );
    try {
      expect(shop.count()).toBe(1);
      expect(cms.count()).toBe(1);
      expect(shop.calls[0]?.variables).toEqual({ id: '1' });
      expect(cms.calls[0]?.variables).toEqual({});
      expect(shop.operations()[0]).toMatch(/^Routeproduct__id_/u);
      expect(cms.operations()[0]).toMatch(/^Routeproduct__id_/u);
      await flushPromises();
      expect(shop.count()).toBe(1);
      expect(cms.count()).toBe(1);
    } finally {
      app.dispose();
    }
  });

  it('keeps each endpoint’s payload in its own client’s cache', async () => {
    const { shop, cms } = transports();
    const app = await mountStorefront({ shop: shop.fetch, cms: cms.fetch, path: PRODUCT_PATH });
    try {
      const { shop: shopClient, cms: cmsClient } = namedClients(app.flamme);
      const variables = { id: '1' };
      expect(shopClient.readQuery(Product, variables).data).not.toBeNull();
      expect(cmsClient.readQuery(Product, variables).data).toBeNull();
      expect(cmsClient.readQuery(Chrome, {}).data).not.toBeNull();
      expect(shopClient.readQuery(Chrome, {}).data).toBeNull();
    } finally {
      app.dispose();
    }
  });
});

describe('the bound composables', () => {
  it('read the shop client when the composable and the artifact come from $flamme/shop', async () => {
    const { shop, cms } = transports();
    const flamme = createStorefrontClient({ shop: shop.fetch, cms: cms.fetch });
    const Name = defineComponent({
      setup() {
        const { data } = useShopQuery(Product, { id: '1' });
        return () => h('span', data.value?.product?.name ?? '');
      },
    });
    const wrapper = mount(Name, { global: { plugins: [flamme.plugin] } });
    try {
      await flushPromises();
      expect(wrapper.text()).toBe('Desk lamp');
      expect(shop.count()).toBe(1);
      expect(cms.count()).toBe(0);
      const { shop: shopClient, cms: cmsClient } = namedClients(flamme);
      expect(shopClient.readQuery(Product, { id: '1' }).data).not.toBeNull();
      expect(cmsClient.readQuery(Product, { id: '1' }).data).toBeNull();
    } finally {
      wrapper.unmount();
      flamme.dispose();
    }
  });

  it('refuses an artifact compiled for the other client', () => {
    const { shop, cms } = transports();
    const flamme = createStorefrontClient({ shop: shop.fetch, cms: cms.fetch });
    try {
      const shopBound = bindClient('shop');
      expect(() =>
        mount(
          defineComponent({
            setup() {
              shopBound.useQuery(Chrome);
              return {};
            },
            render: () => h('div'),
          }),
          { global: { plugins: [flamme.plugin] } },
        ),
      ).toThrowError(/belongs to the "cms" client/u);
    } finally {
      flamme.dispose();
    }
  });
});

describe('the app router', () => {
  it('builds from the client registry alone, over the generated route table', async () => {
    const { shop, cms } = transports();
    const flamme = createStorefrontClient({ shop: shop.fetch, cms: cms.fetch });
    try {
      const { router } = await createStorefrontRouter({ clients: flamme.clients });
      expect(
        router
          .getRoutes()
          .map((route) => String(route.name))
          .toSorted(),
      ).toEqual(['+layout', 'index', 'product.[id]']);
    } finally {
      flamme.dispose();
    }
  });
});

describe('the ready gate', () => {
  it('resolves with both clients registered and usable', async () => {
    const { shop, cms } = transports();
    const flamme = createStorefrontClient({ shop: shop.fetch, cms: cms.fetch });
    try {
      const seen = await flamme.ready.then(() => Object.keys(flamme.clients));
      expect(seen).toEqual(['shop', 'cms']);
      expect(flamme.resolver.names).toEqual(['shop', 'cms']);
      const { shop: shopClient, cms: cmsClient } = namedClients(flamme);
      expect(flamme.resolver.default).toBe(shopClient);
      expect(flamme.client).toBe(shopClient);
      expect(shopClient).not.toBe(cmsClient);
      await Promise.all([
        shopClient.query(Product, { variables: { id: '1' } }),
        cmsClient.query(Chrome, {}),
      ]);
      expect(shop.operations().length).toBe(1);
      expect(cms.operations().length).toBe(1);
    } finally {
      flamme.dispose();
    }
  });
});
