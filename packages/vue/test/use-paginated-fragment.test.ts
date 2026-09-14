/**
 * `usePaginatedFragment` against the **real** `Client` (§6.8, §8.3, §8.4).
 *
 * Fragment-level pagination has three parts the compiler does not emit yet, so this suite builds
 * them by hand: the fragment artifact (which owns the `@paginate` field and carries the companion
 * on `paginationArtifact`), the companion query the compiler will generate
 * (`<FragmentName>_Pagination_Query`), and the masked parent value a child is handed. Everything
 * else is the real stack: `createClient`, a recording transport, the cache's page write and
 * `useFragment`'s own subscription.
 *
 * The suite pins the page input the Vue layer builds (`{ id, first, after, last, before }` for a
 * cursor fragment, `{ id, limit, offset }` for an offset list), the arrow gates, and the two
 * no-ops: a fragment with no companion, and a `@loading` frame.
 *
 * `startCursor`/`endCursor` are **visible** in the connection selection here: a fragment's
 * connection is embedded in its owner record, so `extractPageInfo` over the fragment's own read is
 * the only route to the cursors (`useQuery` reads them from the unmasked `readConnection` instead).
 */
import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import {
  PendingValue,
  createClient,
  markLoadingFrame,
  type Artifact,
  type Client,
  type FieldSpec,
  type FragmentReference,
  type LoadingType,
  type RefetchSpec,
  type SubscriptionSelection,
  type TransportRequest,
  type Variables,
} from '@flamme/runtime';

import { FlammePlugin, usePaginatedFragment, type PaginatedFragmentHandle } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';

/* ------------------------------------------------------------------------------- the fixture */

const KEYS: Readonly<Record<string, readonly string[]>> = { Species: ['id'], Friend: ['id'] };
const DEFAULT_KEYS: readonly string[] = ['id'];
const SPECIES_ID = '1';
const PAGE_SIZE = 10;
const FIRST_CURSOR = 'cursor-1';
const COMPANION_NAME = 'FriendList_Pagination_Query';
const CONNECTION_KEY = 'friends(first: 10)::paginated';
const LIST_KEY = 'friends(limit: $limit, offset: 0)::paginated';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

/** A scalar field with the modifiers overridable (the cursors are nullable, the booleans are not). */
function scalar(type: string, keyRaw: string, extra: Partial<FieldSpec> = {}): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true, ...extra };
}

/** One edge of the fixture's `Friends` connection. */
function edge(cursor: string, id: string, name: string): Record<string, unknown> {
  return { __typename: 'FriendEdge', cursor, node: { __typename: 'Friend', id, name } };
}

/** The `friends` connection as the compiler writes it for `@paginate(mode: Infinite)`. */
const connectionSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    edges: {
      type: 'FriendEdge',
      modifiers: '[FriendEdge!]!',
      keyRaw: 'edges',
      visible: true,
      // Infinite pagination merges the next page into the same record (the compiler's `updates_for`)
      updates: ['append'],
      selection: {
        fields: {
          __typename: TYPENAME,
          cursor: scalar('String', 'cursor', { modifiers: 'String', nullable: true }),
          node: {
            type: 'Friend',
            modifiers: 'Friend!',
            keyRaw: 'node',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: scalar('ID', 'id'),
                name: scalar('String', 'name'),
              },
            },
          },
        },
      },
    },
    pageInfo: {
      type: 'PageInfo',
      modifiers: 'PageInfo!',
      keyRaw: 'pageInfo',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          startCursor: scalar('String', 'startCursor', {
            modifiers: 'String',
            nullable: true,
            updates: ['prepend'],
          }),
          endCursor: scalar('String', 'endCursor', {
            modifiers: 'String',
            nullable: true,
            updates: ['append'],
          }),
          hasNextPage: scalar('Boolean', 'hasNextPage', { updates: ['append'] }),
          hasPreviousPage: scalar('Boolean', 'hasPreviousPage', { updates: ['prepend'] }),
        },
      },
    },
  },
};

/**
 * The artifact-level `refetch` the compiler derives from the single `@paginate` field (§7.3).
 *
 * `targetType` is the **owner** type in every copy of the field, the companion's included:
 * `fetchFragmentPage` reads the owner's key fields through it (`keyFieldsForType`), which is where
 * the request's `$id` comes from.
 */
