/**
 * Page-side loopback bridge for browser-observable proof HTTP traffic.
 *
 * When the docs service worker controls the tab, live proofs send genuine `window.fetch` POST
 * requests to `/__flamme-proof/**` so every GraphQL query, mutation, persisted-query retry,
 * network error, and SSE stream is inspectable in browser DevTools Network — even offline.
 * The service worker forwards each request back to the issuing tab over a `MessageChannel`,
 * where the proof's own registered handler executes it and returns the HTTP response payload.
 */

import { PROOF_CLIENT_HEADER, PROOF_FETCH } from '../sw-protocol.js';

/** Inbound HTTP request forwarded from the service worker back to this tab. */
export interface ProofHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** HTTP response returned to the service worker for a `/__flamme-proof/**` request. */
export interface ProofHttpReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly networkError?: boolean;
}

/** Per-client handler resolving one `/__flamme-proof/**` HTTP request. */
export type ProofHttpHandler = (request: ProofHttpRequest) => Promise<ProofHttpReply>;

const handlers = new Map<string, ProofHttpHandler>();
let listenerInstalled = false;

function readRecordField(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function readStringField(value: unknown, key: string, fallback: string): string {
  const entry = readRecordField(value, key);
  return typeof entry === 'string' ? entry : fallback;
}

function readHeaders(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      out[key.toLowerCase()] = entry;
    }
  }
  return out;
}

function installBridgeListener(): void {
  if (listenerInstalled || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  listenerInstalled = true;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    if (readRecordField(event.data, 'type') !== PROOF_FETCH) return;
    const port = event.ports[0];
    if (port === undefined) return;
    const headers = readHeaders(readRecordField(event.data, 'headers'));
    const clientId = headers[PROOF_CLIENT_HEADER];
    const handler = clientId === undefined ? undefined : handlers.get(clientId);
    if (handler === undefined) {
      port.postMessage({
        status: 404,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ errors: [{ message: 'Unknown proof client' }] }),
      } satisfies ProofHttpReply);
      return;
    }
    const method = readStringField(event.data, 'method', 'POST');
    const url = readStringField(event.data, 'url', '');
    const body = readStringField(event.data, 'body', '');
    void handler({ method, url, headers, body })
      .then((reply) => {
        port.postMessage(reply);
        return undefined;
      })
      .catch(() => {
        port.postMessage({
          status: 0,
          headers: {},
          body: '',
          networkError: true,
        } satisfies ProofHttpReply);
      });
  });
}

/** Registers a handler for `clientId` and returns a disposer. */
export function registerProofHttpHandler(clientId: string, handler: ProofHttpHandler): () => void {
  installBridgeListener();
  handlers.set(clientId, handler);
  return () => {
    handlers.delete(clientId);
  };
}

/**
 * Resolves to `true` when the service worker controls this page and can intercept
 * `/__flamme-proof/**` HTTP requests. Waits briefly on first visit while the worker activates.
 */
export async function ensureProofServiceWorker(timeoutMs = 1500): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!('serviceWorker' in navigator)) return false;
  installBridgeListener();
  if (navigator.serviceWorker.controller !== null) return true;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      resolve(value);
    };
    const onControllerChange = (): void => {
      if (navigator.serviceWorker.controller !== null) finish(true);
    };
    const timer = setTimeout(() => {
      finish(navigator.serviceWorker.controller !== null);
    }, timeoutMs);
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    void navigator.serviceWorker.ready
      .then(() => {
        if (navigator.serviceWorker.controller !== null) finish(true);
        return undefined;
      })
      .catch(() => {
        finish(false);
      });
  });
}
