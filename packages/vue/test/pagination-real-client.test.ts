/**
 * Behaviour 3 (pagination) through `useQuery` and the **real** `Client`.
 *
 * The unit suite drives `FakeClient`, whose `#fetchPage` computes the cursor itself, so
 * `packages/vue/src/query.ts`'s call site was never checked against the runtime. The runtime's
 * `Client.fetchNextPage`/`fetchPreviousPage` do **no** cursor arithmetic (`client.ts`: "the
 * `cursorHandlers` own the cursor arithmetic, §6.8"), so a handle that forwards the document's own
 * variables refetches page one forever, never clears `hasNextPage` and never disables the end
 * arrows. These tests wire the handle to the real stack (the reviewer's
 * `attacks/pagination/vue-load-next-page.test.ts` scenario).
 */
import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import { createClient, type TransportRequest, type Variables } from '@flamme/runtime';

import { FlammePlugin, useQuery } from '../src/index.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  type InfoData,
} from '../../runtime/test/client/fixture.js';

interface Harness {
  readonly client: ReturnType<typeof createClient>;
  readonly recorded: Variables[];
  readonly handle: () => ReturnType<typeof useQuery<ReturnType<typeof infoArtifact>>>;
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

/** Mounts `useQuery(infoArtifact())` against a real client that records every request's variables. */
function mountPanel(): Harness {
  const recorded: Variables[] = [];
  const client = createClient({
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
    fetch: (request: TransportRequest) => {
      recorded.push({ ...request.variables });
      const after = request.variables['after'];
      if (typeof after === 'string') {
        return Promise.resolve({
          data: infoPayload({
            cursor: '1',
            moveName: 'vine-whip',
            hasNextPage: false,
            hasPreviousPage: true,
          }),
        });
      }
      return Promise.resolve({ data: infoPayload() });
    },
  });
  const artifact = infoArtifact();
  let handle: ReturnType<typeof useQuery<typeof artifact>> | undefined;
  const App = defineComponent({
    setup() {
      handle = useQuery(artifact, () => ({ ...INFO_VARIABLES }));
      return () => h('div');
    },
  });
  const app = createApp(App);
  app.use(FlammePlugin, { client });
  app.mount(document.createElement('div'));
  return {
    client,
    recorded,
    handle: () => {
      if (handle === undefined) {
        throw new Error('setup did not run');
      }
      return handle;
    },
    unmount: () => app.unmount(),
  };
}

/** The edge count the component would render. */
function edges(harness: Harness): number {
  const data: InfoData | null = harness.handle().data.value;
  return data?.species?.moves?.edges?.length ?? -1;
}

describe('useQuery pagination against the real Client', () => {
  it('sends the cursor-augmented page variables for the next page', async () => {
    const harness = mountPanel();
    await settle();

    expect(harness.recorded).toHaveLength(1);
    expect(harness.recorded[0]).toEqual(INFO_VARIABLES);
    expect(harness.handle().hasNextPage!.value).toBe(true);

    await harness.handle().loadNextPage();
    await settle();

    // the forward page request carries `first`/`after` with `last`/`before` null (§6.8)
    expect(harness.recorded[1]).toEqual({
      id: 1,
      first: 1,
      after: '0',
      last: null,
      before: null,
    });
    harness.unmount();
  });

  it('advances the connection and updates pageInfo and hasNextPage', async () => {
    const harness = mountPanel();
    await settle();
    expect(edges(harness)).toBe(1);
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('0');

    await harness.handle().loadNextPage();
    await settle();

    // the second page replaced the first: the handle's page info moved to the new cursors
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('1');
    expect(harness.handle().pageInfo!.value?.hasNextPage).toBe(false);
    expect(harness.handle().hasNextPage!.value).toBe(false);
    expect(edges(harness)).toBe(1);

    // the end arrow is disabled at the end of the connection: another click is a no-op
    await harness.handle().loadNextPage();
    await settle();
    expect(harness.recorded).toHaveLength(2);
    harness.unmount();
  });

  it('three loadNextPage calls issue three distinct forward requests, not four first pages', async () => {
    const recorded: Variables[] = [];
    const cursors = ['0', '1', '2', '3'];
    const client = createClient({
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      fetch: (request: TransportRequest) => {
        recorded.push({ ...request.variables });
        const after = request.variables['after'];
        const index = typeof after === 'string' ? Number(after) + 1 : 0;
        return Promise.resolve({
          data: infoPayload({
            cursor: cursors[index] ?? '3',
            moveName: `move-${index}`,
            hasNextPage: index < 3,
            hasPreviousPage: index > 0,
          }),
        });
      },
    });
    const artifact = infoArtifact();
    let handle: ReturnType<typeof useQuery<typeof artifact>> | undefined;
    const App = defineComponent({
      setup() {
        handle = useQuery(artifact, () => ({ ...INFO_VARIABLES }));
        return () => h('div');
      },
    });
    const app = createApp(App);
    app.use(FlammePlugin, { client });
    app.mount(document.createElement('div'));
    await settle();

    const next = async (): Promise<void> => {
      await handle?.loadNextPage();
      await settle();
    };
    await next();
    await next();
    await next();

    expect(recorded).toEqual([
      { id: 1 },
      { id: 1, first: 1, after: '0', last: null, before: null },
      { id: 1, first: 1, after: '1', last: null, before: null },
      { id: 1, first: 1, after: '2', last: null, before: null },
    ]);
    expect(handle?.pageInfo!.value?.endCursor).toBe('3');
    app.unmount();
  });

  it('loadPreviousPage walks back to the remembered page without another request', async () => {
    const harness = mountPanel();
    await settle();
    // page one has no previous page, so the arrow is disabled and the call is a no-op
    await harness.handle().loadPreviousPage!();
    await settle();
    expect(harness.recorded).toHaveLength(1);
    expect(harness.handle().hasPreviousPage!.value).toBe(false);

    await harness.handle().loadNextPage();
    await settle();
    expect(harness.handle().hasPreviousPage!.value).toBe(true);
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('1');

    await harness.handle().loadPreviousPage!();
    await settle();

    // page one is remembered in the page cache, so going back repoints the connection and sends
    // nothing (§6.8: SinglePage keys every page by its cursor arguments, back/forward is free)
    expect(harness.recorded).toHaveLength(2);
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('0');
    expect(harness.handle().hasNextPage!.value).toBe(true);
    harness.unmount();
  });

  it('sends before/last when the previous page was never loaded', async () => {
    const recorded: Variables[] = [];
    const client = createClient({
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      fetch: (request: TransportRequest) => {
        recorded.push({ ...request.variables });
        // the document's own page has no next page and reports one before it
        return Promise.resolve({
          data: infoPayload({ cursor: '9', hasNextPage: false, hasPreviousPage: true }),
        });
      },
    });
    const artifact = infoArtifact();
    let handle: ReturnType<typeof useQuery<typeof artifact>> | undefined;
    const App = defineComponent({
      setup() {
        handle = useQuery(artifact, () => ({ ...INFO_VARIABLES }));
        return () => h('div');
      },
    });
    const app = createApp(App);
    app.use(FlammePlugin, { client });
    app.mount(document.createElement('div'));
    await settle();

    expect(handle?.hasPreviousPage!.value).toBe(true);
    await handle?.loadPreviousPage!();
    await settle();
    expect(recorded[1]).toEqual({ id: 1, first: null, after: null, last: 1, before: '9' });
    app.unmount();
  });


  it('does not re-request the current page when the server repeats a null cursor', async () => {
    const recorded: Variables[] = [];
    const client = createClient({
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
      fetch: (request: TransportRequest) => {
        recorded.push({ ...request.variables });
        // `hasNextPage: true` with no cursor at all: there is nothing to page from
        return Promise.resolve({
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              name: 'Bulbasaur',
              moves: {
                __typename: 'SpeciesMoveConnection',
                edges: [
                  {
                    __typename: 'SpeciesMoveEdge',
                    cursor: null,
                    node: { __typename: 'Move', name: 'tackle', power: 40 },
                  },
                ],
                pageInfo: {
                  __typename: 'PageInfo',
                  startCursor: null,
                  endCursor: null,
                  hasNextPage: true,
                  hasPreviousPage: false,
                },
              },
            },
          },
        });
      },
    });
    const artifact = infoArtifact();
    let handle: ReturnType<typeof useQuery<typeof artifact>> | undefined;
    const App = defineComponent({
      setup() {
        handle = useQuery(artifact, () => ({ ...INFO_VARIABLES }));
        return () => h('div');
      },
    });
    const app = createApp(App);
    app.use(FlammePlugin, { client });
    app.mount(document.createElement('div'));
    await settle();

    // the arrow is disabled because no cursor can advance the connection: `hasNextPage` reports
    // what pagination can actually do, so a template never renders a live-looking dead arrow
    expect(handle?.hasNextPage!.value).toBe(false);
    expect(handle?.pageInfo!.value?.hasNextPage).toBe(false);
    expect(handle?.pageInfo!.value?.endCursor).toBeNull();
    app.unmount();
  });
});