function refetchSpec(options: {
  readonly path: readonly string[];
  readonly embedded: boolean;
  readonly method: 'cursor' | 'offset';
}): RefetchSpec {
  return {
    path: options.path,
    method: options.method,
    // Infinite is what makes the pages merge into one record and the request `NetworkOnly`
    mode: 'Infinite',
    pageSize: PAGE_SIZE,
    embedded: options.embedded,
    targetType: 'Species',
    paginated: true,
    direction: options.method === 'offset' ? 'forward' : 'both',
  };
}

/** The cursor connection field, in the three places the artifact writes it. */
function connectionField(options: {
  readonly visible: boolean;
  readonly embedded: boolean;
}): FieldSpec {
  const path = options.embedded ? ['friends'] : ['species', 'friends'];
  return {
    type: 'FriendConnection',
    modifiers: 'FriendConnection!',
    keyRaw: CONNECTION_KEY,
    visible: options.visible,
    pagination: {
      path,
      method: 'cursor',
      mode: 'Infinite',
      pageSize: PAGE_SIZE,
      embedded: options.embedded,
      targetType: 'Species',
      paginated: true,
      direction: 'both',
      supportsForward: true,
      supportsBackward: true,
    },
    selection: connectionSelection,
  };
}

/** The offset list field (`@paginate` on a plain list): `updates` sits on the field itself. */
function listField(options: { readonly visible: boolean; readonly embedded: boolean }): FieldSpec {
  return {
    type: 'Friend',
    modifiers: '[Friend!]!',
    keyRaw: LIST_KEY,
    visible: options.visible,
    updates: ['append'],
    pagination: {
      path: options.embedded ? ['friends'] : ['species', 'friends'],
      method: 'offset',
      mode: 'Infinite',
      pageSize: PAGE_SIZE,
      embedded: options.embedded,
      targetType: 'Species',
      paginated: true,
      direction: 'forward',
      supportsForward: true,
      supportsBackward: false,
    },
    selection: {
      fields: { __typename: TYPENAME, id: scalar('ID', 'id'), name: scalar('String', 'name') },
    },
  };
}

/** `species(id: $id) { … }`, the one root field every fixture document shares. */
function speciesField(friends: FieldSpec, spread: boolean): FieldSpec {
  return {
    type: 'Species',
    modifiers: 'Species',
    keyRaw: 'species(id: $id)',
    nullable: true,
    visible: true,
    selection: {
      fields: {
        __typename: TYPENAME,
        id: scalar('ID', 'id'),
        name: scalar('String', 'name'),
        friends,
      },
      ...(spread ? { fragments: { FriendList: { arguments: {} } } } : {}),
    },
  };
}

