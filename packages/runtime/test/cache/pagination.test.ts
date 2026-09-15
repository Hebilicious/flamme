import { beforeEach, describe, expect, it } from 'vitest';

import {
  Cache,
  cursorHandlers,
  extractPageInfo,
  UnknownPaginationError,
  type RecordId,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { createFakeClient, EMPTY_PAGE_INFO, type FakeClient } from './fake-client.js';
import {
  CONFIG,
  connectionId,
  infiniteArtifact,
  infiniteConnectionSelection,
  infoArtifact,
  infoArtifactWithoutRefetch,
  infoPayload,
  infoSelection,
  movesField,
  movesPayload,
  speciesField,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
const PAGE_1 = 'moves(first: 1, after: null, last: null, before: null)';

const pageKeyRaw = (after: string | null): string =>
  `moves(first: 1, after: ${JSON.stringify(after)}, last: null, before: null)`;

/** The `moves` field spec with the page cursor baked in: what the client’s page document produces. */
function pageField(keyRaw: string) {
  return { ...movesField(), keyRaw };
}

/** Writes one SinglePage page at its own per-cursor key (§6.8). */
function writePage(
  cache: Cache,
  after: string | null,
  options: {
    cursor?: string;
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
    moveName?: string;
  } = {},
): RecordId {
  const {
    cursor = after ?? '0',
    hasNextPage = true,
    hasPreviousPage = true,
    moveName = `move-${cursor}`,
  } = options;
  const keyRaw = pageKeyRaw(after);
  cache.write({
    selection: { fields: { moves: pageField(keyRaw) } },
    parent: SPECIES,
    data: { moves: movesPayload(cursor, { hasNextPage, hasPreviousPage }, moveName) },
    variables: {},
  });
  return connectionId(SPECIES, keyRaw);
}

/** The Infinite connection field spec: one `::paginated` record for every page (§6.8). */
function infiniteMovesField() {
  return { ...movesField(), keyRaw: 'moves(first: 1)::paginated', selection: infiniteConnectionSelection };
}

/** One page whose `endCursor` is null while `hasNextPage` is true (C5's degenerate server). */
function nullCursorPage(): Record<string, unknown> {
  return {
    __typename: 'SpeciesMoveConnection',
    edges: [
      {
        __typename: 'SpeciesMoveEdge',
        cursor: 'x',
        node: {
          __typename: 'SpeciesMove',
          learned_at: 1,
          method: 'level-up',
          move: { __typename: 'Move', name: 'tackle', power: 40 },
        },
      },
    ],
    pageInfo: {
      __typename: 'PageInfo',
      startCursor: 'x',
      endCursor: null,
      hasNextPage: true,
      hasPreviousPage: false,
    },
  };
}

/** Writes one Infinite page into the single `::paginated` connection record (§6.8). */
function writeInfinitePage(
  cache: Cache,
  cursor: string,
  options: { hasNextPage?: boolean; direction?: 'append' | 'prepend' } = {},
): void {
  const { hasNextPage = true, direction = 'append' } = options;
  cache.write({
    selection: { fields: { moves: infiniteMovesField() } },
    parent: SPECIES,
    data: { moves: movesPayload(cursor, { hasNextPage, hasPreviousPage: direction === 'append' }) },
    variables: {},
    applyUpdates: [direction],
  });
}

function seeded(): { cache: Cache; client: FakeClient } {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  return { cache, client: createFakeClient(cache) };
}

describe('extractPageInfo (§6.8)', () => {
  it('walks the refetch path and reads pageInfo off the connection', () => {
    const data = { species: { moves: { pageInfo: { startCursor: 'a', endCursor: 'b', hasNextPage: true, hasPreviousPage: false } } } };
    expect(extractPageInfo(data, ['species', 'moves'])).toEqual({
      startCursor: 'a',
      endCursor: 'b',
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  it('is total: null data and a missing path produce the null page info', () => {
    expect(extractPageInfo(null, ['species', 'moves'])).toEqual(EMPTY_PAGE_INFO);
    expect(extractPageInfo({ species: null }, ['species', 'moves'])).toEqual(EMPTY_PAGE_INFO);
    expect(extractPageInfo({ species: { moves: {} } }, ['species', 'moves'])).toEqual(EMPTY_PAGE_INFO);
  });

  it('reads the masked shape too: the booleans survive, the injected cursors are absent', () => {
    const cache = seeded().cache;
    const { data } = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    // `data` is the species object itself, so the connection sits at `moves`
    expect(extractPageInfo(data, ['moves'])).toEqual({
      startCursor: null,
      endCursor: null,
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });
});

describe('the page key grammar (§6.10)', () => {
  it('is `<artifact name>.<pagination path>|<evaluated root key raw>`', () => {
    const cache = new Cache(CONFIG);
    expect(cache.pageKey(infoArtifact(), VARIABLES)).toBe('Info.species.moves|species(id: 1, delay: 500)');
    expect(cache.pageKey(infoArtifact(), { id: 4 })).toBe('Info.species.moves|species(id: 4, delay: 500)');
  });

  it('an artifact with no refetch spec has no page key', () => {
    const cache = new Cache(CONFIG);
    expect(cache.pageKey(infoArtifactWithoutRefetch(), VARIABLES)).toBeNull();
  });
});

describe('property 6 — pagination serves cached pages and replaces in SinglePage mode', () => {
  let cache: Cache;
  let client: FakeClient;

  beforeEach(() => {
    ({ cache, client } = seeded());
  });

  it('nextCursor/previousCursor read the cached connection without fetching', () => {
    const handlers = cursorHandlers(infoArtifact(), client);
    expect(handlers.nextCursor(VARIABLES)).toBe('0');
    expect(handlers.previousCursor(VARIABLES)).toBeNull();
    expect(client.fetches).toHaveLength(0);
  });

  it('paging to a cursor already in the page cache performs no fetch and returns that page', async () => {
    const page2 = writePage(cache, '0', { cursor: '1', hasNextPage: false, moveName: 'vine-whip' });
    const handlers = cursorHandlers(infoArtifact(), client);

    await handlers.loadNextPage(VARIABLES);

    expect(client.fetches).toHaveLength(0);
    const connection = client.readConnection(infoArtifact(), VARIABLES);
    expect(connection.pageInfo.endCursor).toBe('1');
    expect(connection.pageInfo.hasNextPage).toBe(false);
    expect(connection.ids).toEqual([page2]);
    expect(cache.storage.getLink(SPECIES, PAGE_1)).toBe(page2);
  });

  it('SinglePage replaces the current page rather than appending an edge', async () => {
    writePage(cache, '0', { cursor: '1', hasNextPage: false, moveName: 'vine-whip' });
    const handlers = cursorHandlers(infoArtifact(), client);
    await handlers.loadNextPage(VARIABLES);

    const connection = client.readConnection(infoArtifact(), VARIABLES);
    expect(connection.edges).toHaveLength(1);
    expect(connection.edges[0]?.cursor).toBe('1');
    expect(connection.pageInfo.hasNextPage).toBe(false);
  });

  it('a cached page is adopted and back-navigation is a cache hit', async () => {
    writePage(cache, '0', { cursor: '1', hasNextPage: false, moveName: 'vine-whip' });
    const handlers = cursorHandlers(infoArtifact(), client);
    await handlers.loadNextPage(VARIABLES);

    // page 1 is still in the page cache: going back is free
    await handlers.loadPreviousPage(VARIABLES);
    expect(client.fetches).toHaveLength(0);
    const connection = client.readConnection(infoArtifact(), VARIABLES);
    expect(connection.pageInfo.startCursor).toBe('0');
    expect(connection.edges[0]?.cursor).toBe('0');
  });

  it('a page that is not cached is fetched, written, and becomes the current page', async () => {
    client.onFetchPage((direction, variables) => {
      expect(direction).toBe('next');
      expect(variables['after']).toBe('0');
      writePage(cache, '0', { cursor: '1', hasNextPage: false, moveName: 'vine-whip' });
    });
    const handlers = cursorHandlers(infoArtifact(), client);

    await handlers.loadNextPage(VARIABLES);

    expect(client.fetches).toHaveLength(1);
    expect(client.fetches[0]?.variables).toEqual({ id: 1, first: 1, after: '0', last: null, before: null });
    const connection = client.readConnection(infoArtifact(), VARIABLES);
    expect(connection.pageInfo.endCursor).toBe('1');
    expect(connection.pageInfo.hasNextPage).toBe(false);
  });

  it('a page request with no next page is a no-op', async () => {
    const { cache: last, client: lastClient } = seeded();
    // the current page is the last one: `hasNextPage` is false
    last.write({
      selection: { fields: { moves: pageField(PAGE_1) } },
      parent: SPECIES,
      data: { moves: movesPayload('0', { hasNextPage: false, hasPreviousPage: false }) },
      variables: {},
    });

    await cursorHandlers(infoArtifact(), lastClient).loadNextPage(VARIABLES);
    expect(lastClient.fetches).toHaveLength(0);
  });

  it('C5: a server whose endCursor repeats keeps being fetched', async () => {
    client.onFetchPage((_direction, variables) => {
      const after = typeof variables['after'] === 'string' ? variables['after'] : null;
      // the server always answers with the same endCursor and `hasNextPage: true`
      writePage(cache, after, { cursor: '0', hasNextPage: true, moveName: 'loop' });
    });
    const handlers = cursorHandlers(infoArtifact(), client);

    await handlers.loadNextPage(VARIABLES);
    await handlers.loadNextPage(VARIABLES);
    await handlers.loadNextPage(VARIABLES);

    expect(client.fetches).toHaveLength(3);
  });

  it('C5: `hasNextPage: true` with a null endCursor keeps being fetched', async () => {
    cache.write({
      selection: { fields: { moves: pageField(PAGE_1) } },
      parent: SPECIES,
      data: { moves: nullCursorPage() },
      variables: {},
    });
    client.onFetchPage(() => {
      cache.write({
        selection: { fields: { moves: pageField(PAGE_1) } },
        parent: SPECIES,
        data: { moves: nullCursorPage() },
        variables: {},
      });
    });
    const handlers = cursorHandlers(infoArtifact(), client);

    await handlers.loadNextPage(VARIABLES);
    await handlers.loadNextPage(VARIABLES);
    await handlers.loadNextPage(VARIABLES);

    expect(client.fetches).toHaveLength(3);
  });

  it('C5: `adoptPage` is false when the page variables address the current page', () => {
    expect(
      cache.adoptPage(infoArtifact(), VARIABLES, {
        direction: 'forward',
        pageVariables: { after: null },
      }),
    ).toBe(false);
    expect(client.fetches).toHaveLength(0);
  });

  it('the page snapshot is recorded under the page key and round-trips through serialize', async () => {
    client.onFetchPage(() => {
      writePage(cache, '0', { cursor: '1', hasNextPage: false });
    });
    await cursorHandlers(infoArtifact(), client).loadNextPage(VARIABLES);

    const key = cache.pageKey(infoArtifact(), VARIABLES) ?? '';
    expect(key).toBe('Info.species.moves|species(id: 1, delay: 500)');
    const page = cache.page(key);
    expect(page).not.toBeNull();
    expect(cache.pageMode(key)).toBe('SinglePage');
    expect(page?.complete).toBe(true);
    expect(page?.edges[0]?.cursor).toBe('1');

    const wire = cache.serialize();
    const restored = new Cache(CONFIG);
    restored.hydrate(wire);
    expect(restored.page(key)).toEqual(page);
    expect(restored.pageMode(key)).toBe('SinglePage');
  });

  it('an artifact without a refetch spec raises UnknownPaginationError (FLM4004)', () => {
    const handlers = cursorHandlers(infoArtifactWithoutRefetch(), client);
    expect(() => handlers.nextCursor(VARIABLES)).toThrow(UnknownPaginationError);
  });
});

describe('§6.8 — Infinite pagination appends through the cache', () => {
  it('a loadNextPage in Infinite mode fetches and merges with `append`', async () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({
      selection: {
        fields: {
          species: {
            ...speciesField(),
            selection: {
              ...speciesSelection,
              fields: { ...speciesSelection.fields, moves: infiniteMovesField() },
            },
          },
        },
      },
      data: infoPayload(),
      variables: VARIABLES,
    });
    const client = createFakeClient(cache);
    client.onFetchPage(() => {
      writeInfinitePage(cache, '1', { hasNextPage: false });
    });

    await cursorHandlers(infiniteArtifact(), client).loadNextPage(VARIABLES);

    expect(client.fetches).toHaveLength(1);
    const connection = client.readConnection(infiniteArtifact(), VARIABLES);
    expect(connection.edges).toHaveLength(2);
    expect(connection.edges.map((edge) => edge.cursor)).toEqual(['0', '1']);
    expect(connection.pageInfo.endCursor).toBe('1');
    expect(connection.complete).toBe(true);
  });
});

describe('§6.7/§6.4 — a synthesized edge has no cursor, and that is not partial data', () => {

  it('suppresses the missing cursor for a bare @paginate connection with no list name', () => {
    // `movesField()` carries `pagination` and **no** `list`: that is what a bare `@paginate`
    // compiles to. The counter has to key off the connection, not off the list registration
    // (`review-f5e`), or every locally inserted edge would make the read partial.
    const bare = movesField();
    expect(bare.list).toBeUndefined();
    expect(bare.pagination?.paginated).toBe(true);

    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = { fields: { moves: bare } };
    cache.write({ selection, data: pageWithoutCursor(), parent: SPECIES, variables: VARIABLES });

    const result = cache.read<{ readonly moves?: { readonly edges?: readonly Record<string, unknown>[] } }>({
      selection,
      parent: SPECIES,
      variables: VARIABLES,
      mask: false,
    });
    const edges = result.data?.moves?.edges ?? [];
    expect(edges).toHaveLength(1);
    expect(edges[0]?.['cursor']).toBeNull();
    expect(result.partial).toBe(false);
  });
});

/** One `moves` page whose edge carries no `cursor`: the shape a local insert leaves behind. */
function pageWithoutCursor(): Record<string, unknown> {
  return {
    moves: {
      __typename: 'SpeciesMoveConnection',
      edges: [
        {
          __typename: 'SpeciesMoveEdge',
          node: {
            __typename: 'SpeciesMove',
            learned_at: 1,
            method: 'level-up',
            move: { __typename: 'Move', name: 'tackle', power: 40 },
          },
        },
      ],
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: 'x',
        endCursor: 'x',
        hasNextPage: false,
        hasPreviousPage: false,
      },
    },
  };
}
