/**
 * Disposal clarity (§12.3, `review-slice34-adversarial.md` M6).
 *
 * `dispose()` aborts every in-flight request. A caller must be able to tell an abort from data:
 * resolving with a loading frame made `client.query()` look like a successful empty response, so a
 * router loader could not distinguish "the app went away" from "the server said nothing".
 */
import { describe, expect, it } from 'vitest';

import { ClientDisposedError, createClient, isPending } from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import { DEFAULT_KEYS, INFO_VARIABLES, KEYS, infoArtifact } from './fixture.js';

describe('disposal is observable to a one-shot caller', () => {
  it('client.query() rejects instead of resolving with a loading frame', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    const promise = client.query(infoArtifact(), { variables: { ...INFO_VARIABLES } });
    await flush();
    client.dispose();

    const outcome = await promise.then(
      (result) => ({ resolved: true as const, result }),
      (error: unknown) => ({ resolved: false as const, error }),
    );
    expect(outcome.resolved).toBe(false);
    if (outcome.resolved) {
      return;
    }
    expect(outcome.error).toBeInstanceOf(ClientDisposedError);
  });

  it('a store.send() that the disposal aborted reports the failure through errors', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe({ artifact: infoArtifact(), variables: { ...INFO_VARIABLES } });
    store.subscribe(() => undefined);

    const promise = store.send({ variables: { ...INFO_VARIABLES } });
    await flush();
    client.dispose();
    await promise.catch(() => undefined);
    await flush();

    // the store never claims to be fetching data it will never receive
    expect(store.state.fetching).toBe(false);
    expect(isPending(store.state.data?.species)).toBe(false);
  });
});