/** The owner document: it fetches page one and carries the `...FriendList` spread. */
function panelArtifact(friends: FieldSpec): Artifact<'query', PanelData> {
  return {
    name: 'SpeciesPanel',
    kind: 'query',
    hash: 'species-panel-hash',
    raw: 'query SpeciesPanel($id: ID!) { species(id: $id) { id name ...FriendList } }',
    rootType: 'Query',
    selection: { fields: { species: speciesField(friends, true) } },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    input: { fields: { id: 'ID!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

/** `fragment FriendList on Species` over the cursor connection, with its companion document. */
function fragmentArtifact(
  companion: Artifact<'query'>,
): Artifact<'fragment', FriendList$data, unknown, FriendList$key> {
  return {
    name: 'FriendList',
    kind: 'fragment',
    hash: 'friend-list-hash',
    raw:
      'fragment FriendList on Species { id name friends(first: 10) ' +
      '{ edges { cursor node { id name } } pageInfo { startCursor endCursor hasNextPage hasPreviousPage } } }',
    rootType: 'Species',
    selection: {
      fields: {
        __typename: TYPENAME,
        id: scalar('ID', 'id'),
        name: scalar('String', 'name'),
        friends: connectionField({ visible: true, embedded: true }),
      },
    },
    stripVariables: [],
    pluginData: {},
    refetch: refetchSpec({ path: ['friends'], embedded: true, method: 'cursor' }),
    paginationArtifact: companion,
  };
}

/** The same fragment over an offset list. */
function offsetFragmentArtifact(
  companion: Artifact<'query'>,
): Artifact<'fragment', FriendList$data, unknown, FriendList$key> {
  return {
    name: 'FriendList',
    kind: 'fragment',
    hash: 'friend-list-offset-hash',
    raw: 'fragment FriendList on Species { id name friends(limit: 10, offset: 0) { id name } }',
    rootType: 'Species',
    selection: {
      fields: {
        __typename: TYPENAME,
        id: scalar('ID', 'id'),
        name: scalar('String', 'name'),
        friends: listField({ visible: true, embedded: true }),
      },
    },
    stripVariables: [],
    pluginData: {},
    refetch: refetchSpec({ path: ['friends'], embedded: true, method: 'offset' }),
    paginationArtifact: companion,
  };
}

/** An older generated module: no `@paginate`, so no `refetch` and no companion. */
function plainFragmentArtifact(): Artifact<'fragment', FriendList$data, unknown, FriendList$key> {
  return {
    name: 'FriendList',
    kind: 'fragment',
    hash: 'friend-list-plain-hash',
    raw: 'fragment FriendList on Species { id name }',
    rootType: 'Species',
    selection: {
      fields: { __typename: TYPENAME, id: scalar('ID', 'id'), name: scalar('String', 'name') },
    },
    stripVariables: [],
    pluginData: {},
  };
}

/** `query FriendList_Pagination_Query($id, $first, $after, $last, $before) { … }`. */
function companionArtifact(): Artifact<'query'> {
  return {
    name: COMPANION_NAME,
    kind: 'query',
    hash: 'friend-list-pagination-hash',
    raw:
      'query FriendList_Pagination_Query($id: ID!, $first: Int, $after: String, $last: Int, $before: String) ' +
      '{ species(id: $id) { friends(first: $first, after: $after, last: $last, before: $before) ' +
      '{ edges { cursor node { id name } } pageInfo { startCursor endCursor hasNextPage hasPreviousPage } } } }',
    rootType: 'Query',
    selection: {
      fields: { species: speciesField(connectionField({ visible: true, embedded: false }), false) },
    },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    input: {
      fields: { id: 'ID!', first: 'Int', after: 'String', last: 'Int', before: 'String' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    refetch: refetchSpec({ path: ['species', 'friends'], embedded: false, method: 'cursor' }),
  };
}

/** The offset companion: the same page path, `limit`/`offset` instead of cursors. */
function offsetCompanionArtifact(): Artifact<'query'> {
  return {
    name: COMPANION_NAME,
    kind: 'query',
    hash: 'friend-list-offset-pagination-hash',
    raw:
      'query FriendList_Pagination_Query($id: ID!, $limit: Int, $offset: Int) ' +
      '{ species(id: $id) { friends(limit: $limit, offset: $offset) { id name } } }',
    rootType: 'Query',
    selection: {
      fields: { species: speciesField(listField({ visible: true, embedded: false }), false) },
    },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    input: {
      fields: { id: 'ID!', limit: 'Int', offset: 'Int' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    refetch: refetchSpec({ path: ['species', 'friends'], embedded: false, method: 'offset' }),
  };
}

/* ----------------------------------------------------------------------- the data and types */

interface FriendData {
  readonly __typename?: string;
  readonly id?: string;
  readonly name?: string;
}

interface EdgeData {
  readonly __typename?: string;
  readonly cursor?: string | null;
  readonly node?: FriendData;
}

interface ConnectionData {
  readonly __typename?: string;
  readonly edges?: readonly EdgeData[];
  readonly pageInfo?: {
    readonly startCursor?: string | null;
    readonly endCursor?: string | null;
    readonly hasNextPage?: boolean;
    readonly hasPreviousPage?: boolean;
  };
}

/** The fragment's own view (`$data`, §8.9): `friends` is a connection or the offset list. */
interface FriendList$data {
  readonly __typename?: string;
  readonly id?: string;
  readonly name?: LoadingType | string;
  readonly friends?: ConnectionData | readonly FriendData[] | null;
}

/** The masked marker a parent carries to hand `FriendList` to a child (`$key`, §8.9). */
type FriendList$key = { readonly ' $fragments': { readonly FriendList: FragmentReference } };

/** The owner document's masked result. */
interface PanelData {
  readonly species: FriendList$key | null;
}

/** One page of the owner document. */
function ownerPayload(options: {
  readonly edges: readonly Record<string, unknown>[];
  readonly startCursor?: string | null;
  readonly endCursor?: string | null;
  readonly hasNextPage?: boolean;
  readonly hasPreviousPage?: boolean;
}): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: SPECIES_ID,
      name: 'Bulbasaur',
      friends: {
        __typename: 'FriendConnection',
        edges: options.edges,
        pageInfo: {
          __typename: 'PageInfo',
          startCursor: options.startCursor === undefined ? FIRST_CURSOR : options.startCursor,
          endCursor: options.endCursor === undefined ? FIRST_CURSOR : options.endCursor,
          hasNextPage: options.hasNextPage ?? true,
          hasPreviousPage: options.hasPreviousPage ?? false,
        },
      },
    },
  };
}

/** Page one: one edge and a cursor to page two. */
function firstPage(
  options: { readonly endCursor?: string | null; readonly hasPreviousPage?: boolean } = {},
): Record<string, unknown> {
  return ownerPayload({
    edges: [edge(FIRST_CURSOR, '1', 'Pikachu')],
    ...(options.endCursor === undefined ? {} : { endCursor: options.endCursor }),
    ...(options.hasPreviousPage === undefined ? {} : { hasPreviousPage: options.hasPreviousPage }),
  });
}

/** Page two: the edge `after: 'cursor-1'` returns, and no further page. */
function secondPage(): Record<string, unknown> {
  return ownerPayload({
    edges: [edge('cursor-2', '2', 'Charmander')],
    startCursor: 'cursor-2',
    endCursor: 'cursor-2',
    hasNextPage: false,
    hasPreviousPage: true,
  });
}

/** The page `before: 'cursor-1'` returns. */
function previousPage(): Record<string, unknown> {
  return ownerPayload({
    edges: [edge('cursor-0', '0', 'Bulbasaur')],
    startCursor: 'cursor-0',
    endCursor: 'cursor-0',
    hasNextPage: true,
    hasPreviousPage: false,
  });
}

/** The offset owner page: a plain list of two friends, so the next window starts at 2. */
function offsetOwnerPayload(): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: SPECIES_ID,
      name: 'Bulbasaur',
      friends: [
        { __typename: 'Friend', id: '1', name: 'Pikachu' },
        { __typename: 'Friend', id: '2', name: 'Charmander' },
      ],
    },
  };
}

/* ------------------------------------------------------------------------------- the harness */

interface RecordedRequest {
  readonly name: string;
  readonly query: string;
  readonly variables: Variables;
}

interface Harness {
  readonly handle: () => PaginatedFragmentHandle<FriendList$data>;
  readonly unmount: () => void;
}

/** Eight macrotask + `nextTick` rounds: enough for the transport, the pipeline and the cache flush. */
const settle = async (): Promise<void> => {
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await nextTick();
    }),
  );
};

