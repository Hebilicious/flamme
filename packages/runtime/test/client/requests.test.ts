/**
 * Behaviour 3 (dedupe), behaviour 4 (monotonic request ids / supersession) and
 * behaviour 5 (abort on teardown) — §5.6.
 */
import { describe, expect, it, vi } from 'vitest';

import { createClient, type Client, type QueryResult } from '../../src/index.js';
import { createMockTransport, flush, requestsFor, type MockTransport } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  infoArtifact,
  infoArtifactWithoutLoading,
  infoPayload,
  type InfoData,
} from './fixture.js';
import { firstMoveName } from './support.js';

function client(): { client: Client; mock: MockTransport } {
  const mock = createMockTransport();
  const created = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  return { client: created, mock };
}

describe('behaviour 3 — two concurrent identical requests produce exactly one transport call', () => {
  it('shares one request between two stores and settles both with the same data', async () => {
    const { client: runtime, mock } = client();
    const first = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const second = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    first.subscribe(() => {});
    second.subscribe(() => {});

    const leader = first.send({ variables: INFO_VARIABLES });
    const joiner = second.send({ variables: INFO_VARIABLES });
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(1);

    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'shared' }) }));
    await Promise.all([leader, joiner]);

    expect(first.state.data?.species?.name).toBe('Bulbasaur');
    expect(second.state.data?.species?.name).toBe('Bulbasaur');
    expect(firstMoveName(first.state.data)).toBe('shared');
    expect(firstMoveName(second.state.data)).toBe('shared');
    expect(first.state.fetching).toBe(false);
    expect(second.state.fetching).toBe(false);
    expect(requestsFor(mock, 'Info')).toHaveLength(1);
  });

  it('shares one request between two sends of the same store', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    store.subscribe(() => {});

    const a = store.send({ variables: INFO_VARIABLES });
    const b = store.send({ variables: INFO_VARIABLES });
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    mock.respond('Info', () => ({ data: infoPayload() }));
    await Promise.all([a, b]);
    expect(store.state.fetching).toBe(false);
  });

  it('does not dedupe different variables', async () => {
    const { client: runtime, mock } = client();
    const first = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: { id: 1 } });
    const second = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: { id: 2 } });

    const a = first.send({ variables: { id: 1 } });
    const b = second.send({ variables: { id: 2 } });
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(mock.inFlight).toBe(2);

    mock.respond('Info', (request) => ({ data: infoPayload({ id: Number(request.variables['id']) }) }));
    await Promise.all([a, b]);
    expect(first.state.data?.species?.id).toBe(1);
    expect(second.state.data?.species?.id).toBe(2);
  });
});

describe('behaviour 4 — a superseded response cannot overwrite fresh state', () => {
  it('drops the slow response for variables A when B has already landed', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: { id: 1 } });
    store.subscribe(() => {});

    mock.respond('Info', (request) => ({
      data: infoPayload({
        id: Number(request.variables['id']),
        moveName: request.variables['id'] === 1 ? 'slow' : 'fast',
      }),
      delayMs: request.variables['id'] === 1 ? 40 : 1,
    }));

    const slow = store.send({ variables: { id: 1 } });
    const fast = store.send({ variables: { id: 2 } });
    await Promise.all([slow, fast]);

    expect(firstMoveName(store.state.data)).toBe('fast');
    expect(store.state.variables).toEqual({ id: 2 });
    expect(store.state.fetching).toBe(false);
  });
});

describe('behaviour 5 — disposing a store aborts its in-flight request and writes no state', () => {
  it('aborts the transport, leaves fetching false and does not notify', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    const listener = vi.fn<(value: QueryResult) => void>();
    const off = store.subscribe(listener);
    await flush();

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    expect(mock.inFlight).toBe(1);
    const callsBefore = listener.mock.calls.length;

    off();
    await pending;

    expect(mock.aborted).toBe(1);
    expect(store.state.fetching).toBe(false);
    expect(store.state.data).toBeNull();
    expect(store.state.errors).toBeNull();
    expect(listener.mock.calls.length).toBe(callsBefore);
  });

  it('cleanup() is idempotent and a later subscribe restarts the store', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    await flush();

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    store.cleanup();
    store.cleanup();
    await pending;

    expect(mock.aborted).toBe(1);
    expect(store.state.fetching).toBe(false);

    mock.respond('Info', () => ({ data: infoPayload() }));
    store.subscribe(() => {});
    const result = await store.send({ variables: INFO_VARIABLES });
    expect(result.data?.species?.name).toBe('Bulbasaur');
  });

  it('an aborted one-shot query rejects with the abort error and writes no errors', async () => {
    const { client: runtime, mock } = client();
    const controller = new AbortController();
    const oneShot = runtime.query(infoArtifact(), {
      variables: INFO_VARIABLES,
      signal: controller.signal,
    });
    await flush();
    expect(mock.inFlight).toBe(1);

    controller.abort();
    await expect(oneShot).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.aborted).toBe(1);

    // a later request on the same (shared) cache is unaffected
    mock.respond('Info', () => ({ data: infoPayload() }));
    const store = runtime.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const result = await store.send({ variables: INFO_VARIABLES });
    expect(result.errors).toBeNull();
    expect(result.data?.species?.name).toBe('Bulbasaur');
  });
});
