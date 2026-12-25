import { defineComponent, h, type PropType } from 'vue';
import { describe, expect, it } from 'vitest';

import type { Artifact, FragmentRef } from '@flamme-graphql/runtime';
import { useFragment, useQuery, useSubscription } from '../src/index.js';
import {
  createFlammeTestingPlugin,
  createMockClient,
  mockFragment,
  mountWithFlamme,
} from '../src/testing.js';

interface BadgeData {
  readonly badge: string;
}

type BadgeKey = { readonly ' $fragments': { readonly SpeciesBadge: FragmentRef } };

interface CardData {
  readonly id: number;
  readonly name: string;
  readonly ' $fragments': { readonly SpeciesBadge: FragmentRef };
}

type CardKey = { readonly ' $fragments': { readonly SpeciesCard: FragmentRef } };

const SpeciesBadgeArtifact: Artifact<'fragment', BadgeData, never, BadgeKey> = {
  name: 'SpeciesBadge',
  kind: 'fragment',
  hash: 'vue-testing-badge-hash',
  raw: 'fragment SpeciesBadge on Species { badge }',
  rootType: 'Species',
  selection: {
    fields: {
      badge: { type: 'String', modifiers: 'String!', keyRaw: 'badge', visible: true },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const SpeciesCardArtifact: Artifact<'fragment', CardData, never, CardKey> = {
  name: 'SpeciesCard',
  kind: 'fragment',
  hash: 'vue-testing-card-hash',
  raw: 'fragment SpeciesCard on Species { id name ...SpeciesBadge }',
  rootType: 'Species',
  selection: {
    fields: {
      id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      badge: { type: 'String', modifiers: 'String!', keyRaw: 'badge', visible: false },
    },
    fragments: {
      SpeciesBadge: { arguments: {} },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const GreetingQuery: Artifact<'query', { readonly greeting: string }> = {
  name: 'Greeting',
  kind: 'query',
  hash: 'vue-testing-greeting-hash',
  raw: 'query Greeting { greeting }',
  rootType: 'Query',
  selection: {
    fields: {
      greeting: { type: 'String', modifiers: 'String!', keyRaw: 'greeting', visible: true },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const TickSubscription: Artifact<'subscription', { readonly tick: number }> = {
  name: 'Tick',
  kind: 'subscription',
  hash: 'vue-testing-tick-hash',
  raw: 'subscription Tick { tick }',
  rootType: 'Subscription',
  selection: {
    fields: {
      tick: { type: 'Int', modifiers: 'Int!', keyRaw: 'tick', visible: true },
    },
  },
  stripVariables: [],
  pluginData: {},
};

describe('@flamme-graphql/vue/testing', () => {
  it('renders mounted useFragment components (including transitive child spreads) with 0 network requests', async () => {
    const mock = createMockClient({ keys: { Species: ['id'] } });
    const cardKey = mockFragment(mock, SpeciesCardArtifact, {
      id: 25,
      name: 'Pikachu',
      badge: 'Electric',
    });

    const BadgeView = defineComponent({
      props: {
        species: {
          type: Object as PropType<BadgeKey>,
          required: true,
        },
      },
      setup(props) {
        const badge = useFragment(() => props.species, SpeciesBadgeArtifact);
        return () => h('span', { class: 'badge' }, badge.data.value?.badge ?? '');
      },
    });

    const CardView = defineComponent({
      props: {
        species: {
          type: Object as PropType<CardKey>,
          required: true,
        },
      },
      setup(props) {
        const card = useFragment(() => props.species, SpeciesCardArtifact);
        return () =>
          card.data.value === null
            ? h('div', 'empty')
            : h('article', [
                h('h2', card.data.value.name),
                h(BadgeView, { species: card.data.value }),
              ]);
      },
    });

    const mounted = mountWithFlamme(CardView, {
      client: mock,
      props: { species: cardKey },
    });

    expect(mounted.text()).toBe('PikachuElectric');
    expect(mock.requests).toHaveLength(0);

    mockFragment(mock, SpeciesCardArtifact, {
      id: 25,
      name: 'Raichu',
      badge: 'Electric+',
    });
    await mounted.flush();

    expect(mounted.text()).toBe('RaichuElectric+');
    expect(mock.requests).toHaveLength(0);

    mounted.unmount();
    mock.dispose();
  });

  it('supports useQuery and async-generator useSubscription inside mountWithFlamme', async () => {
    const mock = createMockClient();
    mock.respond(GreetingQuery, { data: { greeting: 'Hello Flamme' } });
    mock.respondSubscription(TickSubscription, async function* () {
      yield { data: { tick: 1 } };
      yield { data: { tick: 2 } };
    });

    const StatusView = defineComponent({
      setup() {
        const query = useQuery(GreetingQuery);
        const sub = useSubscription(TickSubscription);
        return () => h('p', `${query.data.value?.greeting ?? '...'}#${sub.data.value?.tick ?? 0}`);
      },
    });

    const mounted = mountWithFlamme(StatusView, { client: mock });
    await mounted.waitFor(() => mounted.text() === 'Hello Flamme#2');

    expect(mounted.text()).toBe('Hello Flamme#2');
    expect(mock.requestsFor(GreetingQuery)).toHaveLength(1);
    expect(mock.subscriptionRequests).toHaveLength(1);

    mounted.unmount();
    mock.dispose();
  });

  it('creates an isolated testing plugin, selects defaultClient mock, and preserves caller-owned clients across unmount', () => {
    const testing = createFlammeTestingPlugin();
    expect(testing.mock).toBeDefined();
    expect(testing.client).toBe(testing.mock?.client);
    testing.dispose();

    const alpha = createMockClient();
    const beta = createMockClient();
    const multi = createFlammeTestingPlugin({
      clients: { alpha, beta },
      defaultClient: 'beta',
    });
    expect(multi.client).toBe(beta.client);
    expect(multi.mock).toBe(beta);
    alpha.dispose();
    beta.dispose();

    const shared = createMockClient({ keys: { Species: ['id'] } });
    const cardKey = mockFragment(shared, SpeciesCardArtifact, {
      id: 7,
      name: 'Squirtle',
      badge: 'Water',
    });
    const SimpleView = defineComponent({
      props: {
        species: {
          type: Object as PropType<CardKey>,
          required: true,
        },
      },
      setup(props) {
        const card = useFragment(() => props.species, SpeciesCardArtifact);
        return () => h('span', card.data.value?.name ?? 'empty');
      },
    });

    const first = mountWithFlamme(SimpleView, { client: shared, props: { species: cardKey } });
    expect(first.app.config.globalProperties['$flamme']).toBe(shared.client);
    expect(first.text()).toBe('Squirtle');
    first.unmount();

    const second = mountWithFlamme(SimpleView, { client: shared, props: { species: cardKey } });
    expect(second.app.config.globalProperties['$flamme']).toBe(shared.client);
    expect(second.text()).toBe('Squirtle');
    second.unmount();
    shared.dispose();
  });
});