/** A real client whose transport records every request and answers from `respond`. */
function recordingClient(respond: (request: TransportRequest) => Record<string, unknown>): {
  readonly client: Client;
  readonly requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const client = createClient({
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
    fetch: (request: TransportRequest) => {
      requests.push({
        name: request.operationName,
        query: request.query,
        variables: { ...request.variables },
      });
      return Promise.resolve({ data: respond(request) });
    },
  });
  return { client, requests };
}

/** Loads the owner document's first page through the real pipeline, as the app's query does. */
async function seedOwner(client: Client, artifact: Artifact<'query', PanelData>): Promise<void> {
  const store = client.observe<PanelData>({ artifact, variables: { id: SPECIES_ID } });
  store.subscribe(() => undefined);
  await store.send({ variables: { id: SPECIES_ID } });
}

/** The masked parent value a child is handed: `readQuery`'s species object, marker included. */
function ownerReference(client: Client, artifact: Artifact<'query', PanelData>): FriendList$key {
  const species = client.readQuery<PanelData>(artifact, { id: SPECIES_ID }).data?.species;
  if (species === null || species === undefined) {
    throw new Error('the owner document was not loaded');
  }
  return species;
}

/** Mounts a component whose only job is to hold one `usePaginatedFragment` handle. */
function mountFragment(
  client: Client,
  artifact: Artifact<'fragment', FriendList$data, unknown, FriendList$key>,
  reference: FriendList$key | null,
  options?: { readonly enabled: boolean },
): Harness {
  let handle: PaginatedFragmentHandle<FriendList$data> | undefined;
  const App = defineComponent({
    setup() {
      handle = usePaginatedFragment(reference, artifact, options);
      return () => h('div');
    },
  });
  const app = createApp(App);
  app.use(FlammePlugin, { client });
  app.mount(document.createElement('div'));
  return {
    handle: () => {
      if (handle === undefined) {
        throw new Error('setup did not run');
      }
      return handle;
    },
    unmount: () => app.unmount(),
  };
}

