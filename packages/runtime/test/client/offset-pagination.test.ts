/**
 * Offset pagination end to end (§6.8, §7.3).
 *
 * The compiler binds `limit`/`offset` as page variables, records `pageSize` from `limit`, puts
 * `updates: ['append']` on the field itself and emits `refetch.method: "offset"`. The runtime's
 * `offsetHandlers` advance the window with `{ limit, offset }` and the append merges the page into
 * the same field record.
 */
import { describe, expect, it } from 'vitest';

import {
  countPage,
  createClient,
  createQueryLifecycle,
  offsetHandlers,
  type Artifact,
  type Client,
  type DocumentStore,
  type FieldSpec,
  type InputObject,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { createMockTransport, requestsFor, type MockTransport } from '../helpers/mockTransport.js';

const KEYS = { Move: ['name'] } as const;
const DEFAULT_KEYS = ['id'] as const;

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const movesField: FieldSpec = {
  type: 'Move',
  modifiers: '[Move!]!',
  // what the compiler writes for `moves(limit: $limit, offset: 0) @paginate`: the page arguments
  // the document wrote are kept, so every page lands under one key
  keyRaw: 'moves(limit: $limit, offset: 0)::paginated',
  visible: true,
  updates: ['append'],
  pagination: {
    path: ['species', 'moves'],
    method: 'offset',
    mode: 'Infinite',
    pageSize: 2,
    embedded: false,
    targetType: 'Species',
    paginated: true,
    direction: 'forward',
    supportsForward: true,
    supportsBackward: false,
  },
  selection: {
    fields: {
      __typename: TYPENAME,
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    },
  },
};

const selection: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species!',
      keyRaw: 'species(id: 1)',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          moves: movesField,
        },
      },
    },
  },
};

const input: InputObject = {
  fields: { limit: 'Int', offset: 'Int' },
  types: {},
  defaults: { limit: 2, offset: 0 },
  runtimeScalars: {},
};

/** The artifact the compiler emits for `query Paged($limit: Int = 2, $offset: Int = 0)`. */
export const PAGED: Artifact<'query', PagedData> = {
  name: 'Paged',
  kind: 'query',
  hash: 'paged-hash',
  raw: 'query Paged($limit: Int = 2, $offset: Int = 0) {\n    species(id: 1) {\n        moves(limit: $limit, offset: $offset) {\n            name\n        }\n    }\n}\n',
  rootType: 'Query',
  selection,
  input,
  stripVariables: [],
  pluginData: {},
  policy: 'NetworkOnly',
  refetch: {
    path: ['species', 'moves'],
    method: 'offset',
    mode: 'Infinite',
    pageSize: 2,
    embedded: false,
    targetType: 'Species',
    paginated: true,
    direction: 'forward',
  },
};

export interface PagedData {
  readonly species: {
    readonly id: string;
    readonly moves: readonly { readonly name: string }[];
  } | null;
}

/** Four moves; a request for `offset: n` answers with the next two. */
export const MOVES = ['tackle', 'growl', 'ember', 'flamethrower'];

interface Runtime {
  readonly client: Client;
  readonly mock: MockTransport;
}

function runtime(): Runtime {
  const mock = createMockTransport();
  mock.respond('Paged', (request) => {
    const offset =
      typeof request.variables['offset'] === 'number' ? request.variables['offset'] : 0;
    const limit = typeof request.variables['limit'] === 'number' ? request.variables['limit'] : 2;
    return {
      data: {
        species: {
          __typename: 'Species',
          id: '1',
          moves: MOVES.slice(offset, offset + limit).map((name) => ({ __typename: 'Move', name })),
        },
      },
    };
  });
  const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  return { client, mock };
}

/** A loaded store for `Paged` with its cache subscription installed. */
async function loaded(): Promise<Runtime & { store: DocumentStore<PagedData> }> {
  const { client, mock } = runtime();
  const store = client.observe<PagedData>({ artifact: PAGED, variables: { limit: 2 } });
  store.subscribe(() => {});
  await store.send({ variables: { limit: 2 } });
  return { client, mock, store };
}

