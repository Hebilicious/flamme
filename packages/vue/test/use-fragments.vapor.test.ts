/**
 * Pure Vue 3.6 Vapor (`createVaporApp`, zero VDOM) verification of `useFragments` (FLM-213).
 */
import {
  Client,
  createFragmentRef,
  type Artifact,
  type FragmentRef,
  type RefetchTargetSpec,
} from '@flamme-graphql/runtime';
import { createVaporApp, defineVaporComponent, nextTick, ref, renderEffect, template } from 'vue';
import { describe, expect, it } from 'vitest';

import { createFlamme, useFragments } from '../src/index.js';

interface MoveRowData {
  readonly slug: string;
  readonly name: string;
}

interface MoveRowKey {
  readonly ' $fragments': {
    readonly MoveRow: FragmentRef;
  };
}

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;
const MOVE_TARGET: RefetchTargetSpec = {
  field: 'move',
  argName: 'slug',
  argType: 'String!',
  keyField: 'slug',
  targetType: 'Move',
  inlineFragment: false,
  batchField: 'moves',
  batchArg: 'slugs',
  batchArgType: '[String!]',
};

const MOVE_SELECTION = {
  fields: {
    __typename: TYPENAME,
    slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
  },
} as const;

const MoveRow: Artifact<'fragment', MoveRowData, never, MoveRowKey> = {
  name: 'MoveRow',
  kind: 'fragment',
  hash: 'move-row-hash',
  raw: 'fragment MoveRow on Move { slug name }',
  rootType: 'Move',
  stripVariables: [],
  pluginData: {},
  refetchTarget: MOVE_TARGET,
  refetchArtifact: {
    name: 'MoveRow_Refetch_Query',
    kind: 'query',
    hash: 'move-row-refetch-hash',
    raw: 'query MoveRow_Refetch_Query($slug: String!) { move(slug: $slug) { __typename slug name } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: MOVE_TARGET,
    selection: {
      fields: {
        move: {
          type: 'Move',
          modifiers: 'Move',
          keyRaw: 'move(slug: $slug)',
          visible: true,
          selection: MOVE_SELECTION,
        },
      },
    },
  },
  selection: MOVE_SELECTION,
};

describe('pure Vue 3.6 Vapor useFragments (FLM-213)', () => {
  it('mounts, reacts to cache writes and list reorder, and runs batched refetch in pure Vapor', async () => {
    const client = new Client({
      keys: { Move: ['slug'] },
      fetch: async () => ({
        data: {
          moves: [
            { __typename: 'Move', slug: 'surf', name: 'Surf Refetched' },
            { __typename: 'Move', slug: 'tackle', name: 'Tackle Refetched' },
          ],
        },
      }),
    });
    for (const [slug, name] of [
      ['tackle', 'Tackle'],
      ['surf', 'Surf'],
    ] as const) {
      client.cache.write({
        selection: MOVE_SELECTION,
        parent: `Move:${slug}`,
        data: { __typename: 'Move', slug, name },
        variables: {},
      });
    }

    const flamme = createFlamme({ client });
    const list = ref<readonly MoveRowKey[]>([
      createFragmentRef(MoveRow, 'tackle'),
      createFragmentRef(MoveRow, 'surf'),
    ]);
    let handle!: ReturnType<typeof useFragments<typeof MoveRow>>;

    const rootTemplate = template('<div class="names"></div>');
    const VaporHost = defineVaporComponent({
      setup() {
        handle = useFragments(() => list.value, MoveRow);
        const root = rootTemplate();
        if (!(root instanceof HTMLElement)) {
          throw new Error('Expected HTMLElement');
        }
        renderEffect(() => {
          root.textContent = handle.data.value.map((entry) => entry?.name ?? 'null').join(',');
        });
        return root;
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createVaporApp(VaporHost);
    app.use(flamme.plugin);
    app.mount(host);

    expect(host.textContent).toBe('Tackle,Surf');

    list.value = [createFragmentRef(MoveRow, 'surf'), createFragmentRef(MoveRow, 'tackle')];
    await nextTick();
    expect(host.textContent).toBe('Surf,Tackle');

    await handle.refetch();
    await nextTick();
    expect(host.textContent).toBe('Surf Refetched,Tackle Refetched');

    app.unmount();
    host.remove();
    expect(client.cache.subscriptions.size).toBe(0);
    flamme.dispose();
  });
});
