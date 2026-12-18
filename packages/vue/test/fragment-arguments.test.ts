/**
 * Fragment arguments through `useFragment` (§7.15, §7.6, §8.4): two bindings of one fragment on one
 * record are two subscriptions, a write under one binding re-renders only its reader, a spread its
 * condition excludes reads and subscribes to nothing, and the bound references survive the SSR
 * payload.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { createSSRApp, toRaw } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFlamme } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import { LocalizedName, Names, namesPayload } from './fakes/bound.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import BoundNames from './fixtures/BoundNames.vue';

/** A client whose cache holds the `Names` payload, as a route loader would leave it. */
function seeded(withFrench: boolean): FakeClient {
  const client = new FakeClient();
  client.writeArtifact(Names, namesPayload(withFrench), { id: 1, withFrench });
  return client;
}

/** The text each `BoundName` renders, in document order. */
function names(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('[data-testid="bound-name"]').map((node) => node.text());
}

/** The re-render count of one named `BoundName` child. */
function updates(wrapper: ReturnType<typeof mount>, ref: string): number {
  const child = wrapper.findComponent({ ref });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture exposes `updates()`
  return (child.vm as unknown as { updates(): number }).updates();
}

afterEach(() => {
  vi.restoreAllMocks();
  resetWarnings();
});

describe('one fragment under two bindings on one record', () => {
  it('reads each binding and subscribes twice', async () => {
    const client = seeded(true);
    const flamme = createFlamme({ client: asClient(client) });
    const before = client.cache.subscriptions.size;

    const wrapper = mount(BoundNames, {
      props: { id: 1, withFrench: true },
      global: { plugins: [flamme.plugin] },
    });
    await flushPromises();

    expect(names(wrapper)).toEqual(['Bulbasaur', 'フシギダネ', 'Bulbizarre']);
    const fragmentReads = client.fragmentReads.filter((read) => read.artifact === LocalizedName);
    expect(fragmentReads.map((read) => read.reference.variables)).toEqual([
      { locale: 'en' },
      { locale: 'ja' },
      { locale: 'fr' },
    ]);
    expect(client.cache.subscriptions.size).toBe(before + 4);
    wrapper.unmount();
    expect(client.cache.subscriptions.size).toBe(before);
  });

  it('re-renders only the reader whose binding was written', async () => {
    const client = seeded(true);
    const flamme = createFlamme({ client: asClient(client) });
    const wrapper = mount(BoundNames, {
      props: { id: 1, withFrench: true },
      global: { plugins: [flamme.plugin] },
    });
    await flushPromises();
    const englishBefore = updates(wrapper, 'english');
    const frenchBefore = updates(wrapper, 'french');
    const japaneseBefore = updates(wrapper, 'japanese');

    client.cache.write({
      selection: LocalizedName.selection,
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'Fushigidane' },
      variables: { locale: 'ja' },
    });
    client.flushNow();
    await flushPromises();

    expect(names(wrapper)).toEqual(['Bulbasaur', 'Fushigidane', 'Bulbizarre']);
    expect(updates(wrapper, 'japanese')).toBe(japaneseBefore + 1);
    expect(updates(wrapper, 'english')).toBe(englishBefore);
    expect(updates(wrapper, 'french')).toBe(frenchBefore);
    wrapper.unmount();
  });
});

describe('a conditional spread', () => {
  it('reads nothing, subscribes to nothing and warns about nothing when its condition is false', async () => {
    const client = seeded(true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const flamme = createFlamme({ client: asClient(client) });
    const before = client.cache.subscriptions.size;

    const wrapper = mount(BoundNames, {
      props: { id: 1, withFrench: false },
      global: { plugins: [flamme.plugin] },
    });
    await flushPromises();

    expect(names(wrapper)).toEqual(['Bulbasaur', 'フシギダネ', '-']);
    const reads = client.fragmentReads.filter((read) => read.artifact === LocalizedName);
    expect(reads.map((read) => read.reference.variables)).toEqual([
      { locale: 'en' },
      { locale: 'ja' },
    ]);
    expect(client.cache.subscriptions.size).toBe(before + 3);
    expect(warn).not.toHaveBeenCalled();

    await wrapper.setProps({ withFrench: true });
    await flushPromises();
    expect(names(wrapper)).toEqual(['Bulbasaur', 'フシギダネ', 'Bulbizarre']);
    wrapper.unmount();
  });
});

describe('SSR', () => {
  it('serializes the bound fields and hydrates the same references', async () => {
    const server = seeded(true);
    const flamme = createFlamme({ client: asClient(server) });
    const app = createSSRApp(BoundNames, { id: 1, withFrench: true });
    app.use(flamme.plugin);
    const html = await renderToString(app);
    const payload: unknown = JSON.parse(JSON.stringify(toRaw(flamme.client).serialize()));
    flamme.dispose();

    expect(html).toContain('Bulbasaur');
    expect(html).toContain('フシギダネ');
    expect(html).toContain('Bulbizarre');

    const fresh = new FakeClient();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the payload is the serialized cache above
    fresh.hydrate(payload as Parameters<FakeClient['hydrate']>[0]);
    const hydrated = createFlamme({ client: asClient(fresh) });
    const wrapper = mount(BoundNames, {
      props: { id: 1, withFrench: true },
      global: { plugins: [hydrated.plugin] },
    });

    expect(wrapper.html()).toBe(html.replace(/<!--[\s\S]*?-->/g, ''));
    expect(names(wrapper)).toEqual(['Bulbasaur', 'フシギダネ', 'Bulbizarre']);
    expect(fresh.sentRequests).toHaveLength(0);
    wrapper.unmount();
  });
});
