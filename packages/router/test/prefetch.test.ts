/**
 * `prefetch`: the imperative path outside a route (hover, idle, a guard).
 *
 * Deduplication is the client's §5.6 in-flight table, so two prefetches of the same `(hash,
 * variables)` share one wire request; these tests use the **real** client with a deferred transport
 * to prove it, and to pin the policy, variables, signal and failure behaviour.
 */
import { createClient } from '@houdini-vue/runtime';
import { describe, expect, it } from 'vitest';

import { prefetch } from '../src/loader.js';
import { ROOT, VARIABLES, helloArtifact, helloPayload, helloSelection } from './fixture.js';
import { createDeferredTransport, flush } from './transport.js';

describe('prefetch', () => {
  it('deduplicates two concurrent prefetches of the same artifact and variables into one request', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = helloArtifact();

    const first = prefetch(client, artifact, VARIABLES);
    const second = prefetch(client, artifact, VARIABLES);
    await flush();
    expect(transport.requests).toHaveLength(1);

    transport.respond({ data: helloPayload('shared') });
    const [a, b] = await Promise.all([first, second]);

    expect(transport.requests).toHaveLength(1);
    expect(a.data?.message).toBe('shared');
    expect(b.data?.message).toBe('shared');
  });

  it('issues one request per distinct variables value', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = helloArtifact();

    const first = prefetch(client, artifact, { id: 1 });
    const second = prefetch(client, artifact, { id: 2 });
    await flush();
    expect(transport.requests).toHaveLength(2);
    expect(transport.requests[0]?.variables).toEqual({ id: 1 });
    expect(transport.requests[1]?.variables).toEqual({ id: 2 });

    transport.respond({ data: helloPayload('two') });
    await Promise.all([first, second]);
  });

  it('forwards the policy so NetworkOnly still fetches a warm cache', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const artifact = helloArtifact();
    client.cache.write({
      selection: helloSelection,
      parent: ROOT,
      data: helloPayload('cached'),
      variables: VARIABLES,
    });

    const cached = await prefetch(client, artifact, VARIABLES);
    expect(cached.data?.message).toBe('cached');
    expect(transport.requests).toHaveLength(0);

    const forced = prefetch(client, artifact, VARIABLES, { policy: 'NetworkOnly' });
    await flush();
    expect(transport.requests).toHaveLength(1);

    transport.respond({ data: helloPayload('network') });
    expect((await forced).data?.message).toBe('network');
  });

  it('forwards the signal so an abort cancels the transport call', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const controller = new AbortController();
    const reason = new Error('hover ended');

    const request = prefetch(client, helloArtifact(), VARIABLES, { signal: controller.signal });
    await flush();
    expect(transport.requests).toHaveLength(1);

    // Without the bridge the deferred transport would never settle and this await would hang.
    const settled = request.catch((error: unknown) => error);
    controller.abort(reason);
    expect(await settled).toBe(reason);
  });

  it('rejects with the abort reason for a signal that aborted before the call', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });
    const controller = new AbortController();
    const reason = new Error('already gone');
    controller.abort(reason);

    const error: unknown = await prefetch(client, helloArtifact(), VARIABLES, {
      signal: controller.signal,
    }).catch((settled: unknown) => settled);

    expect(error).toBe(reason);
  });

  it('surfaces a GraphQL failure as the client rejection', async () => {
    const transport = createDeferredTransport();
    const client = createClient({ fetch: transport.fetch });

    const request = prefetch(client, helloArtifact(), VARIABLES);
    await flush();
    transport.respond({ data: null, errors: [{ message: 'No species found' }] });

    const error: unknown = await request.catch((reason: unknown) => reason);
    expect(Array.isArray(error)).toBe(true);
    expect(error).toEqual([{ message: 'No species found' }]);
  });
});
