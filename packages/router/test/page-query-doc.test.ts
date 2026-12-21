// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick } from 'vue';
import { RouterView, createMemoryHistory, createRouter } from 'vue-router';
import { createClient, type Artifact } from '@flamme-graphql/runtime';
import { FlammePlugin } from '@flamme-graphql/vue';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { DataLoaderPlugin, usePageQuery } from '../src/auto.js';
import { createRouteLoaders } from '../src/loaders.js';

interface PageAData {
  readonly item: { readonly id: string; readonly name: string } | null;
}

interface PageBData {
  readonly other: { readonly title: string } | null;
}

const pageAArtifact: Artifact<'query', PageAData, Record<string, never>, never> = {
  name: 'PageA',
  kind: 'query',
  hash: 'hash-a',
  raw: 'query PageA { item { id name } }',
  rootType: 'Query',
  selection: {
    fields: {
      item: {
        type: 'Item',
        modifiers: 'Item',
        keyRaw: 'item',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const pageBArtifact: Artifact<'query', PageBData, Record<string, never>, never> = {
  name: 'PageB',
  kind: 'query',
  hash: 'hash-b',
  raw: 'query PageB { other { title } }',
  rootType: 'Query',
  selection: {
    fields: {
      other: {
        type: 'Other',
        modifiers: 'Other',
        keyRaw: 'other',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

describe('usePageQuery(artifact)', () => {
  it('returns the strongly typed handle when the passed artifact matches the route loader', async () => {
    const client = createClient({
      fetch: async () => ({ data: { item: { __typename: 'Item', id: '1', name: 'Bulbasaur' } } }),
    });
    const loaders = createRouteLoaders(client);
    const loader = loaders.query({ artifact: pageAArtifact, variables: () => ({}) });

    const Page = defineComponent({
      setup() {
        const { data } = usePageQuery(pageAArtifact);
        expectTypeOf(data.value).toEqualTypeOf<PageAData | null>();
        return () => h('div', data.value?.item?.name ?? 'empty');
      },
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/a',
          component: Page,
          meta: { flamme: 'page', loaders: [loader] },
        },
      ],
    });
    const host = document.createElement('div');
    const app = createApp({ render: () => h(RouterView) });
    app.use(FlammePlugin, { client });
    app.use(DataLoaderPlugin, { router });
    app.use(router);
    await router.push('/a');
    await router.isReady();
    app.mount(host);
    await nextTick();
    expect(host.textContent).toBe('Bulbasaur');
    app.unmount();
    client.dispose();
  });

  it('throws FLM4010 when passed a different document than the active route loader', async () => {
    const client = createClient({
      fetch: async () => ({ data: { item: { __typename: 'Item', id: '1', name: 'Bulbasaur' } } }),
    });
    const loaders = createRouteLoaders(client);
    const loader = loaders.query({ artifact: pageAArtifact, variables: () => ({}) });
    let caught: unknown;

    const WrongPage = defineComponent({
      setup() {
        try {
          usePageQuery(pageBArtifact);
        } catch (error) {
          caught = error;
        }
        return () => h('div', 'wrong');
      },
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/a',
          component: WrongPage,
          meta: { flamme: 'page', loaders: [loader] },
        },
      ],
    });
    const host = document.createElement('div');
    const app = createApp({ render: () => h(RouterView) });
    app.use(FlammePlugin, { client });
    app.use(DataLoaderPlugin, { router });
    app.use(router);
    await router.push('/a');
    await router.isReady();
    app.mount(host);
    await nextTick();
    expect(caught).toBeInstanceOf(Error);
    expect(String(caught)).toContain('FLM4010');
    expect(String(caught)).toContain('PageB');
    expect(String(caught)).toContain('PageA');
    app.unmount();
    client.dispose();
  });
});