/** The `@loading` frame a parent hands a child while the fragment's fields are in flight (§8.7). */
function pendingFrame(reference: FriendList$key): FriendList$key {
  // the marker survives the frame, which is what keeps the child's read (and its reference) alive;
  // one placeholder is all the frame predicate needs
  return markLoadingFrame({ ...reference, name: PendingValue });
}

/** `true` for the offset branch: the fragment's `friends` is a plain list, not the connection. */
function isList(friends: ConnectionData | readonly FriendData[]): friends is readonly FriendData[] {
  return Array.isArray(friends);
}

/** The node ids the component would render, connection-shaped only. */
function edgeIds(handle: PaginatedFragmentHandle<FriendList$data>): readonly string[] {
  const friends = handle.data.value?.friends;
  if (friends === null || friends === undefined || isList(friends)) {
    return [];
  }
  return (friends.edges ?? []).map((entry) => entry.node?.id ?? '');
}

/* ---------------------------------------------------------------------------------- the tests */

describe('usePaginatedFragment against the real Client', () => {
  it('sends one companion request for the next page and the fragment read gains both pages', async () => {
    const companion = companionArtifact();
    const { client, requests } = recordingClient((request) =>
      request.operationName === COMPANION_NAME ? secondPage() : firstPage(),
    );
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(
      client,
      fragmentArtifact(companion),
      ownerReference(client, panel),
    );
    await nextTick();

    expect(edgeIds(harness.handle())).toEqual(['1']);
    expect(harness.handle().pageInfo.value?.hasNextPage).toBe(true);
    expect(harness.handle().hasNextPage.value).toBe(true);

    await harness.handle().loadNextPage();
    await settle();

    // exactly one request, and it is the companion document with the fragment's own variable plus
    // the forward cursor input (§6.8)
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      name: COMPANION_NAME,
      query: companion.raw,
      variables: {
        id: SPECIES_ID,
        first: PAGE_SIZE,
        after: FIRST_CURSOR,
        last: null,
        before: null,
      },
    });
    expect(edgeIds(harness.handle())).toEqual(['1', '2']);
    expect(harness.handle().pageInfo.value?.endCursor).toBe('cursor-2');
    expect(harness.handle().hasNextPage.value).toBe(false);
    expect(harness.handle().loadingNextPage.value).toBe(false);

    // the end arrow is disabled at the end of the connection: another click sends nothing
    await harness.handle().loadNextPage();
    await settle();
    expect(requests).toHaveLength(2);
    harness.unmount();
  });

  it('performs no request when hasNextPage comes with a null end cursor', async () => {
    const { client, requests } = recordingClient(() => firstPage({ endCursor: null }));
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(
      client,
      fragmentArtifact(companionArtifact()),
      ownerReference(client, panel),
    );
    await nextTick();

    // the arrow reports what pagination can do: there is no cursor to build a next request from
    expect(harness.handle().pageInfo.value?.hasNextPage).toBe(false);
    expect(harness.handle().hasNextPage.value).toBe(false);

    await harness.handle().loadNextPage();
    await settle();

    expect(requests).toHaveLength(1);
    harness.unmount();
  });

  it('performs no request while the reference is a @loading frame', async () => {
    const { client, requests } = recordingClient(() => firstPage());
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const reference = ownerReference(client, panel);
    const harness = mountFragment(
      client,
      fragmentArtifact(companionArtifact()),
      pendingFrame(reference),
    );
    await nextTick();

    // the frame still holds the stored connection, so the arrow *is* live: the frame gate is what
    // suppresses the request, not a dead arrow
    expect(harness.handle().pending.value).toBe(true);
    expect(harness.handle().hasNextPage.value).toBe(true);

    await harness.handle().loadNextPage();
    await settle();

    expect(requests).toHaveLength(1);
    harness.unmount();
  });

  it('performs no request for a null reference', async () => {
    const { client, requests } = recordingClient(() => firstPage());
    await seedOwner(client, panelArtifact(connectionField({ visible: false, embedded: false })));
    const harness = mountFragment(client, fragmentArtifact(companionArtifact()), null);
    await nextTick();

    expect(harness.handle().data.value).toBeNull();
    await harness.handle().loadNextPage();
    await settle();

    expect(requests).toHaveLength(1);
    harness.unmount();
  });

  it('sends last/before for the previous page', async () => {
    const { client, requests } = recordingClient((request) =>
      request.operationName === COMPANION_NAME
        ? previousPage()
        : firstPage({ hasPreviousPage: true }),
    );
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(
      client,
      fragmentArtifact(companionArtifact()),
      ownerReference(client, panel),
    );
    await nextTick();

    expect(harness.handle().hasPreviousPage?.value).toBe(true);
    await harness.handle().loadPreviousPage?.();
    await settle();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.variables).toEqual({
      id: SPECIES_ID,
      first: null,
      after: null,
      last: PAGE_SIZE,
      before: FIRST_CURSOR,
    });
    expect(harness.handle().loadingPreviousPage?.value).toBe(false);
    harness.unmount();
  });

  it('pages an offset list with limit and offset and exposes no cursor surface', async () => {
    const companion = offsetCompanionArtifact();
    const { client, requests } = recordingClient((request) =>
      request.operationName === COMPANION_NAME
        ? {
            species: {
              __typename: 'Species',
              id: SPECIES_ID,
              friends: [{ __typename: 'Friend', id: '3', name: 'Squirtle' }],
            },
          }
        : offsetOwnerPayload(),
    );
    const panel = panelArtifact(listField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(
      client,
      offsetFragmentArtifact(companion),
      ownerReference(client, panel),
    );
    await nextTick();

    // an offset list has no cursors and no pageInfo (Houdini's offset handles have neither)
    expect(harness.handle().pageInfo.value).toBeNull();
    expect(harness.handle().hasNextPage.value).toBe(false);
    expect('loadPreviousPage' in harness.handle()).toBe(false);
    expect('loadingPreviousPage' in harness.handle()).toBe(false);

    await harness.handle().loadNextPage();
    await settle();

    // the window starts at the two entries the fragment's own read already holds
    expect(requests).toHaveLength(2);
    expect(requests[1]?.variables).toEqual({ id: SPECIES_ID, offset: 2, limit: PAGE_SIZE });
    harness.unmount();
  });

  it('warns once and no-ops when the fragment has no pagination artifact', async () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, requests } = recordingClient(() => firstPage());
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(client, plainFragmentArtifact(), ownerReference(client, panel));
    await nextTick();

    expect(harness.handle().pageInfo.value).toBeNull();
    expect(harness.handle().hasNextPage.value).toBe(false);

    await harness.handle().loadNextPage();
    await harness.handle().loadPreviousPage?.();
    await settle();

    expect(requests).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/no pagination artifact.*FriendList_Pagination_Query/);
    warn.mockRestore();
    harness.unmount();
  });

  it('keeps the page methods inert while enabled is false', async () => {
    const { client, requests } = recordingClient(() => firstPage());
    const panel = panelArtifact(connectionField({ visible: false, embedded: false }));
    await seedOwner(client, panel);
    const harness = mountFragment(
      client,
      fragmentArtifact(companionArtifact()),
      ownerReference(client, panel),
      {
        enabled: false,
      },
    );
    await nextTick();

    expect(harness.handle().hasNextPage.value).toBe(true);
    await harness.handle().loadNextPage();
    await settle();

    expect(requests).toHaveLength(1);
    harness.unmount();
  });
});
