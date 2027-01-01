/**
 * The HTTP transport seam (§5.1, §12.1).
 *
 * The runtime never assumes a DOM and never imports `graphql`: a `TransportRequest` is a document
 * string plus variables, so this module is the only place that knows how to turn one into an HTTP
 * call. Every failure it maps to the §12.1 taxonomy: a non-2xx response is `HttpError` (FLM3002) and
 * a 2xx body that is not JSON, or an `errors`-only body with no `data` key, is `GraphQLHttpError`
 * (FLM3003). A transport rejection with no response (a socket failure) is left to the client, which
 * wraps it in `NetworkError` (FLM3001).
 *
 * Persisted queries (`TransportRequest.persistedQuery`, `research/answers-report.md` Q4) add one
 * shape: when the marker says `sendDocument: false` the body is
 * `{ variables, operationName, extensions: { persistedQuery: { version: 1, sha256Hash } } }` with no
 * `query` member, and an answer that asks for the document (`PersistedQueryNotFound`,
 * `PersistedQueryNotSupported`, or their `PERSISTED_QUERY_*` codes) is retried exactly once with the
 * full document. The retry happens here rather than in the plugin because an APQ miss is normally a
 * 2xx `errors`-only body, which this transport would otherwise classify as `GraphQLHttpError` before
 * any plugin could see it. Without the marker the body and every error path are byte-identical to
 * the pre-persisted behaviour. `TransportRequest.extensions` (a queued mutation's idempotency key)
 * is merged into the same `extensions` member, so it travels with or without the document. The
 * members merge in a fixed order: `options.body.extensions`, then the request's, then
 * `persistedQuery`, so a static `body.extensions` (a client name) never drops the key or the marker.
 */
