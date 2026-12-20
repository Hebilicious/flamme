/**
 * Fragment arguments at runtime (§7.15, §7.6): a binding travels with the reference, a fragment
 * subscription is keyed by its binding, aliased spreads are two references on one record, and a
 * conditional spread's reference is `undefined` when its condition excludes it.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  createClient,
  fragmentKey,
  hasFragment,
  isLoaded,
  type Artifact,
  type FieldSpec,
  type FragmentReference,
  type QueryResult,
  type SubscriptionSelection,
} from '../src/index.js';
import { fragmentSubscriptionKey } from '../src/mask.js';
import { createMockTransport } from './helpers/mockTransport.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const ID: FieldSpec = { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true };

/** A hidden field the parent writes for a spread it masks. */
function hidden(keyRaw: string): FieldSpec {
  return { type: 'String', modifiers: 'String!', keyRaw, visible: false };
}

/** `fragment LocalizedName($locale: String! = "en") on Species { name(locale: $locale) }`. */
const LOCALIZED_SELECTION: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: ID,
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name(locale: $locale)', visible: true },
  },
};

/** One fragment artifact. */
function fragmentArtifact(
  name: string,
  selection: SubscriptionSelection,
): Artifact<'fragment', Record<string, unknown>> {
  return {
    name,
    kind: 'fragment',
    hash: `hash-${name}`,
    raw: `fragment ${name} on Species { __typename }\n`,
    rootType: 'Species',
    selection,
    stripVariables: [],
    pluginData: {},
  };
}

const LocalizedName = fragmentArtifact('LocalizedName', LOCALIZED_SELECTION);

/**
 * `species(id: $id) { id ...LocalizedName(locale: "en") @as(name: "english")
 * ...LocalizedName(locale: "ja") @as(name: "japanese") ...Sprite @include(if: $withSprite) }`,
 * as the compiler emits it: the aliased clones' fields hidden under their wire aliases, the
 * conditional spread's condition on its entry.
 */
const SPECIES_SELECTION: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: ID,
    name_en0000: hidden('name(locale: "en")'),
    name_ja0000: hidden('name(locale: "ja")'),
    sprite: hidden('sprite'),
  },
  fragments: {
    Sprite: {
      arguments: {},
      loading: true,
      directives: [
        { name: 'include', arguments: { if: { kind: 'Variable', name: 'withSprite' } } },
      ],
    },
  },
  fragmentAliases: {
    english: {
      fragment: 'LocalizedName',
      arguments: { locale: { kind: 'StringValue', value: 'en' } },
      loading: true,
    },
    japanese: {
      fragment: 'LocalizedName',
      arguments: { locale: { kind: 'StringValue', value: 'ja' } },
      fragments: { Sprite: { arguments: {} } },
    },
  },
};

const NAMES_SELECTION: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id)',
      visible: true,
      nullable: true,
      loading: { kind: 'continue' },
      selection: SPECIES_SELECTION,
    },
  },
};

const Names: Artifact<'query'> = {
  name: 'Names',
  kind: 'query',
  hash: 'hash-names',
  raw: 'query Names($id: Int!, $withSprite: Boolean!) { species(id: $id) { id } }\n',
  rootType: 'Query',
  selection: NAMES_SELECTION,
  stripVariables: [],
  pluginData: {},
  enableLoadingState: 'local',
};

/** The payload the server answers `Names` with. */
function payload(withSprite: boolean): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      name_en0000: 'Bulbasaur',
      name_ja0000: 'フシギダネ',
      ...(withSprite ? { sprite: 'front-1.png' } : {}),
    },
  };
}

/** A plain-object view of a value. */
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a cache read is a plain object graph
  return value as Record<string, unknown>;
}

/** The ` $fragments` entry for `name` in a reference-carrying value. */
function entry(value: unknown, name: string): FragmentReference | undefined {
  const marker = record(record(value)[fragmentKey]);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the marker holds references written by the read
  return marker[name] as FragmentReference | undefined;
}

