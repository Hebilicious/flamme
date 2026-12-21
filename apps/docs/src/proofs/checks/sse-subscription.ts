/**
 * Proof: a subscription runs over graphql-sse, and the frames it streams reach the cache.
 *
 * The docs app has no subscription server, so the check supplies the two halves a server would: a
 * `fetch` that answers with a real `text/event-stream` body, and the transport itself, built with
 * `createSseTransport` exactly as an app builds it. The client, the cache, the cache keys, the
 * compiled `ProofFrames` subscription and `useSubscription` are the app's own.
 *
 * Four facts are measured:
 *
 *   1. the request is one `POST` carrying the document, its variables and `accept: text/event-stream`;
 *   2. the frame the stream delivers is the mounted handle's data;
 *   3. the payload was written into the normalized cache under the key the config gives `Frame`;
 *   4. the transport is idle again once the server sent `complete`.
 */

import { createSseTransport, type FetchLike } from '@flamme-graphql/runtime';

import FrameProbe from '../FrameProbe/FrameProbe.vue';
import { mountProbe } from '../probe.js';
import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The key field of the harness frame, from `flamme.config.ts` (`Frame: { keys: ['sequence'] }`). */
const SEQUENCE = 11;
/** The one frame the stream delivers, so "the handle's data" is unambiguous. */
const FRAME = { sequence: SEQUENCE, title: 'sse frame' } as const;

/** One request as the fake endpoint saw it. */
interface SeenRequest {
  readonly method: string;
  readonly accept: string | null;
  readonly body: string;
}

/** The `accept` header of a request init, whatever case the transport wrote it in. */
function acceptOf(init: RequestInit): string | null {
  const headers = init.headers;
  if (headers === undefined || headers === null) {
    return null;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'accept') {
      return value;
    }
  }
  return null;
}

/** The frame as the cache holds it, or `null` when the write never happened. */
function readFrame(
  client: ProofClient,
): { readonly sequence: number; readonly title: string } | null {
  const read = client.client.cache.read<{ readonly sequence?: number; readonly title?: string }>({
    selection: {
      fields: {
        sequence: { type: 'Int', modifiers: 'Int!', keyRaw: 'sequence', visible: true },
        title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
      },
    },
    parent: `Frame:${String(SEQUENCE)}`,
    variables: {},
  });
  if (!read.hasData) {
    return null;
  }
  const sequence = read.data?.sequence;
  const title = read.data?.title;
  return typeof sequence === 'number' && typeof title === 'string' ? { sequence, title } : null;
}

/** The last reported value of one field: the log keeps the whole history, oldest first. */
function field(lines: readonly string[], name: string): string | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line !== undefined && line.startsWith(`${name}=`)) {
      return line.slice(name.length + 1);
    }
  }
  return null;
}

/** Waits for a condition the stream satisfies asynchronously, up to a short deadline. */
async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      return false;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- polling a stream that arrives in chunks
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return true;
}

