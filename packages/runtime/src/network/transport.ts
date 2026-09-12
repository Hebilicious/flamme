/**
 * The HTTP transport seam (§5.1, §12.1).
 *
 * The runtime never assumes a DOM and never imports `graphql`: a `TransportRequest` is a document
 * string plus variables, so this module is the only place that knows how to turn one into an HTTP
 * call. Every failure it maps to the §12.1 taxonomy: a non-2xx response is `HttpError` (FLM3002) and
 * a 2xx body that is not JSON, or an `errors`-only body with no `data` key, is `GraphQLHttpError`
 * (FLM3003). A transport rejection with no response (a socket failure) is left to the client, which
 * wraps it in `NetworkError` (FLM3001).
 */
import type {
  GraphQLResponseError,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '../client.js';
import { GraphQLHttpError, HttpError } from '../errors.js';

/** The `fetch` shape this transport needs; injected so tests never touch the network. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface FetchTransportOptions {
  /** The GraphQL endpoint. */
  readonly url: string;
  /** Defaults to `globalThis.fetch`. */
  readonly fetch?: FetchLike;
  readonly headers?: Readonly<Record<string, string>>;
  readonly credentials?: RequestCredentials;
  /** Extra body members merged in after `query`/`variables`/`operationName` (client name, …). */
  readonly body?: Readonly<Record<string, unknown>>;
  /** How much of a failing body the error carries. Default 2048 bytes (§12.1). */
  readonly bodyLimit?: number;
}

/** Builds the `TransportFn` a `Client` is configured with. */
export function createFetchTransport(options: FetchTransportOptions): TransportFn {
  const limit = options.bodyLimit ?? 2048;
  return async (request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> => {
    const impl = options.fetch ?? defaultFetch();
    const body = {
      query: request.query,
      variables: request.variables,
      operationName: request.operationName,
      ...options.body,
    };
    const answer = await impl(options.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: JSON.stringify(body),
      signal,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    });

    if (!answer.ok) {
      const text = truncate(await safeText(answer), limit);
      throw new HttpError(
        `The GraphQL endpoint answered ${answer.status} ${answer.statusText}.`,
        answer.status,
        text,
        { hint: 'check the endpoint URL and the server logs for this request' },
      );
    }

    const text = await safeText(answer);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (cause) {
      throw new GraphQLHttpError(
        'The GraphQL endpoint answered 2xx with a body that is not JSON.',
        answer.status,
        truncate(text, limit),
        { cause, hint: 'check that the URL points at a GraphQL endpoint, not at an HTML page' },
      );
    }

    const record = asObject(parsed);
    if (record === null) {
      throw new GraphQLHttpError(
        'The GraphQL endpoint answered 2xx with a JSON body that is not an object.',
        answer.status,
        truncate(text, limit),
        { hint: 'a GraphQL response is an object with a data and/or errors member' },
      );
    }

    if (!('data' in record) && record['errors'] !== undefined) {
      throw new GraphQLHttpError(
        'The GraphQL endpoint answered 2xx with errors but no data key.',
        answer.status,
        truncate(text, limit),
        { hint: 'the endpoint must answer {"data":null,"errors":[…]} for an execution error' },
      );
    }

    const payload: {
      data?: Readonly<Record<string, unknown>> | null;
      errors?: readonly GraphQLResponseError[] | null;
      extensions?: Readonly<Record<string, unknown>> | null;
    } = {};
    if (record['data'] !== undefined) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the wire body's data is the caller's payload
      payload.data = record['data'] as Readonly<Record<string, unknown>> | null;
    }
    if (record['errors'] !== undefined) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the wire body's errors are the caller's GraphQL error list
      payload.errors = record['errors'] as readonly GraphQLResponseError[] | null;
    }
    if (record['extensions'] !== undefined) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the wire body's extensions are the caller's payload
      payload.extensions = record['extensions'] as Readonly<Record<string, unknown>>;
    }
    return payload;
  };
}

/** `globalThis.fetch` behind a structural carrier (this package has no `node`/`dom` runtime types). */
function defaultFetch(): FetchLike {
  const carrier: FetchCarrier = globalThis;
  const impl = carrier.fetch;
  if (impl === undefined) {
    throw new Error(
      'No global fetch is available. Pass `fetch` to createFetchTransport (or a full TransportFn to createClient).',
    );
  }
  return impl;
}

/** The object view of a parsed body, or `null`; the one place this module narrows `unknown`. */
function asObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a parsed JSON object is a plain record
  return value as Record<string, unknown>;
}

/** Reads a body without letting a stream failure hide the status information. */
async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

interface FetchCarrier {
  readonly Object: unknown;
  readonly fetch?: FetchLike;
}
