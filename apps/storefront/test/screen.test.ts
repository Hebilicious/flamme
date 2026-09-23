/**
 * The screen itself: one page, rendered from two endpoints.
 *
 * The product page is the composition this app exists to show. Its route chain is the cms layout
 * document plus the shop page document, so the navigation issues one request per client and the DOM
 * carries a value from each: the site title from the CMS, the product name from the shop.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { mountStorefront } from './helpers/app.js';
import {
  createRecordingTransport,
  cmsResponse,
  shopResponse,
  FIXTURE_PAGE,
} from './helpers/transports.js';

describe('the product page', () => {
  it('renders the shop product and the cms site title, each from its own endpoint', async () => {
    const shop = createRecordingTransport('shop', shopResponse);
    const cms = createRecordingTransport('cms', cmsResponse);
    const app = await mountStorefront({ shop: shop.fetch, cms: cms.fetch, path: '/product/1' });
    try {
      // the shop's payload
      expect(app.text('product-name')).toBe('Desk lamp');
      expect(app.text('product-price')).toBe('45.00');
      expect(app.text('product-stock')).toBe('In stock');
      // the cms's payload, rendered by the layout the product page sits in
      expect(app.text('site-title')).toBe(FIXTURE_PAGE.title);
      expect(app.text('site-intro')).toBe(FIXTURE_PAGE.intro);
      expect(shop.count()).toBe(1);
      expect(cms.count()).toBe(1);
    } finally {
      app.dispose();
    }
  });

  it('re-reads only the shop document when the page moves to another product', async () => {
    const shop = createRecordingTransport('shop', shopResponse);
    const cms = createRecordingTransport('cms', cmsResponse);
    const app = await mountStorefront({ shop: shop.fetch, cms: cms.fetch, path: '/product/1' });
    try {
      expect(app.text('product-name')).toBe('Desk lamp');
      await app.router.push('/product/2');
      await flushPromises();
      expect(app.text('product-name')).toBe('Desk chair');
      // The layout is the same document with the same variables, and its payload is already in the cms
      // cache: the second navigation asks the shop endpoint again and the CMS not at all.
      expect(shop.count()).toBe(2);
      expect(cms.count()).toBe(1);
      expect(app.text('site-title')).toBe(FIXTURE_PAGE.title);
    } finally {
      app.dispose();
    }
  });

  it('renders the app shell for a page that declares no document', async () => {
    const shop = createRecordingTransport('shop', shopResponse);
    const cms = createRecordingTransport('cms', cmsResponse);
    const app = await mountStorefront({ shop: shop.fetch, cms: cms.fetch, path: '/' });
    try {
      // `/` is the index page, which owns no document: the navigation is the cms layout's alone.
      expect(app.text('site-title')).toBe(FIXTURE_PAGE.title);
      expect(app.host.querySelector('a[href="/product/1"]')).not.toBeNull();
      expect(shop.count()).toBe(0);
      expect(cms.count()).toBe(1);
    } finally {
      app.dispose();
    }
  });
});
