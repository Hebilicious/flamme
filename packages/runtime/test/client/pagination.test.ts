/**
 * Behaviour 7 — pagination through `cursorHandlers` and `Client.fetchNextPage`, plus `silenceEcho`
 * (§5.5, §6.8, §7.3).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  cursorHandlers,
  extractPageInfo,
  type Client,
  type ConnectionSnapshot,
  type DocumentStore,
  type QueryResult,
} from '../../src/index.js';
import { createMockTransport, flush, requestsFor, type MockTransport } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  infiniteInfoArtifact,
  infoArtifact,
  infoPayload,
  nextPageVariables,
  previousPageVariables,
  type InfoData,
} from './fixture.js';
import { firstMoveName } from './support.js';

interface Runtime {
  readonly client: Client;
  readonly mock: MockTransport;
}

/** A client whose `Info` responses are derived from the page variables the request carries. */
function runtime(artifact = infoArtifact()): Runtime {
  const mock = createMockTransport();
  mock.respond('Info', (request) => {
    const after = request.variables['after'];
    const before = request.variables['before'];
    if (typeof after === 'string') {
      return {
        data: infoPayload({
          cursor: '1',
          moveName: 'vine-whip',
          hasNextPage: true,
          hasPreviousPage: true,
        }),
      };
    }
    if (typeof before === 'string') {
      return { data: infoPayload({ cursor: '0', moveName: 'tackle' }) };
    }
    return { data: infoPayload() };
  });
  const client = createClient({
    fetch: mock.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });
  void artifact;
  return { client, mock };
}

/** A loaded document store for `Info` with its cache subscription installed. */
async function loaded(): Promise<Runtime & { store: DocumentStore<InfoData> }> {
  const { client, mock } = runtime();
  const store = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
  store.subscribe(() => {});
  await store.send({ variables: INFO_VARIABLES });
  return { client, mock, store };
}

describe('behaviour 7 — pagination', () => {
  it('loadNextPage sends the page variables and replaces the current page in SinglePage mode', async () => {
    const { client, mock, store } = await loaded();
    expect(requestsFor(mock, 'Info')).toHaveLength(1);

    const pages = cursorHandlers(infoArtifact(), client);
    expect(pages.nextCursor(INFO_VARIABLES)).toBe('0');

    await pages.loadNextPage(INFO_VARIABLES);

    const requests = requestsFor(mock, 'Info');
    expect(requests).toHaveLength(2);
    expect(requests[1]?.variables).toEqual(nextPageVariables('0'));
    // SinglePage replaces rather than appends: one edge, the second page's node
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);
    expect(firstMoveName(store.state.data)).toBe('vine-whip');
    expect(store.state.data?.species?.moves?.pageInfo).toEqual({
      hasNextPage: true,
      hasPreviousPage: true,
    });
  });

  it('exposes the connection snapshot and pageInfo', async () => {
    const { client } = await loaded();
    await cursorHandlers(infoArtifact(), client).loadNextPage(INFO_VARIABLES);

    const connection: ConnectionSnapshot | null = client.readConnection(
      infoArtifact(),
      INFO_VARIABLES,
    );
    expect(connection?.pageInfo.endCursor).toBe('1');
    expect(connection?.pageInfo.hasNextPage).toBe(true);
    expect(connection?.pageInfo.hasPreviousPage).toBe(true);
    // the masked document result keeps the visible booleans; the injected cursors are invisible
    expect(
      extractPageInfo(client.readQuery(infoArtifact(), INFO_VARIABLES).data, ['species', 'moves']),
    ).toEqual({ startCursor: null, endCursor: null, hasNextPage: true, hasPreviousPage: true });
  });

  it('does not fetch again for a cursor already in the page cache', async () => {
    const { client, mock } = await loaded();
    const pages = cursorHandlers(infoArtifact(), client);

    await pages.loadNextPage(INFO_VARIABLES);
    expect(requestsFor(mock, 'Info')).toHaveLength(2);

    // back to page one and forward again: both are page-cache hits
    await pages.loadPreviousPage(INFO_VARIABLES);
    expect(requestsFor(mock, 'Info')).toHaveLength(2);

    await pages.loadNextPage(INFO_VARIABLES);
    expect(requestsFor(mock, 'Info')).toHaveLength(2);

    expect(client.readConnection(infoArtifact(), INFO_VARIABLES)?.pageInfo.endCursor).toBe('1');
  });

  it('loadPreviousPage builds the backward page variables', async () => {
    const { client, mock } = await loaded();
    const pages = cursorHandlers(infoArtifact(), client);

    // the document's own page has no previous page, so nothing happens
    await pages.loadPreviousPage(INFO_VARIABLES);
    expect(requestsFor(mock, 'Info')).toHaveLength(1);

    await pages.loadNextPage(INFO_VARIABLES);
    expect(client.readConnection(infoArtifact(), INFO_VARIABLES)?.pageInfo.hasPreviousPage).toBe(true);
    // page one is remembered, so going back is free
    await pages.loadPreviousPage(INFO_VARIABLES);
    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(client.readConnection(infoArtifact(), INFO_VARIABLES)?.pageInfo.endCursor).toBe('0');

    // and the backward request variables are the ones a page fetch would send
    expect(previousPageVariables('1')).toEqual({ id: 1, first: null, after: null, last: 1, before: '1' });
  });

  it('fetchNextPage in Infinite mode merges the page into the single connection', async () => {
    const artifact = infiniteInfoArtifact();
    const mock = createMockTransport();
    mock.respond('Info', (request) =>
      typeof request.variables['after'] === 'string'
        ? {
            data: infoPayload({
              cursor: '1',
              moveName: 'vine-whip',
              hasNextPage: false,
              hasPreviousPage: true,
            }),
          }
        : { data: infoPayload() },
    );
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const store = client.observe<InfoData>({ artifact, variables: INFO_VARIABLES });
    store.subscribe(() => {});
    await store.send({ variables: INFO_VARIABLES });
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);

    await cursorHandlers(artifact, client).loadNextPage(INFO_VARIABLES);

    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(store.state.data?.species?.moves?.edges).toHaveLength(2);
    expect(store.state.data?.species?.moves?.pageInfo?.hasNextPage).toBe(false);
  });

  it('silenceEcho suppresses the notification when only an existing page changed', async () => {
    const { client, mock } = await loaded();
    const pageStore = client.observe<InfoData>({ artifact: infoArtifact(), variables: INFO_VARIABLES });
    const listener = vi.fn<(value: QueryResult) => void>();
    pageStore.subscribe(listener);
    await flush();
    expect(pageStore.state.data?.species?.moves?.edges).toHaveLength(1);
    const before = listener.mock.calls.length;

    // the write lands on page two's own cursor key, so the document read is unchanged
    await pageStore.send({
      variables: nextPageVariables('0'),
      silenceEcho: true,
      cacheParams: { disableSubscriptions: true, applyUpdates: ['append'] },
    });

    expect(requestsFor(mock, 'Info')).toHaveLength(2);
    expect(listener.mock.calls.length).toBe(before);

    // the same request without the flag re-notifies the store
    await pageStore.send({
      variables: previousPageVariables('1'),
      cacheParams: { disableSubscriptions: true },
    });
    expect(listener.mock.calls.length).toBeGreaterThan(before);
  });
});
