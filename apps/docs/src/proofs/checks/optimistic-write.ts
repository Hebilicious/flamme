/**
 * Proof: an optimistic write is visible before the server answers.
 *
 * The evidence is a transport that holds the response open, which is the only honest way to be inside
 * the window the claim is about. It is the app's own local transport, called as usual, but for the
 * mutation under test it returns a promise that resolves only when the check releases it. Inside that
 * window the check does what a component does: it reads the record through the client's cache.
 *
 * Three moments are reported, and each one is falsifiable:
 *
 *   1. before the call, the cache holds nothing for the record;
 *   2. during the call, the cache holds the optimistic note while the server has not answered and the
 *      transport has not returned;
 *   3. after the release, the server's note has replaced it.
 *
 * The local transport is asked with `online: () => true`, so the write is not queued: this is the plain
 * optimistic layer, not the offline queue (which `offline-write-replays-once` covers).
 */

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

import { createDocsSource, createLocalTransport } from '../../transport.js';
import { RecordProofWrite } from '../harness-write.js';
import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** A promise and the one call that settles it. */
function deferred(): { readonly promise: Promise<void>; resolve(): void } {
  const box: { resolve: () => void } = { resolve: () => undefined };
  const promise = new Promise<void>((resolve) => {
    box.resolve = resolve;
  });
  return {
    promise,
    resolve: () => {
      box.resolve();
    },
  };
}

/** The one field this proof reads, as the document's own selection describes it. */
const NOTE_SELECTION = {
  fields: {
    note: { type: 'String', modifiers: 'String!', keyRaw: 'note', visible: true },
  },
} as const;

/** The note the cache holds for one harness record, or `null` when it holds nothing. */
function readNote(client: ProofClient, id: string): string | null {
  const read = client.client.cache.read<{ readonly note?: string }>({
    selection: NOTE_SELECTION,
    // `flamme.config.ts` keys `ProofWrite` by `id`, so this is the record the write targets.
    parent: `ProofWrite:${id}`,
    variables: {},
  });
  return read.hasData ? (read.data?.note ?? null) : null;
}

export const optimisticWriteVisibleFirst: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const base = createLocalTransport(source);
  const stamp = Date.now();
  const id = `optimistic-${String(stamp)}`;
  const optimisticNote = `optimistic note ${String(stamp)}`;
  const serverNote = `server note ${String(stamp)}`;

  // Two latches. `reached` resolves when the mutation actually arrives at the transport, which is the
  // moment the optimistic layer is up and the check's window opens; `release` keeps the response on the
  // wire until the check has read the cache.
  const held = deferred();
  const reached = deferred();
  const holding: TransportFn = async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    if (request.operationName !== 'RecordProofWrite') {
      return base(request, signal);
    }
    reached.resolve();
    await held.promise;
    return base({ ...request, variables: { ...request.variables, note: serverNote } }, signal);
  };

  const client = await host.createClient({
    transport: holding,
    key: `proof.optimistic.${String(stamp)}`,
    online: () => true,
  });
  try {
    const before = readNote(client, id);
    const call = client.client.mutate(RecordProofWrite, {
      variables: { id, note: optimisticNote },
      optimistic: { recordProofWrite: { id, note: optimisticNote, at: 0 } },
    });
    // Inside the request's own window: the transport has been reached, so the optimistic layer is up
    // and the response has not been written.
    await reached.promise;
    const during = readNote(client, id);
    const serverWritesDuring = source.writes.length;
    held.resolve();
    await call;
    const after = readNote(client, id);

    const ok =
      before === null &&
      during === optimisticNote &&
      serverWritesDuring === 0 &&
      after === serverNote;
    return {
      ok,
      observed:
        `before the call the cache held ${JSON.stringify(before)}; while the response was held it ` +
        `held ${JSON.stringify(during)} with ${String(serverWritesDuring)} server write(s); after ` +
        `the response it held ${JSON.stringify(after)}`,
    };
  } finally {
    client.dispose();
  }
};