import type {
  GraphQLResponseError,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '../client.js';
import { GraphQLHttpError, HttpError } from '../errors.js';
import { INCREMENTAL_ACCEPT, isMultipart } from './accept.js';

declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_UPLOADS: boolean | undefined;
declare const FLAMME_CAP_APQ: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_UPLOADS: boolean = typeof FLAMME_CAP_UPLOADS === 'undefined' || FLAMME_CAP_UPLOADS;
const CAP_APQ: boolean = typeof FLAMME_CAP_APQ === 'undefined' || FLAMME_CAP_APQ;

/** The `fetch` shape this transport needs; injected so tests never touch the network. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Static HTTP headers or a per-request sync/async header resolver. */
export type FetchHeaders =
  | Readonly<Record<string, string>>
  | ((
      request: TransportRequest,
      signal: AbortSignal,
    ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>);

export interface FetchTransportOptions {
  /** The GraphQL endpoint, or a per-request URL resolver. */
  readonly url: string | ((request: TransportRequest) => string);
  /** Defaults to `globalThis.fetch`. */
  readonly fetch?: FetchLike;
  /** Static HTTP headers or a sync/async function returning headers for each request. */
  readonly headers?: FetchHeaders;
  /**
   * Called on every HTTP `Response` received by the transport (including non-2xx responses and APQ
   * miss retries) before the body is read or classified, for inspecting response headers such as
   * rotating CSRF tokens.
   */
  readonly onResponse?: (response: Response, request: TransportRequest) => void | Promise<void>;
  readonly credentials?: RequestCredentials;
  /** Extra body members merged in after `query`/`variables`/`operationName` (client name, …). */
  readonly body?: Readonly<Record<string, unknown>>;
  /** How much of a failing body the error carries. Default 2048 bytes (§12.1). */
  readonly bodyLimit?: number;
  /**
   * Use HTTP GET for `query` operations (mutations and file uploads always use POST).
   *
   * - `false` (default): send all operations via HTTP POST.
   * - `true`: send all `query` operations (including APQ hash-only reads) via HTTP GET with query
   *   string parameters (`query`, `operationName`, `variables`, `extensions`).
   * - `'apq'`: send APQ hash-only `query` reads via HTTP GET, while full-document queries and APQ
   *   miss retries use HTTP POST.
   */
  readonly preferGetForQueries?: boolean | 'apq';
  /** Enable multipart `@defer`/`@stream` transport support. Defaults to `true` unless pruned at build time. */
  readonly incremental?: boolean;
}

/** Builds the `TransportFn` a `Client` is configured with. */
export function createFetchTransport(options: FetchTransportOptions): TransportFn {
  const limit = options.bodyLimit ?? 2048;
  const incrementalEnabled = options.incremental ?? CAP_DEFER;
  return async (request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> => {
    const impl = options.fetch ?? defaultFetch();
    const first = await send(impl, options, request, signal, undefined, incrementalEnabled);
    await options.onResponse?.(first, request);
    if (CAP_APQ && retryAllowed(request)) {
      const text = await safeText(first);
      if (isPersistedQueryMissText(text)) {
        const retryRequest: TransportRequest = {
          ...request,
          persistedQuery: { ...request.persistedQuery!, sendDocument: true },
        };
        const retry = await send(impl, options, retryRequest, signal, true, incrementalEnabled);
        await options.onResponse?.(retry, retryRequest);
        return classify(retry, limit, await safeText(retry));
      }
      return classify(first, limit, text);
    }
    if (CAP_DEFER && incrementalEnabled && isMultipart(first)) {
      const { readTransportResponse } = await import('./incremental.js');
      return readTransportResponse(first, (response, text) => classify(response, limit, text));
    }
    return classify(first, limit, await safeText(first));
  };
}

/** True when this request may be retried once with the full document. */
function retryAllowed(request: TransportRequest): boolean {
  const spec = request.persistedQuery;
  return spec !== undefined && !spec.sendDocument && spec.retryOnNotFound;
}

/** One HTTP round trip: multipart FormData for uploads, GET for eligible queries, or JSON POST. */
async function send(
  impl: FetchLike,
  options: FetchTransportOptions,
  request: TransportRequest,
  signal: AbortSignal,
  document = request.persistedQuery?.sendDocument === true,
  incrementalEnabled = true,
): Promise<Response> {
  const spec = CAP_APQ ? request.persistedQuery : undefined;
  const { extensions: bodyExtensions, ...extra } = options.body ?? {};
  const extensions = {
    ...(isObject(bodyExtensions) ? bodyExtensions : {}),
    ...request.extensions,
    ...(CAP_APQ && spec !== undefined
      ? { persistedQuery: { version: 1, sha256Hash: spec.hash } }
      : {}),
  };
  const persisted = Object.keys(extensions).length === 0 ? {} : { extensions };
  const includeDocument = !CAP_APQ || spec === undefined || document;

  const extracted = CAP_UPLOADS ? extractFiles(request.variables) : null;
  const variables =
    extracted !== null && extracted.files.size > 0 ? extracted.variables : request.variables;
  const payload = includeDocument
    ? {
        query: request.query,
        variables,
        operationName: request.operationName,
        ...extra,
        ...persisted,
      }
    : {
        variables,
        operationName: request.operationName,
        ...extra,
        ...persisted,
      };

  const hasServerIncremental =
    CAP_DEFER &&
    incrementalEnabled &&
    request.artifact.deferred !== undefined &&
    request.artifact.deferred.some((entry) => entry.client !== true);
  const acceptHeader = CAP_DEFER && hasServerIncremental ? { accept: INCREMENTAL_ACCEPT } : {};
  const transportHeaders =
    typeof options.headers === 'function'
      ? await options.headers(request, signal)
      : options.headers;
  const customHeaders = mergeHeaders(transportHeaders, request.headers);
  const url = typeof options.url === 'function' ? options.url(request) : options.url;

  if (CAP_UPLOADS && extracted !== null && extracted.files.size > 0) {
    return sendMultipart(
      impl,
      url,
      options,
      payload,
      extracted.files,
      acceptHeader,
      customHeaders,
      signal,
    );
  }

  if (shouldUseGet(options.preferGetForQueries, request, includeDocument)) {
    return sendGet(
      impl,
      url,
      options,
      request,
      extensions,
      extra,
      includeDocument,
      acceptHeader,
      customHeaders,
      signal,
    );
  }

  return impl(url, {
    method: 'POST',
    headers: mergeHeaders({ 'content-type': 'application/json', ...acceptHeader }, customHeaders),
    body: JSON.stringify(payload),
    signal,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
  });
}

function shouldUseGet(
  preferGet: boolean | 'apq' | undefined,
  request: TransportRequest,
  includeDocument: boolean,
): boolean {
  if (request.artifact.kind !== 'query') {
    return false;
  }
  if (preferGet === true) {
    return !CAP_APQ || !includeDocument || request.persistedQuery === undefined;
  }
  if (CAP_APQ && preferGet === 'apq') {
    return request.persistedQuery !== undefined && !includeDocument;
  }
  return false;
}

/** Sends a GraphQL query over HTTP GET with query-string parameters per GraphQL-over-HTTP / APQ. */
function sendGet(
  impl: FetchLike,
  url: string,
  options: FetchTransportOptions,
  request: TransportRequest,
  extensions: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>>,
  includeDocument: boolean,
  acceptHeader: Readonly<Record<string, string>>,
  customHeaders: Readonly<Record<string, string>> | undefined,
  signal: AbortSignal,
): Promise<Response> {
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const path = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const params = new URLSearchParams(queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1));

  if (includeDocument) {
    params.set('query', request.query);
  }
  if (request.operationName.length > 0) {
    params.set('operationName', request.operationName);
  }
  if (Object.keys(request.variables).length > 0) {
    params.set('variables', JSON.stringify(request.variables));
  }
  if (Object.keys(extensions).length > 0) {
    params.set('extensions', JSON.stringify(extensions));
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) {
      params.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
  }

  const queryString = params.toString();
  const targetUrl = queryString.length === 0 ? `${path}${hash}` : `${path}?${queryString}${hash}`;
  const headers = stripContentType(
    mergeHeaders(
      { accept: 'application/graphql-response+json, application/json', ...acceptHeader },
      customHeaders,
    ),
  );

  return impl(targetUrl, {
    method: 'GET',
    headers,
    signal,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
  });
}

/** Encodes a request containing `File`/`Blob` variables per graphql-multipart-request-spec. */
function sendMultipart(
  impl: FetchLike,
  url: string,
  options: FetchTransportOptions,
  operations: Readonly<Record<string, unknown>>,
  files: ReadonlyMap<Blob, readonly string[]>,
  acceptHeader: Readonly<Record<string, string>>,
  customHeaders: Readonly<Record<string, string>> | undefined,
  signal: AbortSignal,
): Promise<Response> {
  const form = new FormData();
  form.append('operations', JSON.stringify(operations));

  const map: Record<string, readonly string[]> = {};
  const entries = [...files.entries()];
  for (let index = 0; index < entries.length; index += 1) {
    map[String(index)] = entries[index]![1];
  }
  form.append('map', JSON.stringify(map));

  for (let index = 0; index < entries.length; index += 1) {
    const file = entries[index]![0];
    const filename = uploadFilename(file);
    if (filename === undefined) {
      form.append(String(index), file);
    } else {
      form.append(String(index), file, filename);
    }
  }

  const headers = stripContentType(mergeHeaders(acceptHeader, customHeaders));

  return impl(url, {
    method: 'POST',
    headers,
    body: form,
    signal,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
  });
}

/** Merges header maps case-insensitively so later entries override earlier keys regardless of case. */
function mergeHeaders(
  base: Readonly<Record<string, string>> | undefined,
  override: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const source of [base, override]) {
    if (source === undefined) continue;
    for (const [key, value] of Object.entries(source)) {
      const lower = key.toLowerCase();
      const prev = seen.get(lower);
      if (prev !== undefined && prev !== key) delete out[prev];
      seen.set(lower, key);
      out[key] = value;
    }
  }
  return out;
}

/** Drops any `content-type` header (case-insensitive) so GET and `FormData` stay valid. */
function stripContentType(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'content-type') out[key] = value;
  }
  return out;
}

