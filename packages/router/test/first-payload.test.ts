/**
 * The loader resolves at the first payload of **its own** streaming response.
 *
 * These tests drive the real client and the real navigation guard: the transport answers
 * `hasNext: true` with a parked patch generator, so the only way `router.push` can settle before the
 * patch is released is the loader's first-payload path. Two neighbours of that claim are asserted
 * too, because they are what makes it safe: a single-payload response still makes the loader wait for
 * the request, and another document writing records the read can see does not settle this loader.
 */
import {
  createClient,
  type Artifact,
  type FieldSpec,
  type IncrementalPatch,
  type TransportFn,
} from '@flamme-graphql/runtime';
import { describe, expect, it } from 'vitest';
import type { RouteRecordRaw } from 'vue-router';

import { queryLoader, type QueryLoader } from '../src/loader.js';
import {
  VARIABLES,
  helloArtifact,
  helloPayload,
  type HelloData,
  type HelloInput,
} from './fixture.js';
import { createHarness, lazyPage, waitFor } from './harness.js';

/** A route whose lazy page module exports the loader under a fixed name. */
function helloRoute(path: string, loader: QueryLoader<HelloData>): RouteRecordRaw {
  return { path, component: lazyPage({ useHello: loader }) };
}

/** A gate a test releases to let a parked patch through. */
function gate(): { readonly promise: Promise<void>; readonly release: () => void } {
  let release: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release?.() };
}

/** The masked result of `query TwoField($id: Int!) { message(id: $id) extra(id: $id) }`. */
interface TwoFieldData {
  readonly message: string;
  readonly extra: string;
}

/** The scalar spec builder, matching the compiler's field shape. */
function scalar(type: string, keyRaw: string): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true, loading: { kind: 'value' } };
}

/**
 * A document that selects one field the `Other` document also writes (`message`) and one only its
 * own response delivers (`extra`), so another document's write notifies this read without answering
 * it. Without that, `CacheOrNetwork` would answer the request from the cache and the precision this
 * test asserts would not be observable.
 */
function twoFieldArtifact(): Artifact<'query', TwoFieldData, HelloInput> {
  return {
    name: 'TwoField',
    kind: 'query',
    hash: 'two-field-hash',
    raw: 'query TwoField($id: Int!) { message(id: $id) extra(id: $id) }',
    rootType: 'Query',
    selection: {
      fields: {
        message: scalar('String', 'message(id: $id)'),
        extra: scalar('String', 'extra(id: $id)'),
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
}

/** The loader's committed `data` ref, read through the public composable. */
function dataOf(
  app: ReturnType<typeof createHarness>['app'],
  loader: QueryLoader<HelloData>,
): { readonly value: HelloData | null | undefined } {
  return app.runWithContext(() => loader()).data;
}

describe('the first payload of a streaming response', () => {
  it('settles the navigation on it and keeps following the patches', async () => {
    const parked = gate();
    let requests = 0;
    const transport: TransportFn = () => {
      requests += 1;
      return Promise.resolve({
        data: helloPayload('first-paint'),
        hasNext: true,
        patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
          await parked.promise;
          yield { path: [], data: helloPayload('filled-in'), hasNext: false };
        })(),
      });
    };
    const client = createClient({ fetch: transport });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    const state = app.runWithContext(() => loader());
    expect(requests).toBe(1);
    expect(state.data.value?.message).toBe('first-paint');
    expect(state.isLoading.value).toBe(false);

    parked.release();
    await waitFor(() => state.data.value?.message === 'filled-in');
    expect(requests).toBe(1);
  });

  it('waits for a single-payload response, exactly as before', async () => {
    const parked = gate();
    let settled = false;
    const transport: TransportFn = async () => {
      await parked.promise;
      return { data: helloPayload('one-part') };
    };
    const client = createClient({ fetch: transport });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    const pushed: Promise<boolean> = router.push('/hello/1').then((): boolean => {
      settled = true;
      return true;
    });
    for (let turn = 0; turn < 8; turn += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the turns are ordered, not parallel
      await Promise.resolve();
    }
    expect(settled).toBe(false);

    parked.release();
    await pushed;
    expect(dataOf(app, loader).value?.message).toBe('one-part');
  });

  it('is not settled by another document writing the records the read selects', async () => {
    const parked = gate();
    const parkedPatch = gate();
    const other = helloArtifact('Other', 'other-hash');
    const transport: TransportFn = async (request) => {
      if (request.operationName === 'Other') {
        return { data: helloPayload('from-the-other-document') };
      }
      await parked.promise;
      return {
        data: { message: 'first-paint', extra: 'only-here' },
        hasNext: true,
        patches: (async function* patches(): AsyncGenerator<IncrementalPatch> {
          await parkedPatch.promise;
          yield { path: [], data: { extra: 'filled-in' }, hasNext: false };
        })(),
      };
    };
    const client = createClient({ fetch: transport });
    const artifact = twoFieldArtifact();
    const slow = queryLoader({ client, artifact, variables: VARIABLES });
    const fast = queryLoader({ client, artifact: other, variables: VARIABLES });
    const { app, router } = createHarness([
      { path: '/both', component: lazyPage({ useSlow: slow, useFast: fast }) },
    ]);

    let otherSettled = false;
    const pushed: Promise<boolean> = router.push('/both').then((): boolean => {
      otherSettled = true;
      return true;
    });
    await waitFor(() => client.readQuery(other, VARIABLES).data !== null);
    for (let turn = 0; turn < 8; turn += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the turns are ordered, not parallel
      await Promise.resolve();
    }
    const rawPartial = client.cache.read<{ message?: string; extra?: string }>({
      selection: artifact.selection,
      variables: VARIABLES,
    });
    expect(rawPartial.partial).toBe(true);
    expect(rawPartial.data?.message).toBe('from-the-other-document');
    expect(rawPartial.data?.extra).toBeUndefined();
    expect(client.readQuery(artifact, VARIABLES).data).toBeNull();
    expect(otherSettled).toBe(false);

    parked.release();
    await pushed;
    const firstPaint = app.runWithContext(() => slow()).data;
    expect(firstPaint.value?.message).toBe('first-paint');
    expect(firstPaint.value?.extra).toBe('only-here');

    parkedPatch.release();
    await waitFor(() => app.runWithContext(() => slow()).data.value?.extra === 'filled-in');
  });
});