describe('offset pagination', () => {
  it('advances the window with limit/offset and appends the page to the same field', async () => {
    const { client, mock, store } = await loaded();
    expect(requestsFor(mock, 'Paged')).toHaveLength(1);
    expect(store.state.data?.species?.moves.map((move) => move.name)).toEqual(['tackle', 'growl']);

    const pages = offsetHandlers(PAGED, client);
    // the first offset is the length of what is already loaded
    expect(pages.offset({ limit: 2 })).toBe(2);
    expect(countPage(client.cache, PAGED, { limit: 2 })).toBe(2);

    await pages.loadNextPage({ limit: 2 });

    const requests = requestsFor(mock, 'Paged');
    expect(requests).toHaveLength(2);
    // the page request carries the document's own variables plus the advanced offset
    expect(requests[1]?.variables).toEqual({ limit: 2, offset: 2 });
    // the page merged into the one `::paginated` field record: all four moves, in order
    expect(store.state.data?.species?.moves.map((move) => move.name)).toEqual(MOVES);
    // a second click advances again rather than re-requesting the same window
    await pages.loadNextPage({ limit: 2 });
    expect(requestsFor(mock, 'Paged')[2]?.variables).toEqual({ limit: 2, offset: 4 });
  });

  it('appends into the field the cursor page would have replaced', async () => {
    const { client, store } = await loaded();
    const pages = offsetHandlers(PAGED, client);
    await pages.loadNextPage({ limit: 2 });
    // the field carries `updates: ['append']`, so the second page merged instead of replacing the
    // first (a cursor connection's `edges` is the merge target, an offset list's field is its own)
    expect(store.state.data?.species?.moves).toHaveLength(4);
  });

  it('throws the pagination error for an artifact with no @paginate field', () => {
    const { client } = runtime();
    const { refetch, ...rest } = PAGED;
    void refetch;
    const pages = offsetHandlers(rest, client);
    expect(() => pages.offset({})).toThrow(/has no @paginate field/);
  });
});

// ---------------------------------------------------------------------------
// The merge direction `fetchPage` passes (§6.8, `review-f5b`/`review-f5c`)
// ---------------------------------------------------------------------------

/**
 * The `SinglePage` offset artifact: the field carries **no** `updates`, because a SinglePage page
 * replaces its window instead of merging into it (Houdini emits no direction there).
 */
const PAGED_SINGLE: Artifact<'query', PagedData> = {
  ...PAGED,
  name: 'PagedSingle',
  raw: 'query PagedSingle($limit: Int = 2, $offset: Int = 0) {\n    species(id: 1) {\n        moves(limit: $limit, offset: $offset) {\n            name\n        }\n    }\n}\n',
  selection: {
    fields: {
      species: {
        ...selection.fields!['species']!,
        selection: {
          fields: {
            ...selection.fields!['species']!.selection!.fields,
            moves: (({ updates: _updates, ...rest }) => rest)(movesField),
          },
        },
      },
    },
  },
  refetch: { ...PAGED.refetch!, mode: 'SinglePage' },
};

/** One page send: the options `fetchPage` handed to the lifecycle. */
interface Send {
  readonly sendOptions?: {
    readonly cacheParams?: {
      readonly applyUpdates?: readonly ('append' | 'prepend')[];
    };
  };
}

/** Builds a client whose lifecycle records what each page request asked the writer to merge. */
function recording(): { client: Client; mock: MockTransport; sends: Send[] } {
  const sends: Send[] = [];
  const mock = createMockTransport();
  const answer = (request: { readonly variables: Variables }): { readonly data: Readonly<Record<string, unknown>> } => {
    const offset =
      typeof request.variables['offset'] === 'number' ? request.variables['offset'] : 0;
    const limit = typeof request.variables['limit'] === 'number' ? request.variables['limit'] : 2;
    return {
      data: {
        species: {
          __typename: 'Species',
          id: '1',
          moves: MOVES.slice(offset, offset + limit).map((name) => ({ __typename: 'Move', name })),
        },
      },
    };
  };
  mock.respond('Paged', answer);
  mock.respond('PagedSingle', answer);
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
    lifecycle: (options) => {
      const base = createQueryLifecycle(options);
      const original = base.fetch.bind(base);
      return Object.assign(base, {
        fetch: (variables: Variables, init?: Parameters<typeof original>[1]) => {
          sends.push(
            init?.sendOptions === undefined ? {} : { sendOptions: init.sendOptions },
          );
          return original(variables, init);
        },
      });
    },
  });
  return { client, mock, sends };
}

describe('the page merge direction (§6.8)', () => {
  it('passes no updates for an offset page in SinglePage mode', async () => {
    const { client, sends } = recording();
    await client.fetchNextPage(PAGED_SINGLE, { limit: 2, offset: 0 });
    expect(sends).toHaveLength(1);
    // a SinglePage offset page is the page's own record: there is nothing to merge into
    expect(sends[0]?.sendOptions?.cacheParams?.applyUpdates).toBeUndefined();
  });

  it('appends for an offset page even when the request asks for the previous one', async () => {
    const { client, sends } = recording();
    await client.fetchPreviousPage(PAGED, { limit: 2, offset: 2 });
    expect(sends).toHaveLength(1);
    // `offset` pages are windows of one array, so the direction the caller asked for never turns
    // the merge around: dropping this branch passes `prepend` and the page lands at the head
    expect(sends[0]?.sendOptions?.cacheParams?.applyUpdates).toEqual(['append']);
  });
});