/** A client whose cache holds the `Names` payload for `species(id: 1)`. */
async function seeded(withSprite = true): Promise<ReturnType<typeof createClient>> {
  const mock = createMockTransport();
  mock.respond('Names', { data: payload(withSprite) });
  const client = createClient({ fetch: mock.fetch, defaultKeys: ['id'] });
  await client.query(Names, { variables: { id: 1, withSprite } });
  return client;
}

/** The masked `species` of a `Names` read. */
function species(
  client: ReturnType<typeof createClient>,
  withSprite = true,
): Record<string, unknown> {
  const read = client.cache.read<Record<string, unknown>>({
    selection: NAMES_SELECTION,
    variables: { id: 1, withSprite },
  });
  return record(record(read.data)['species']);
}

describe('aliased spreads', () => {
  it('give each binding its own reference on one record', async () => {
    const client = await seeded();
    const value = species(client);

    expect(entry(value['english'], 'LocalizedName')).toEqual({
      parent: 'Species:1',
      variables: { locale: 'en' },
    });
    expect(entry(value['japanese'], 'LocalizedName')).toEqual({
      parent: 'Species:1',
      variables: { locale: 'ja' },
    });
    expect(entry(value['japanese'], 'Sprite')).toEqual({ parent: 'Species:1', variables: {} });
    expect(hasFragment(value['english'], 'LocalizedName')).toBe(true);
    expect(Object.keys(value)).not.toContain('name_en0000');
  });

  it('read the fragment with the arguments the parent bound', async () => {
    const client = await seeded();
    const value = species(client);
    const read = (alias: string): unknown => {
      const reference = entry(value[alias], 'LocalizedName');
      return record(client.readFragment(LocalizedName, reference).data)['name'];
    };

    expect(read('english')).toBe('Bulbasaur');
    expect(read('japanese')).toBe('フシギダネ');
  });

  it('are two subscriptions, and a write under one binding notifies only that one', async () => {
    const client = await seeded();
    const value = species(client);
    const english = entry(value['english'], 'LocalizedName');
    const japanese = entry(value['japanese'], 'LocalizedName');
    if (english === undefined || japanese === undefined) {
      throw new Error('the aliases carry references');
    }
    const before = client.cache.subscriptions.size;
    const seen: string[] = [];
    const listener =
      (label: string) =>
      (result: QueryResult<Record<string, unknown>>): void => {
        seen.push(`${label}:${String(result.data?.['name'])}`);
      };
    const stopEnglish = client.subscribeFragment(LocalizedName, english, listener('en'));
    const stopJapanese = client.subscribeFragment(LocalizedName, japanese, listener('ja'));
    expect(client.cache.subscriptions.size).toBe(before + 2);
    expect(fragmentSubscriptionKey(english, LocalizedName.hash)).not.toBe(
      fragmentSubscriptionKey(japanese, LocalizedName.hash),
    );
    seen.length = 0;

    client.cache.write({
      selection: LOCALIZED_SELECTION,
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'Fushigidane' },
      variables: { locale: 'ja' },
    });
    client.cache.subscriptions.flush();

    expect(seen).toEqual(['ja:Fushigidane']);
    stopEnglish();
    stopJapanese();
    expect(client.cache.subscriptions.size).toBe(before);
  });

  it('keep their identity across a write that does not change them', async () => {
    const client = await seeded();
    const first = client.cache.read({
      selection: NAMES_SELECTION,
      variables: { id: 1, withSprite: true },
    });
    const second = client.cache.read({
      selection: NAMES_SELECTION,
      variables: { id: 1, withSprite: true },
      previous: first.data,
    });
    expect(record(record(second.data)['species'])['english']).toBe(
      record(record(first.data)['species'])['english'],
    );
  });

  it('appear on a loading frame only when the spread is @loading', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    const frame = cache.read<Record<string, unknown>>({
      selection: NAMES_SELECTION,
      variables: { id: 1, withSprite: true },
      loading: true,
    });
    const value = record(record(frame.data)['species']);

    expect(isLoaded(value['english'])).toBe(false);
    expect(entry(value['english'], 'LocalizedName')?.variables).toEqual({ locale: 'en' });
    expect(value['japanese']).toBeUndefined();
  });
});

