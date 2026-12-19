/**
 * Proof: the second page of a paginated fragment appears in the same masked read the child already
 * made.
 *
 * The fragment under test is `apps/docs/fixtures/proof-project/src/UserFriends.gql`, compiled by the
 * real compiler: a fragment on `User` whose `friends` connection carries `@paginate(name:)`. Its module
 * imports the companion query the compiler generated (`UserFriends_Pagination_Query`), and that is what
 * the check sends a page request through.
 *
 * The check mounts the real thing: an ordinary component whose setup calls `usePaginatedFragment` with
 * the reference the **parent** document (`Viewer`) read. It then measures the three facts the claim
 * stands on:
 *
 *   1. the child's masked read starts with the parent's page and no page request has been sent;
 *   2. `loadNextPage()` sends the companion document, rooted at the owner record (`node(id: $id)`),
 *      with the cursor the fragment's own `pageInfo` reported, and `loadingNextPage` is true while the
 *      request is in flight;
 *   3. the page merges into the record the fragment reads, so the *same* masked read now holds both
 *      pages, with no second read and no refetch of the parent document.
 *
 * The transport is the server: it answers the parent document's first page and the companion's second
 * page, and records every request. In CI the check also recompiles the fixture project and compares it
 * with the modules the browser drove, so the claim rests on the compiler's current output.
 */

import {
  FLAMME_KEY,
  usePaginatedFragment,
  type PaginatedFragmentHandle,
} from '@flamme-graphql/vue';
import type { ArtifactData, ArtifactKey, Client, PageInfo } from '@flamme-graphql/runtime';
import { createApp, h, watch } from 'vue';

import {
  FixtureUserFriends,
  FixtureUserFriendsPagination,
  FixtureViewer,
  fixtureConnection,
  fixtureEdge,
  fixtureTransport,
  fixtureUser,
} from '../proof-project.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The reference type the fragment's own `$key` names. */
type FriendsKey = ArtifactKey<typeof FixtureUserFriends>;

/** The fragment's own masked view, which is what the handle holds. */
type FriendsData = ArtifactData<typeof FixtureUserFriends>;

/** What the mounted child reported at one instant. */
interface ChildView {
  readonly names: readonly string[];
  readonly pageInfo: PageInfo | null;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
  readonly loadingNextPage: boolean;
  readonly partial: boolean;
}

/** Reads one instant of the handle: the child's own masked data and its page surface. */
function viewOf(handle: PaginatedFragmentHandle<FriendsData>): ChildView {
  const names = (handle.data.value?.friends.edges ?? []).map((edge) => edge.node.name);
  const info = handle.pageInfo.value;
  return {
    names,
    pageInfo: info,
    hasNextPage: handle.hasNextPage.value,
    hasPreviousPage: handle.hasPreviousPage?.value ?? false,
    loadingNextPage: handle.loadingNextPage.value,
    partial: handle.partial.value,
  };
}

/**
 * The handle a mounted probe built. The component writes it during `setup` and the check reads it
 * afterwards, so the two live in one object: `peek()` answers the declared union, and the check's own
 * null check narrows it once.
 */
class MountedHandle {
  #handle: PaginatedFragmentHandle<FriendsData> | null = null;

  set(handle: PaginatedFragmentHandle<FriendsData>): void {
    this.#handle = handle;
  }

  /** The handle, or `null` when the component has not mounted (or did not mount one). */
  peek(): PaginatedFragmentHandle<FriendsData> | null {
    return this.#handle;
  }
}