export const subscriptionRunsOverSse: ProofCheck = async (host): Promise<ProofOutcome> => {
  const seen: SeenRequest[] = [];
  const events =
    `event: next\ndata: ${JSON.stringify({ data: { proofFrame: { __typename: 'Frame', ...FRAME } } })}\n\n` +
    'event: complete\ndata: \n\n';
  const recordRequest = (init: RequestInit): void => {
    seen.push({
      method: init.method ?? 'GET',
      accept: acceptOf(init),
      body: typeof init.body === 'string' ? init.body : '',
    });
  };
  const sseEndpoint =
    host.sseUrl === undefined ? '/graphql/stream' : `${host.sseUrl}?op=ProofFrames`;
  const fetchImpl: FetchLike =
    host.sseUrl !== undefined
      ? async (input, init) => {
          recordRequest(init);
          const requestBody = typeof init.body === 'string' ? init.body : '{}';
          const parsed: unknown = JSON.parse(requestBody);
          const query =
            typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'query') : null;
          const variables =
            typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'variables') : null;
          let status = 0;
          let responseBody: string | undefined;
          try {
            const response = await fetch(input, init);
            status = response.status;
            if (host.recordTrace !== undefined) {
              responseBody = await response.clone().text();
            }
            return response;
          } finally {
            host.recordTrace?.({
              operationName: 'ProofFrames',
              rootType: 'Subscription',
              variables:
                typeof variables === 'object' && variables !== null && !Array.isArray(variables)
                  ? { ...variables }
                  : {},
              ...(typeof query === 'string' ? { query } : {}),
              transport: 'http',
              endpoint: sseEndpoint,
              status,
              ...(responseBody === undefined ? {} : { responseBody }),
            });
          }
        }
      : async (_input, init) => {
          recordRequest(init);
          const bytes = new TextEncoder().encode(events);
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          });
          return new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        };

  const transport = createSseTransport({
    url: sseEndpoint,
    fetch: fetchImpl,
    reconnect: false,
    jitter: false,
  });
  const client = await host.createClient({
    key: 'proof.sse',
    adapter: host.memoryAdapter(),
    online: () => true,
    subscribe: transport,
    usesSseEndpoint: host.sseUrl !== undefined,
  });
  try {
    const probe = await mountProbe(client.client, FrameProbe, { sequence: SEQUENCE });
    let frame: ReturnType<typeof readFrame> = null;
    try {
      await waitFor(() => readFrame(client) !== null);
      frame = readFrame(client);
    } finally {
      probe.unmount();
    }
    const first = seen[0];
    const body: unknown = first === undefined ? null : JSON.parse(first.body);
    const document = typeof body === 'object' && body !== null ? Reflect.get(body, 'query') : null;
    const variables =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'variables') : null;
    const operationName =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'operationName') : null;
    const title = field(probe.log.values, 'frame');
    const parsed: unknown = title === null ? null : JSON.parse(title);
    const reported =
      typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'proofFrame') : null;
    const requestOk =
      seen.length === 1 &&
      first?.method === 'POST' &&
      first.accept === 'text/event-stream' &&
      typeof document === 'string' &&
      document.includes('subscription ProofFrames') &&
      JSON.stringify(variables) === JSON.stringify({ sequence: SEQUENCE });
    const frameOk =
      reported !== null &&
      JSON.stringify(reported) === JSON.stringify(FRAME) &&
      frame?.title === FRAME.title;
    const idleOk = transport.active === 0;
    const ok = requestOk && frameOk && idleOk;
    const opLabel = typeof operationName === 'string' ? operationName : 'ProofFrames';
    return {
      ok,
      observed: ok
        ? `createSseTransport sent 1 POST (${opLabel}) requesting text/event-stream, delivered "${FRAME.title}" to useSubscription and normalized cache record Frame:${String(SEQUENCE)}, and returned to idle on stream completion.`
        : `SSE check failed: ${String(seen.length)} request(s), cached frame="${frame?.title ?? 'missing'}", transport active=${String(transport.active)}.`,
      metrics: [
        { label: 'HTTP request', value: `${first?.method ?? 'none'} (SSE)` },
        { label: 'Streamed frame', value: frame?.title ?? 'missing' },
        {
          label: 'Cache record',
          value: frame === null ? 'missing' : `Frame:${String(frame.sequence)}`,
        },
        {
          label: 'After complete',
          value: idleOk ? 'Idle (0 active)' : `${String(transport.active)} active`,
        },
      ],
      steps: [
        {
          label: 'Open GraphQL-over-SSE POST stream',
          detail: requestOk
            ? `Sent 1 POST with Accept: text/event-stream carrying ${opLabel} (sequence: ${String(SEQUENCE)}).`
            : `SSE request did not match expected POST with text/event-stream header and ProofFrames document.`,
          ok: requestOk,
        },
        {
          label: 'Deliver streamed frame to handle and normalized cache',
          detail: frameOk
            ? `useSubscription received "${FRAME.title}" and cached it under Frame:${String(SEQUENCE)}.`
            : `Handle or cache did not match expected frame "${FRAME.title}".`,
          ok: frameOk,
        },
        {
          label: 'Close transport cleanly on complete event',
          detail: idleOk
            ? 'Transport returned to 0 active streams after receiving event: complete.'
            : `Transport still reported ${String(transport.active)} active stream(s).`,
          ok: idleOk,
        },
      ],
    };
  } finally {
    transport.dispose();
    client.dispose();
  }
};
