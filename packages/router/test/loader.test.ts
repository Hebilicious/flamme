/**
 * `queryLoader` semantics: variables resolution, signal bridging, error translation, `enabled` and
 * the live cache view. These tests drive the real navigation guard (through the harness) against a
 * fake `Client` that extends the real one, so the adapter is checked against the frozen contract.
 */
import { CACHE_MISS, type QueryResult } from '@flamme-graphql/runtime';
import { describe, expect, it } from 'vitest';
import type { RouteRecordRaw } from 'vue-router';

import { QueryLoaderError, queryLoader, reroute, type QueryLoader } from '../src/loader.js';
import { asLoaderError } from './assert.js';
import { FakeClient, emptyResult } from './fake-client.js';
import {
  ROOT,
  VARIABLES,
  helloArtifact,
  helloPayload,
  helloSelection,
  rawInputArtifact,
  type HelloData,
} from './fixture.js';
import { createHarness, lazyPage, waitFor } from './harness.js';

/** A route whose lazy page module exports the loader under a fixed name. */
function helloRoute(path: string, loader: QueryLoader<HelloData>): RouteRecordRaw {
  return { path, component: lazyPage({ useHello: loader }) };
}

/** The loader's committed `data` ref, read through the public composable. */
function dataOf(
  app: ReturnType<typeof createHarness>['app'],
  loader: QueryLoader<HelloData>,
): { readonly value: HelloData | null | undefined } {
  return app.runWithContext(() => loader()).data;
}

describe('queryLoader — variables', () => {
  it('resolves a getter against the resolved route and forwards the variables', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('hi'),
    }));
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: (route) => ({ id: Number(route.params['id']) }),
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/2');

    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.options.variables).toEqual({ id: 2 });
    expect(dataOf(app, loader).value?.message).toBe('hi');
  });

  it('accepts a static variables object and forwards the policy', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('static'),
    }));
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: { id: 7 },
      policy: 'NetworkOnly',
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls[0]?.options.variables).toEqual({ id: 7 });
    expect(client.calls[0]?.options.policy).toBe('NetworkOnly');
    expect(dataOf(app, loader).value?.message).toBe('static');
  });
});

describe('queryLoader — signal bridging', () => {
  it('passes the navigation signal into the client and aborts the request when the navigation is cancelled', async () => {
    const client = new FakeClient().respondWith(async (call) => {
      if (call.artifact.name === 'Slow') {
        return new Promise<QueryResult>((_resolve, reject) => {
          call.options.signal?.addEventListener('abort', () => {
            reject(call.options.signal?.reason);
          });
        });
      }
      return { ...emptyResult(), data: helloPayload('fast') };
    });
    const slow = queryLoader({
      client,
      artifact: helloArtifact('Slow', 'slow-hash'),
      variables: VARIABLES,
    });
    const fast = queryLoader({
      client,
      artifact: helloArtifact('Fast', 'fast-hash'),
      variables: VARIABLES,
    });
    const { router } = createHarness([helloRoute('/slow', slow), helloRoute('/fast', fast)]);

    const first = router.push('/slow').catch(() => undefined);
    await waitFor(() => client.calls.length === 1);
    const slowSignal = client.calls[0]?.options.signal;
    expect(slowSignal?.aborted).toBe(false);

    await router.push('/fast');
    await first;

    expect(slowSignal?.aborted).toBe(true);
  });
});