/** `true` when a variable leaf is a `File` or `Blob` that must be uploaded via multipart form data. */
function isUploadable(value: unknown): value is Blob {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return true;
  }
  return typeof File !== 'undefined' && value instanceof File;
}

function uploadFilename(file: Blob): string | undefined {
  if (typeof File !== 'undefined' && file instanceof File) {
    return file.name;
  }
  return undefined;
}

/**
 * Walks `variables` to extract every `File`/`Blob` leaf and replace it with `null` in the cloned
 * JSON-serializable copy, returning a deduplicated `file -> object paths` map.
 */
function extractFiles(variables: Readonly<Record<string, unknown>>): {
  readonly variables: Readonly<Record<string, unknown>>;
  readonly files: Map<Blob, string[]>;
} {
  const files = new Map<Blob, string[]>();

  const visit = (value: unknown, path: string): unknown => {
    if (isUploadable(value)) {
      const existing = files.get(value);
      if (existing === undefined) {
        files.set(value, [path]);
      } else {
        existing.push(path);
      }
      return null;
    }
    if (Array.isArray(value)) {
      let changed = false;
      const cloned = value.map((entry, index) => {
        const next = visit(entry, `${path}.${index}`);
        if (next !== entry) {
          changed = true;
        }
        return next;
      });
      return changed ? cloned : value;
    }
    if (isPlainRecord(value)) {
      let changed = false;
      const cloned: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        const next = visit(entry, `${path}.${key}`);
        if (next !== entry) {
          changed = true;
        }
        cloned[key] = next;
      }
      return changed ? cloned : value;
    }
    return value;
  };

  const cloned = visit(variables, 'variables');
  return {
    variables: isObject(cloned) ? cloned : variables,
    files,
  };
}

