/**
 * The transport a Nuxt app's client posts through.
 *
 * It goes through Nuxt's `$fetch`, which is what makes a relative endpoint work on the server: there
 * `$fetch` calls the app's own Nitro route in process instead of opening a socket to itself. The
 * response is read as a stream and handed to the runtime as a `Response`, so a `@defer`/`@stream`
 * document's `multipart/mixed` answer is parsed incrementally, exactly as in a Vite app.
 */
import {
  HttpError,
  INCREMENTAL_ACCEPT,
  isMultipart,
  readMultipartResponse,
  type TransportFn,
  type TransportResponse,
} from '@flamme-graphql/runtime';

/** The part of a `$fetch.raw` response the transport reads; the body is its `_data` member. */
export interface RawFetchResponse {
  readonly status: number;
  readonly headers: Headers;
}

/** The `$fetch.raw` call the transport makes: Nuxt's own on both sides. */
export type RawFetch = (
  request: string,
  options: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
    readonly responseType: 'stream';
    readonly ignoreResponseError: true;
  },
) => Promise<RawFetchResponse>;

/** A JSON body is a transport response when it is an object (all of its fields are optional). */
function isTransportResponse(value: unknown): value is TransportResponse {
  return typeof value === 'object' && value !== null;
}

/** The response body `$fetch` streamed, or `null` when it has none. */
function bodyOf(response: RawFetchResponse): ReadableStream<Uint8Array> | null {
  const data: unknown = Reflect.get(response, '_data');
  return isByteStream(data) ? data : null;
}

/** `true` for the byte stream `$fetch` hands back with `responseType: 'stream'`. */
function isByteStream(value: unknown): value is ReadableStream<Uint8Array> {
  return value instanceof ReadableStream;
}

/**
 * Builds the POST transport for one endpoint.
 *
 * `headers` are added to every request (on the server, the incoming request's forwarded headers),
 * and `fetch` is Nuxt's `$fetch.raw`; a test passes its own.
 */
export function createNuxtTransport(
  endpoint: string,
  headers: Readonly<Record<string, string>>,
  fetch: RawFetch,
): TransportFn {
  return async (request, signal) => {
    const incremental =
      request.artifact.deferred !== undefined && request.artifact.deferred.length > 0;
    const raw = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        ...(incremental ? { accept: INCREMENTAL_ACCEPT } : {}),
      },
      body: JSON.stringify({
        query: request.query,
        variables: request.variables,
        operationName: request.operationName,
      }),
      signal,
      responseType: 'stream',
      ignoreResponseError: true,
    });
    const response = new Response(bodyOf(raw), { status: raw.status, headers: raw.headers });
    if (!response.ok) {
      throw new HttpError(
        `${endpoint} answered ${String(response.status)} for ${request.operationName}`,
        response.status,
        await response.text(),
      );
    }
    if (isMultipart(response)) {
      return readMultipartResponse(response);
    }
    const body: unknown = await response.json();
    if (!isTransportResponse(body)) {
      throw new HttpError(
        `${endpoint} answered a non-object body for ${request.operationName}`,
        response.status,
        JSON.stringify(body),
      );
    }
    return body;
  };
}
