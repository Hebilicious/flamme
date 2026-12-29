/**
 * The transport a Nuxt app's client posts through.
 *
 * It goes through Nuxt's `$fetch`, which is what makes a relative endpoint work on the server: there
 * `$fetch` calls the app's own Nitro route in process instead of opening a socket to itself. Variables
 * containing `File`/`Blob` leaves are encoded as `FormData` per the GraphQL multipart request spec
 * (matching `@flamme-graphql/runtime`). The response is read as a stream and handed to the runtime as
 * a `Response`, so a `@defer`/`@stream` document's `multipart/mixed` answer is parsed incrementally,
 * exactly as in a Vite app.
 */
import {
  HttpError,
  INCREMENTAL_ACCEPT,
  isMultipart,
  readMultipartResponse,
  type FetchHeaders,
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
    readonly body: string | FormData;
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

function isUploadable(value: unknown): value is Blob {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return true;
  }
  return typeof File !== 'undefined' && value instanceof File;
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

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
        const next = visit(entry, `${path}.${String(index)}`);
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
    variables: isPlainRecord(cloned) ? cloned : variables,
    files,
  };
}

function buildMultipartBody(
  operations: Readonly<Record<string, unknown>>,
  files: ReadonlyMap<Blob, readonly string[]>,
): FormData {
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
    if (typeof File !== 'undefined' && file instanceof File) {
      form.append(String(index), file, file.name);
    } else {
      form.append(String(index), file);
    }
  }
  return form;
}

function mergeHeaders(
  ...layers: readonly (Readonly<Record<string, string>> | undefined)[]
): Record<string, string> {
  const keys = new Map<string, string>();
  const out: Record<string, string> = {};
  for (const layer of layers) {
    if (layer === undefined) {
      continue;
    }
    for (const [key, value] of Object.entries(layer)) {
      const lower = key.toLowerCase();
      const previous = keys.get(lower);
      if (previous !== undefined && previous !== key) {
        delete out[previous];
      }
      keys.set(lower, key);
      out[key] = value;
    }
  }
  return out;
}

function stripContentType(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'content-type') {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Builds the POST transport for one endpoint.
 *
 * `headers` are static base headers (on the server, the incoming request's forwarded headers),
 * `extraHeaders` adds optional static or per-request dynamic headers (such as auth tokens from
 * `flamme:config`), and `fetch` is Nuxt's `$fetch.raw`; a test passes its own.
 */
export function createNuxtTransport(
  endpoint: string,
  headers: Readonly<Record<string, string>>,
  fetch: RawFetch,
  extraHeaders?: FetchHeaders,
): TransportFn {
  return async (request, signal) => {
    const incremental =
      request.artifact.deferred !== undefined &&
      request.artifact.deferred.some((entry) => entry.client !== true);
    const extracted = extractFiles(request.variables);
    const payload = {
      query: request.query,
      variables: extracted.variables,
      operationName: request.operationName,
      ...(request.extensions === undefined ? {} : { extensions: request.extensions }),
    };
    const resolvedExtra =
      typeof extraHeaders === 'function' ? await extraHeaders(request, signal) : extraHeaders;
    const acceptHeader = incremental ? { accept: INCREMENTAL_ACCEPT } : undefined;
    const requestHeaders =
      extracted.files.size > 0
        ? stripContentType(mergeHeaders(headers, acceptHeader, resolvedExtra))
        : mergeHeaders(
            headers,
            { 'content-type': 'application/json' },
            acceptHeader,
            resolvedExtra,
          );
    const body =
      extracted.files.size > 0
        ? buildMultipartBody(payload, extracted.files)
        : JSON.stringify(payload);

    const raw = await fetch(endpoint, {
      method: 'POST',
      headers: requestHeaders,
      body,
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
    const parsed: unknown = await response.json();
    if (!isTransportResponse(parsed)) {
      throw new HttpError(
        `${endpoint} answered a non-object body for ${request.operationName}`,
        response.status,
        JSON.stringify(parsed),
      );
    }
    return parsed;
  };
}
