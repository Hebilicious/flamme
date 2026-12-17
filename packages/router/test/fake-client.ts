/**
 * A fake `Client` that implements the frozen contract by extending the real one and replacing only
 * `query` (the member the adapter drives). The cache, `readQuery` and `cache.subscribe` are the real
 * ones, so the adapter is exercised against the contract rather than against a stub shape.
 */
import { Client } from '@flamme-graphql/runtime';
import type {
  Artifact,
  QueryOptions,
  QueryResult,
} from '@flamme-graphql/runtime';

/** One recorded `client.query` call. */
export interface RecordedQuery {
  readonly artifact: Artifact;
  readonly options: QueryOptions;
}

/** Replaces the fake's answer for one call; `undefined`/an omitted field means "no data, no errors". */
export type Responder = (call: RecordedQuery) => Promise<QueryResult>;

/** A result with no data and no errors (a `CacheOnly` miss shape without the marker). */
export function emptyResult(): QueryResult {
  return {
    data: null,
    errors: null,
    fetching: false,
    partial: false,
    stale: false,
    source: null,
    variables: null,
    extensions: null,
    hasNext: false,
    deferred: {},
  };
}

export class FakeClient extends Client {
  /** Every `query` call the loader made, in order. */
  readonly calls: RecordedQuery[] = [];
  /** The answer for the next call; replaced by a test with `respondWith`. */
  responder: Responder = async () => emptyResult();

  constructor() {
    super({ fetch: async () => ({ data: null }) });
  }

  /** Installs a responder and returns this client for chaining. */
  respondWith(responder: Responder): this {
    this.responder = responder;
    return this;
  }

  override async query<TData>(
    artifact: Artifact<'query', TData>,
    options: QueryOptions = {},
  ): Promise<QueryResult<TData>> {
    const call: RecordedQuery = { artifact, options };
    this.calls.push(call);
    const result = await this.responder(call);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the responder answers for the artifact the caller passed, which carries TData
    return result as QueryResult<TData>;
  }
}
