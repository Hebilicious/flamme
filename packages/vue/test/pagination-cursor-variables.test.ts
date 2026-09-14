/**
 * Regression: a paginated field whose cursor arguments are **variables with document defaults**
 * (`moves(first: $first, …)` where `$first: Int = 1`) must still page.
 *
 * The compiler binds `@paginate` cursor arguments to variables, so the cache stores the connection
 * under the key it evaluated from the *marshalled* request variables (`first: 1`). The handle used to
 * forward its raw display variables to the runtime's cursor handlers, whose key then evaluated to
 * `first: null`; `buildConnection` found nothing and every `loadNextPage()` silently no-opped while
 * `hasNextPage` still looked true. The fixtures elsewhere use a literal `first: 1`, where marshalling
 * is a no-op, which is why the suite passed with the defect (`packages/vue/src/query.ts` `loadPage`).
 */
import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import {
  marshalInputs,
  createClient,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
  type TransportRequest,
  type Variables,
} from '@flamme/runtime';

import { FlammePlugin, useQuery } from '../src/index.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  type InfoData,
} from '../../runtime/test/client/fixture.js';

/** The fixture artifact with the cursor arguments bound to variables, as the compiler emits them. */
function boundCursorArtifact(): Artifact<'query', InfoData> {
  const artifact = infoArtifact();
  const species = artifact.selection.fields?.['species'];
  const moves = species?.selection?.fields?.['moves'];
  if (species === undefined || moves === undefined) {
    throw new Error('the Info fixture no longer has species.moves');
  }
  const bound: FieldSpec = {
    ...moves,
    keyRaw: 'moves(first: $first, after: $after, last: $last, before: $before)',
  };
  const selection: SubscriptionSelection = {
    fields: {
      ...artifact.selection.fields,
      species: {
        ...species,
        selection: { ...species.selection, fields: { ...species.selection?.fields, moves: bound } },
      },
    },
  };
  return {
    ...artifact,
    selection,
    input: {
      fields: { id: 'Int!', first: 'Int', after: 'String', last: 'Int', before: 'String' },
      types: {},
      defaults: { first: 1 },
      runtimeScalars: {},
    },
  };
}

interface Harness {
  readonly recorded: readonly Variables[];
  readonly handle: () => ReturnType<typeof useQuery<ReturnType<typeof boundCursorArtifact>>>;
}

/** Mounts `useQuery` for the bound-cursor artifact against a real client that records variables. */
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
          data: infoPayload({ cursor: '1', moveName: 'vine-whip', hasNextPage: false }),
        });
      }
      return Promise.resolve({ data: infoPayload() });
    },
  });
  const artifact = boundCursorArtifact();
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

describe('useQuery pagination with document-default cursor variables', () => {
  it('marshals the display variables before the cursor handlers read the connection', async () => {
    const harness = mountPanel();
    await settle();

    // the request the cache wrote its keys from carries the document default
    expect(harness.recorded).toHaveLength(1);
    expect(harness.recorded[0]).toEqual({ id: 1, first: 1 });
    expect(marshalInputs(boundCursorArtifact(), INFO_VARIABLES)).toEqual({ id: 1, first: 1 });
    // the connection is addressable with the marshalled variables, so the arrow is usable
    expect(harness.handle().hasNextPage!.value).toBe(true);
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('0');
  });

  it('sends the cursor-augmented page variables and adopts the new page', async () => {
    const harness = mountPanel();
    await settle();

    await harness.handle().loadNextPage();
    await settle();

    expect(harness.recorded).toHaveLength(2);
    expect(harness.recorded[1]).toEqual({
      id: 1,
      first: 1,
      after: '0',
      last: null,
      before: null,
    });
    expect(harness.handle().pageInfo!.value?.endCursor).toBe('1');
    expect(harness.handle().hasNextPage!.value).toBe(false);
  });
});