describe('queryLoader — errors', () => {
  it('wraps a transport rejection in QueryLoaderError and keeps the cause', async () => {
    const failure = new Error('transport exploded');
    const client = new FakeClient().respondWith(async () => {
      throw failure;
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('transport exploded');
    expect(asLoaderError(error).cause).toBe(failure);
  });

  it('wraps a resolved result that carries errors and no data', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      errors: [{ message: 'No species found' }],
    }));
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('No species found');
  });

  it('fails even a partial artifact with QueryLoaderError when data is null and an error is present', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      errors: [
        { message: '@required field at "viewer.name" resolved to null.', path: ['viewer', 'name'] },
      ],
    }));
    const loader = queryLoader({
      client,
      artifact: { ...helloArtifact(), partial: true },
      variables: VARIABLES,
    });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.path).toEqual(['viewer', 'name']);
  });

  it('does not treat a CacheOnly miss as a failure', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      errors: [CACHE_MISS],
      source: 'cache',
    }));
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: VARIABLES,
      policy: 'CacheOnly',
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(dataOf(app, loader).value).toBeNull();
    expect(client.calls[0]?.options.policy).toBe('CacheOnly');
  });

  it('rethrows an abort error that arrived without an aborted signal', async () => {
    const abortError = Object.assign(new Error('aborted late'), { name: 'AbortError' });
    const client = new FakeClient().respondWith(async () => {
      throw abortError;
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(error).toBe(abortError);
    expect(error).not.toBeInstanceOf(QueryLoaderError);
  });

  it('wraps a non-Error rejection value', async () => {
    const client = new FakeClient().respondWith(async () => {
      throw 'plain string failure';
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('plain string failure');
  });
});

describe('queryLoader — enabled', () => {
  it('does not fetch when the predicate is false', async () => {
    const client = new FakeClient();
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: VARIABLES,
      enabled: () => false,
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls).toHaveLength(0);
    expect(dataOf(app, loader).value).toBeNull();
  });

  it('still seeds from the cache when the predicate is false', async () => {
    const client = new FakeClient();
    client.cache.write({
      selection: helloSelection,
      parent: ROOT,
      data: helloPayload('cached'),
      variables: VARIABLES,
    });
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: VARIABLES,
      enabled: () => false,
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls).toHaveLength(0);
    expect(dataOf(app, loader).value?.message).toBe('cached');
  });
});

describe('queryLoader — cache as the source of truth', () => {
  it('reflects a later cache write in the same stable object without a new request', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('from-load'),
    }));
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);
    await router.push('/hello/1');

    const data = dataOf(app, loader);
    const first = data.value;
    const requests = client.calls.length;
    expect(first?.message).toBe('from-load');

    client.cache.write({
      selection: helloSelection,
      parent: ROOT,
      data: helloPayload('updated'),
      variables: VARIABLES,
    });
    client.flushNow();

    expect(data.value).toBe(first);
    expect(data.value?.message).toBe('updated');
    expect(client.calls).toHaveLength(requests);
  });

  it('keeps exactly one cache subscription across variable changes', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('value'),
    }));
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: (route) => ({ id: Number(route.params['id']) }),
    });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    expect(client.cache.subscriptions.size).toBe(0);
    await router.push('/hello/1');
    expect(client.cache.subscriptions.size).toBe(1);
    await router.push('/hello/2');
    expect(client.cache.subscriptions.size).toBe(1);
    await router.push('/hello/2');
    expect(client.cache.subscriptions.size).toBe(1);
  });
});

describe('queryLoader — the first payload', () => {
  it('still rejects when the request fails before any payload', async () => {
    const client = new FakeClient().respondWith(async () => {
      throw new Error('the stream never started');
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    const error: unknown = await router.push('/hello/1').catch((reason: unknown) => reason);

    expect(client.calls).toHaveLength(1);
    expect(asLoaderError(error).errors[0]?.message).toBe('the stream never started');
  });
});

describe('queryLoader — defensive inputs', () => {
  it('treats a missing variables option as an empty object', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('none'),
    }));
    const loader = queryLoader({ client, artifact: helloArtifact() });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls[0]?.options.variables).toEqual({ id: 1 });
  });

  it('treats a non-record variables value as an empty object', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('none'),
    }));
    const loader = queryLoader({ client, artifact: rawInputArtifact(), variables: null });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls[0]?.options.variables).toEqual({ id: 1 });
  });

  it('treats a getter that returns a non-record as an empty object', async () => {
    const client = new FakeClient().respondWith(async () => ({
      ...emptyResult(),
      data: helloPayload('none'),
    }));
    const loader = queryLoader({ client, artifact: rawInputArtifact(), variables: () => 5 });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(client.calls[0]?.options.variables).toEqual({ id: 1 });
  });

  it('returns no data when the query settles with neither data nor errors', async () => {
    const client = new FakeClient().respondWith(async () => emptyResult());
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(dataOf(app, loader).value).toBeNull();
  });
});