/** Mounts a component that calls `usePaginatedFragment`, and hands back the handle it built. */
function mountChild(
  client: Client,
  value: FriendsKey,
): {
  readonly handle: MountedHandle;
  readonly views: readonly ChildView[];
  unmount(): void;
} {
  const views: ChildView[] = [];
  const mounted = new MountedHandle();
  const host = document.createElement('div');
  const app = createApp({
    setup() {
      const child = usePaginatedFragment(() => value, FixtureUserFriends);
      mounted.set(child);
      watch(
        child.data,
        () => {
          views.push(viewOf(child));
        },
        { immediate: true, flush: 'sync' },
      );
      return () => h('span', { 'data-testid': 'paginated-probe' });
    },
  });
  app.provide(FLAMME_KEY, client);
  app.mount(host);
  return {
    handle: mounted,
    views,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

export const fragmentPageJoinsTheRead: ProofCheck = async (host): Promise<ProofOutcome> => {
  if (host.environment === 'ci') {
    const { fixtureMatchesCompiler } = await import(/* @vite-ignore */ './proof-project-node.js');
    const fresh = await fixtureMatchesCompiler();
    if (!fresh.ok) {
      return { ok: false, observed: `the compiled fixture is stale: ${fresh.observed}` };
    }
  }

  /**
   * The page request is held open, so `loadingNextPage` is measurable while it is in flight. The gate
   * is an object with a method because the promise's resolver is assigned inside the executor, which a
   * `let` does not track (it would narrow to `null` and make the call site `never`).
   */
  const gate: { release: () => void } = { release: () => undefined };
  const inFlight = new Promise<void>((resolve) => {
    gate.release = resolve;
  });

  const http = host.httpTransport;
  const fallback = fixtureTransport({
    Viewer: () => ({
      viewer: {
        ...fixtureUser('1', 'Ada'),
        friends: fixtureConnection(
          [fixtureEdge('c1', fixtureUser('2', 'Bo')), fixtureEdge('c2', fixtureUser('3', 'Cy'))],
          {
            startCursor: 'c1',
            endCursor: 'c2',
            hasNextPage: true,
            hasPreviousPage: false,
          },
        ),
      },
    }),
    UserFriends_Pagination_Query: async () => {
      await inFlight;
      return {
        node: {
          ...fixtureUser('1', 'Ada'),
          friends: fixtureConnection(
            [
              fixtureEdge('c3', fixtureUser('4', 'Dev')),
              fixtureEdge('c4', fixtureUser('5', 'Eve')),
            ],
            {
              startCursor: 'c3',
              endCursor: 'c4',
              hasNextPage: false,
              hasPreviousPage: true,
            },
          ),
        },
      };
    },
  });
  const seenRequests: {
    readonly operationName: string;
    readonly variables: Readonly<Record<string, unknown>>;
  }[] = [];
  const server =
    http === undefined
      ? fallback
      : {
          transport: async (
            request: Parameters<typeof http>[0],
            signal: Parameters<typeof http>[1],
          ) => {
            seenRequests.push({
              operationName: request.operationName,
              variables: request.variables,
            });
            if (request.operationName === 'UserFriends_Pagination_Query') {
              await inFlight;
            }
            return http(request, signal);
          },
          requests: () => seenRequests,
        };

  const client = await host.createClient({
    transport: server.transport,
    local: false,
    key: 'proof.fragment-pagination',
    adapter: host.memoryAdapter(),
  });
  try {
    const wired = FixtureUserFriends.paginationArtifact === FixtureUserFriendsPagination;
    const parent = await client.client.query(FixtureViewer, { variables: {} });
    const viewer = parent.data?.viewer ?? null;
    if (viewer === null) {
      return { ok: false, observed: 'the Viewer document answered no viewer to hand to the child' };
    }

    const child = mountChild(client.client, viewer);
    const handle = child.handle.peek();
    if (handle === null) {
      child.unmount();
      return { ok: false, observed: 'the probe mounted without a paginated fragment handle' };
    }
    try {
      const before = viewOf(handle);
      const requestsBefore = server.requests().length;

      const paging = handle.loadNextPage();
      const loadingDuring = handle.loadingNextPage.value;
      gate.release();
      await paging;
      const after = viewOf(handle);

      const requests = server.requests();
      const pageRequest = requests.find(
        (entry) => entry.operationName === 'UserFriends_Pagination_Query',
      );
      const pageVariables = pageRequest?.variables ?? {};
      const initialOk =
        wired &&
        before.names.length === 2 &&
        before.hasNextPage &&
        !before.loadingNextPage &&
        requestsBefore === 1;
      const companionOk =
        loadingDuring &&
        requests.length === 2 &&
        pageVariables['first'] === 2 &&
        pageVariables['after'] === 'c2' &&
        pageVariables['id'] === '1';
      const mergedOk =
        after.names.join(',') === 'Bo,Cy,Dev,Eve' &&
        !after.hasNextPage &&
        after.hasPreviousPage &&
        !after.loadingNextPage &&
        !after.partial;
      const afterCursor =
        typeof pageVariables['after'] === 'string' ? pageVariables['after'] : 'none';
      const ok = initialOk && companionOk && mergedOk;
      return {
        ok,
        observed: ok
          ? `The mounted fragment started with ${before.names.join(', ')}, fetched page 2 via ${FixtureUserFriendsPagination.name} (id "1", cursor "c2", first 2) while loadingNextPage was true, and merged into ${after.names.join(', ')} without refetching Viewer.`
          : `Paginated fragment started with ${before.names.join(', ') || 'none'} and ended with ${after.names.join(', ') || 'none'} across ${String(requests.length)} request(s).`,
        metrics: [
          {
            label: 'Page 1',
            value: `${String(before.names.length)} friends (${before.names.join(', ')})`,
          },
          {
            label: 'After loadNextPage',
            value: `${String(after.names.length)} friends (${after.names.join(', ')})`,
          },
          { label: 'Companion cursor', value: afterCursor },
          { label: 'Requests', value: `${String(requests.length)} total` },
        ],
        steps: [
          {
            label: 'Read page 1 from parent Viewer query',
            detail: initialOk
              ? `Child received ${before.names.join(', ')} (hasNextPage: true) and confirmed companion wiring to ${FixtureUserFriendsPagination.name}.`
              : `Initial fragment state did not match expected 2-item page 1.`,
            ok: initialOk,
          },
          {
            label: 'Load page 2 via companion query',
            detail: companionOk
              ? `Sent ${FixtureUserFriendsPagination.name} for User id "1" after cursor "c2" (first: 2) while loadingNextPage reported true.`
              : `Companion query variables or loading state did not match expected cursor fetch.`,
            ok: companionOk,
          },
          {
            label: 'Merge page 2 into the same masked read',
            detail: mergedOk
              ? `The mounted handle updated in place to ${after.names.join(', ')} (hasNextPage: false, partial: false).`
              : `Expected 4 merged friends (Bo, Cy, Dev, Eve), saw ${after.names.join(', ') || 'none'}.`,
            ok: mergedOk,
          },
        ],
      };
    } finally {
      child.unmount();
    }
  } finally {
    client.dispose();
    gate.release();
  }
};
