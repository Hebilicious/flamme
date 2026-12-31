/**
 * Behaviour 3 (dedupe), behaviour 4 (monotonic request ids / supersession) and
 * behaviour 5 (abort on teardown) — §5.6.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  type Artifact,
  type Client,
  type FieldSpec,
  type IncrementalPatch,
  type QueryResult,
  type TransportFn,
  type TransportResponse,
} from '../../src/index.js';
import {
  createMockTransport,
  flush,
  requestsFor,
  type MockTransport,
} from '../helpers/mockTransport.js';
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
    const first = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const second = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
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
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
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

    mock.respond('Info', (request) => ({
      data: infoPayload({ id: Number(request.variables['id']) }),
    }));
    await Promise.all([a, b]);
    expect(first.state.data?.species?.id).toBe(1);
    expect(second.state.data?.species?.id).toBe(2);
  });

  it('commits non-incremental network data atomically with fetching: false', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    const observed: Array<{
      readonly name: string | null;
      readonly fetching: boolean;
      readonly source: string | null;
    }> = [];
    store.subscribe((result) => {
      observed.push({
        name: result.data?.species?.name ?? null,
        fetching: result.fetching,
        source: result.source,
      });
    });

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    const beforeResponse = observed.length;

    mock.respond('Info', () => ({ data: infoPayload({ name: 'Bulbasaur' }) }));
    await pending;

    expect(observed.slice(beforeResponse)).toEqual([
      { name: 'Bulbasaur', fetching: false, source: 'network' },
    ]);
  });

  it('releases RequestRegistry and controller before notifying so a synchronous NetworkOnly refetch hits the network', async () => {
    const { client: runtime, mock } = client();
    const first = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    const second = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    const refetches: Promise<QueryResult<InfoData>>[] = [];
    first.subscribe((result) => {
      if (
        !result.fetching &&
        result.data?.species?.name === 'Bulbasaur' &&
        refetches.length === 0
      ) {
        refetches.push(first.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' }));
      }
    });
    second.subscribe(() => {});

    let responseCount = 0;
    mock.respond('Info', () => {
      responseCount += 1;
      return {
        data: infoPayload({ name: responseCount === 1 ? 'Bulbasaur' : 'Ivysaur' }),
      };
    });

    const a = first.send({ variables: INFO_VARIABLES });
    const b = second.send({ variables: INFO_VARIABLES });
    await Promise.all([a, b]);
    expect(refetches).toHaveLength(1);
    await Promise.all(refetches);

    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(first.state.data?.species?.name).toBe('Ivysaur');
    expect(first.state.fetching).toBe(false);
  });
});

/**
 * The read a navigation does not start: it finds an identical request already in flight, shares it,
 * and learns that request's **first payload** (§7.13) without waiting for the stream to end. That is
 * the whole reason the hook exists: a route loader settles at the first payload of a `@defer`
 * response, so a read that joins the loader's own request has to be able to do the same.
 */
