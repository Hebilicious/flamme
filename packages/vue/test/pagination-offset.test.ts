/**
 * The pagination surface of `useQuery` in both modes (§8.3).
 *
 * The compiler's `refetch.method` decides the handle: a cursor connection gets `pageInfo` and both
 * arrows, an offset list gets `loadNextPage` and nothing cursor-shaped (Houdini's offset handles have
 * no `loadPreviousPage` and no `pageInfo`).
 */
import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import { createClient, type Artifact, type TransportFn, type Variables } from '@flamme/runtime';

import { FlammePlugin, useQuery, type QueryHandle } from '../src/index.js';
import {
  DEFAULT_KEYS,
  KEYS,
  infoArtifact,
  infoPayload,
  type InfoData,
} from '../../runtime/test/client/fixture.js';
import { PAGED, MOVES, type PagedData } from '../../runtime/test/client/offset-pagination.test.js';

/** The cursor document: the `Info` fixture's `SinglePage` connection. */
const CURSOR: Artifact<'query', InfoData> = infoArtifact();

interface Harness<TData> {
  readonly recorded: readonly Variables[];
  readonly handle: () => QueryHandle<TData>;
}

/** Mounts a component whose only job is to hold one `useQuery` handle. */
function harness<TData>(artifact: Artifact<'query', TData>): Harness<TData> {
  const recorded: Variables[] = [];
  const fetch: TransportFn = (request) => {
    recorded.push({ ...request.variables });
    if (artifact.name === 'Paged') {
      const offset =
        typeof request.variables['offset'] === 'number' ? request.variables['offset'] : 0;
      const limit = typeof request.variables['limit'] === 'number' ? request.variables['limit'] : 2;
      return Promise.resolve({
        data: {
          species: {
            __typename: 'Species',
            id: '1',
            moves: MOVES.slice(offset, offset + limit).map((name) => ({
              __typename: 'Move',
              name,
            })),
          },
        },
      });
    }
    return Promise.resolve({ data: infoPayload() });
  };
  const client = createClient({ fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  let handle: QueryHandle<TData> | undefined;
  const App = defineComponent({
    setup() {
      handle = useQuery(artifact, () => ({ limit: 2 }));
      return () => h('div');
    },
  });
  const app = createApp(App);
  app.use(FlammePlugin, { client });
  app.mount(document.createElement('div'));
  return {
    recorded,
    handle: () => {
      if (handle === undefined) {
        throw new Error('setup did not run');
      }
      return handle;
    },
  };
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

describe('the pagination handle follows refetch.method', () => {
  it('pages a cursor connection with the four cursor variables and the cursor surface', async () => {
    const ui = harness<InfoData>(CURSOR);
    await settle();
    const handle = ui.handle();
    expect(handle.pageInfo).toBeDefined();
    expect(handle.hasNextPage).toBeDefined();
    expect(handle.hasPreviousPage).toBeDefined();
    expect('loadPreviousPage' in handle).toBe(true);
    expect(Object.hasOwn(handle, 'loadNextPage')).toBe(true);

    await handle.loadNextPage?.();
    await settle();
    // the page request carries the cursor variables the connection's `cursorHandlers` build
    expect(ui.recorded[1]).toMatchObject({ first: 1, last: null, before: null });
    expect(typeof ui.recorded[1]?.['after']).toBe('string');
  });

  it('pages an offset list with limit/offset and no cursor surface', async () => {
    const ui = harness<PagedData>(PAGED);
    await settle();
    const handle = ui.handle();
    // Houdini's offset handle: no pageInfo, no previous arrow, no invented fields
    expect('pageInfo' in handle).toBe(false);
    expect('connection' in handle).toBe(false);
    expect('hasNextPage' in handle).toBe(false);
    expect('hasPreviousPage' in handle).toBe(false);
    expect('loadPreviousPage' in handle).toBe(false);
    expect('loadingPreviousPage' in handle).toBe(false);
    expect(Object.hasOwn(handle, 'loadNextPage')).toBe(true);
    expect(handle.loadingNextPage.value).toBe(false);

    await handle.loadNextPage();
    await settle();
    // the document's own defaults reach the wire (`$limit: Int = 2, $offset: Int = 0`)
    expect(ui.recorded[0]).toEqual({ limit: 2, offset: 0 });
    expect(ui.recorded[1]).toEqual({ limit: 2, offset: 2 });
    expect(handle.data.value?.species?.moves.map((move) => move.name)).toEqual([...MOVES]);
    expect(handle.loadingNextPage.value).toBe(false);
  });
});