/** `true` for a plain object suitable for recursive file extraction (never a `Date`, `Blob`, etc.). */
function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** `true` for a plain object, the only `body.extensions` the transport merges. */
function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Maps one response to the §12.1 taxonomy, reusing the text already read for the miss check. */
function classify(response: Response, limit: number, text: string): TransportResponse {
  if (!response.ok) {
    throw new HttpError(
      `The GraphQL endpoint answered ${response.status} ${response.statusText}.`,
      response.status,
      truncate(text, limit),
      { hint: 'check the endpoint URL and the server logs for this request' },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new GraphQLHttpError(
      'The GraphQL endpoint answered 2xx with a body that is not JSON.',
      response.status,
      truncate(text, limit),
      { cause, hint: 'check that the URL points at a GraphQL endpoint, not at an HTML page' },
    );
  }

  const record = asObject(parsed);
  if (record === null) {
    throw new GraphQLHttpError(
      'The GraphQL endpoint answered 2xx with a JSON body that is not an object.',
      response.status,
      truncate(text, limit),
      { hint: 'a GraphQL response is an object with a data and/or errors member' },
    );
  }

  if (
    !('data' in record) &&
    record['errors'] !== undefined &&
    !isValidErrorsArray(record['errors'])
  ) {
    throw new GraphQLHttpError(
      'The GraphQL endpoint answered 2xx with an invalid errors member and no data key.',
      response.status,
      truncate(text, limit),
      {
        hint: 'a GraphQL response without data must include a non-empty errors array of objects with string messages',
      },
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
}

/** `true` when `value` is a non-empty GraphQL §7.1.2 `errors` array of error objects with string messages. */
function isValidErrorsArray(value: unknown): value is readonly GraphQLResponseError[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => {
      const obj = asObject(entry);
      return obj !== null && typeof obj['message'] === 'string';
    })
  );
}

/** `PersistedQueryNotFound`/`NotSupported`, by message or by the Apollo extension code. */
const PERSISTED_MISS_MESSAGE = /^PersistedQuery(NotFound|NotSupported)$/;
const PERSISTED_MISS_CODE = /^PERSISTED_QUERY_(NOT_FOUND|NOT_SUPPORTED)$/;

/**
 * True when an answer asks for the document instead of executing it. Accepts both
 * a parsed JSON body (the transport's own check) and a `TransportResponse` (the
 * fetch plugin's check for transports that implement APQ themselves).
 */
export function isPersistedQueryMiss(payload: unknown): boolean {
  const record = asObject(payload);
  const errors = record?.['errors'];
  if (!Array.isArray(errors)) {
    return false;
  }
  return errors.some((entry) => {
    const error = asObject(entry);
    if (error === null) {
      return false;
    }
    const message = error['message'];
    if (typeof message === 'string' && PERSISTED_MISS_MESSAGE.test(message)) {
      return true;
    }
    const extensions = asObject(error['extensions']);
    const code = extensions?.['code'];
    return typeof code === 'string' && PERSISTED_MISS_CODE.test(code);
  });
}

/** {@link isPersistedQueryMiss} over an unparsed body; a body that is not JSON is not a miss. */
function isPersistedQueryMissText(text: string): boolean {
  try {
    return isPersistedQueryMiss(JSON.parse(text));
  } catch {
    return false;
  }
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