describe('behaviour 3b: a read that joins an in-flight request', () => {
  it('shares one one-shot read between two callers and answers both with the same data', async () => {
    const { client: runtime, mock } = client();

    const first = runtime.query(infoArtifact(), { variables: INFO_VARIABLES });
    const second = runtime.query(infoArtifact(), { variables: INFO_VARIABLES });
    await flush();

    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    mock.respond('Info', () => ({ data: infoPayload({ moveName: 'joined' }) }));

    const [a, b] = await Promise.all([first, second]);
    expect(requestsFor(mock, 'Info')).toHaveLength(1);
    expect(firstMoveName(a.data)).toBe('joined');
    expect(firstMoveName(b.data)).toBe('joined');
  });

  it('hands both readers the first payload of the streaming response, then the whole response', async () => {
    const stream = parkedStream();
    const runtime = createClient({ fetch: stream.fetch });
    const artifact = deferredMessageArtifact();
    const seen: QueryResult[] = [];
    const onFirstPayload = (result: QueryResult): void => {
      seen.push(result);
    };

    const warm = runtime.query(artifact, { onFirstPayload });
    await flush();
    expect(stream.count()).toBe(1);

    const joined = runtime.query(artifact, { onFirstPayload });
    await flush();
    expect(stream.count()).toBe(1);

    stream.answer({ message: 'from the warm' });
    await flush();

    expect(stream.count()).toBe(1);
    expect(seen).toHaveLength(2);
    for (const result of seen) {
      expect(result.hasNext).toBe(true);
      expect(result.deferred).toEqual({ extra: 'pending' });
      expect(result.data).toMatchObject({ message: 'from the warm' });
    }

    stream.release({ path: [], data: { extra: 'patched' }, label: 'extra', hasNext: false });
    const [warmResult, joinedResult] = await Promise.all([warm, joined]);

    expect(stream.count()).toBe(1);
    expect(warmResult.hasNext).toBe(false);
    expect(warmResult.data).toMatchObject({ message: 'from the warm', extra: 'patched' });
    expect(joinedResult.data).toMatchObject({ message: 'from the warm', extra: 'patched' });
    expect(joinedResult.deferred).toEqual({ extra: 'ready' });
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

    mock.respond('Info', () => ({ data: infoPayload() }));
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    const result = await store.send({ variables: INFO_VARIABLES });
    expect(result.errors).toBeNull();
    expect(result.data?.species?.name).toBe('Bulbasaur');
  });
});

/** The masked result of `query DeferredMessage { message extra }`. */
interface DeferredMessage {
  readonly message: string;
  readonly extra?: string;
}

/**
 * `... @defer(label: "extra")` at the root, which is the shape an inline deferred fragment has in a
 * composed route document: the root object exists on the first payload and one response key arrives
 * in a patch.
 */
const EXTRA_DEFER = { label: 'extra', path: [], kind: 'fragment' as const, fragment: 'Extra' };

const nested = (type: string, keyRaw: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({
  type,
  modifiers: type,
  keyRaw,
  visible: true,
  ...extra,
});

/** `query DeferredMessage { message extra }`, with `extra` deferred behind `@defer(label: "extra")`. */
function deferredMessageArtifact(): Artifact<'query', DeferredMessage> {
  return {
    name: 'DeferredMessage',
    kind: 'query',
    hash: 'deferred-message-hash',
    raw: 'query DeferredMessage { message ... @defer(label: "extra") { extra } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    deferred: [EXTRA_DEFER],
    selection: {
      fields: {
        message: nested('String!', 'message'),
        extra: nested('String', 'extra', { defer: EXTRA_DEFER }),
      },
    },
  };
}

/** A transport whose one response is answered in two steps by the test. */
interface ParkedStream {
  readonly fetch: TransportFn;
  /** How many wire requests were issued. */
  count(): number;
  /** Answers the parked request with a first payload that announces one more part. */
  answer(data: Readonly<Record<string, unknown>>): void;
  /** Delivers the deferred patch, ending the response. */
  release(patch: IncrementalPatch): void;
}

/** Parks every request, so the test owns both the first payload and the patch that follows it. */
function parkedStream(): ParkedStream {
  const waiting: ((response: TransportResponse) => void)[] = [];
  const queued: ((patch: IncrementalPatch) => void)[] = [];
  let calls = 0;

  const fetch: TransportFn = () => {
    calls += 1;
    return new Promise<TransportResponse>((resolve) => {
      waiting.push(resolve);
    });
  };

  return {
    fetch,
    count: () => calls,
    answer(data) {
      const resolve = waiting.shift();
      resolve?.({
        data,
        hasNext: true,
        patches: (async function* stream(): AsyncGenerator<IncrementalPatch> {
          const patch = await new Promise<IncrementalPatch>((settle) => {
            queued.push(settle);
          });
          yield patch;
        })(),
      });
    },
    release(patch) {
      const settle = queued.shift();
      settle?.(patch);
    },
  };
}