describe('queryLoader — degenerate rejection values', () => {
  async function failWith(value: unknown): Promise<unknown> {
    const client = new FakeClient().respondWith(async () => {
      throw value;
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { router } = createHarness([helloRoute('/hello/:id', loader)]);
    return router.push('/hello/1').catch((reason: unknown) => reason);
  }

  it('keeps a rejected GraphQL error list as the errors', async () => {
    const error: unknown = await failWith([{ message: 'array failure' }]);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors).toEqual([{ message: 'array failure' }]);
  });

  it('stringifies a rejected list of non-error items', async () => {
    const error: unknown = await failWith(['weird']);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('weird');
  });

  it('stringifies an empty rejected list', async () => {
    const error: unknown = await failWith([]);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('');
  });

  it('stringifies a rejected list whose item has no message', async () => {
    const error: unknown = await failWith([{}]);

    expect(error).toBeInstanceOf(QueryLoaderError);
    expect(asLoaderError(error).errors[0]?.message).toBe('[object Object]');
  });
});

describe('queryLoader — route params and variables', () => {
  it('re-resolves the getter and refetches when the param changes on the same route', async () => {
    const client = new FakeClient().respondWith(async (call) => ({
      ...emptyResult(),
      data: { message: `id:${String(call.options.variables?.['id'])}` },
    }));
    const loader = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: (route) => ({ id: Number(route.params['id']) }),
    });
    const { app, router } = createHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');
    expect(dataOf(app, loader).value?.message).toBe('id:1');

    await router.push('/hello/2');
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]?.options.variables).toEqual({ id: 2 });
    expect(dataOf(app, loader).value?.message).toBe('id:2');
  });
});

describe('queryLoader — redirects and cancellation leave nothing loading', () => {
  it('reroutes from the loader and stays settled, with no request issued', async () => {
    const client = new FakeClient();
    const redirecting = queryLoader({
      client,
      artifact: helloArtifact(),
      variables: VARIABLES,
      enabled: () => {
        reroute({ path: '/fast' });
        return true;
      },
    });
    const fast = queryLoader({
      client,
      artifact: helloArtifact('Fast', 'fast-hash'),
      variables: VARIABLES,
    });
    const { app, router } = createHarness([
      helloRoute('/redirect', redirecting),
      helloRoute('/fast', fast),
    ]);

    await router.push('/redirect');

    expect(router.currentRoute.value.path).toBe('/fast');
    expect(client.calls.filter((call) => call.artifact.name === 'Hello')).toHaveLength(0);
    const state = app.runWithContext(() => redirecting());
    expect(state.isLoading.value).toBe(false);
    expect(state.error.value).toBeNull();
  });

  it('settles the loader of a navigation that was cancelled mid-flight', async () => {
    const client = new FakeClient().respondWith(async (call) => {
      if (call.artifact.name === 'Slow') {
        return new Promise<QueryResult>((_resolve, reject) => {
          call.options.signal?.addEventListener('abort', () => {
            reject(call.options.signal?.reason);
          });
        });
      }
      return { ...emptyResult(), data: helloPayload('fast') };
    });
    const slow = queryLoader({
      client,
      artifact: helloArtifact('Slow', 'slow-hash'),
      variables: VARIABLES,
    });
    const fast = queryLoader({
      client,
      artifact: helloArtifact('Fast', 'fast-hash'),
      variables: VARIABLES,
    });
    const { app, router } = createHarness([helloRoute('/slow', slow), helloRoute('/fast', fast)]);

    const first = router.push('/slow').catch(() => undefined);
    await waitFor(() => client.calls.length === 1);
    await router.push('/fast');
    await first;

    const state = app.runWithContext(() => slow());
    expect(state.isLoading.value).toBe(false);
    expect(state.error.value).toBeNull();
    expect(client.calls[0]?.options.signal?.aborted).toBe(true);
  });
});