describe('conditional spreads', () => {
  it('leave the reference undefined when the condition excludes it, even with the data cached', async () => {
    const client = await seeded(true);
    const excluded = species(client, false);

    expect(Object.hasOwn(record(excluded[fragmentKey]), 'Sprite')).toBe(true);
    expect(entry(excluded, 'Sprite')).toBeUndefined();
    expect(hasFragment(excluded, 'Sprite')).toBe(true);

    const included = species(client, true);
    expect(entry(included, 'Sprite')).toEqual({ parent: 'Species:1', variables: {} });
  });

  it('change the reference when the condition flips', async () => {
    const client = await seeded(true);
    const first = client.cache.read({
      selection: NAMES_SELECTION,
      variables: { id: 1, withSprite: true },
    });
    const second = client.cache.read({
      selection: NAMES_SELECTION,
      variables: { id: 1, withSprite: false },
      previous: first.data,
    });
    const before = record(record(first.data)['species']);
    const after = record(record(second.data)['species']);
    expect(after[fragmentKey]).not.toBe(before[fragmentKey]);
    expect(entry(after, 'Sprite')).toBeUndefined();
  });
});

describe('a bound spread of a registered fragment', () => {
  it('is written under the binding, not under the parent’s variables', () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.registerFragment('LocalizedName', LOCALIZED_SELECTION);
    cache.write({
      selection: {
        fields: { __typename: TYPENAME, id: ID },
        fragments: {
          LocalizedName: { arguments: { locale: { kind: 'StringValue', value: 'ja' } } },
        },
      },
      parent: 'Species:1',
      data: { __typename: 'Species', id: 1, name: 'フシギダネ' },
      variables: {},
    });

    const bound = cache.read<Record<string, unknown>>({
      selection: LOCALIZED_SELECTION,
      parent: 'Species:1',
      variables: { locale: 'ja' },
    });
    const unbound = cache.read<Record<string, unknown>>({
      selection: LOCALIZED_SELECTION,
      parent: 'Species:1',
      variables: {},
    });
    expect(record(bound.data)['name']).toBe('フシギダネ');
    expect(unbound.partial).toBe(true);
  });
});

describe('fragmentSubscriptionKey', () => {
  it('is the parent and the hash for a reference without arguments', () => {
    expect(fragmentSubscriptionKey({ parent: 'Species:1', variables: {} }, 'h')).toBe(
      'Species:1::h',
    );
  });

  it('appends the stable variables of a bound reference', () => {
    expect(fragmentSubscriptionKey({ parent: 'Species:1', variables: { b: 2, a: 1 } }, 'h')).toBe(
      fragmentSubscriptionKey({ parent: 'Species:1', variables: { a: 1, b: 2 } }, 'h'),
    );
  });
});

describe('the fragment store', () => {
  it('keys its subscription by the binding too, so two bindings are two subscriptions', async () => {
    const client = await seeded();
    const value = species(client);
    const before = client.cache.subscriptions.size;
    const stores = ['english', 'japanese'].map((alias) => {
      const reference = entry(value[alias], 'LocalizedName');
      const store = client.observe<Record<string, unknown>>({
        artifact: LocalizedName,
        variables: reference?.variables ?? {},
        ...(reference === undefined ? {} : { reference }),
      });
      store.subscribe(() => {});
      return store;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(client.cache.subscriptions.size).toBe(before + 2);
    expect(stores.map((store) => store.state.data?.['name'])).toEqual(['Bulbasaur', 'フシギダネ']);
  });
});
