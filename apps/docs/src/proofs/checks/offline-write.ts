/**
 * Proof 2: an offline write survives a reload and replays exactly once.
 *
 * Every fact in the claim is measured, and each one is falsifiable on its own:
 *
 *   1. a client built **offline** (`online: () => false`) queues a `RecordProofWrite` mutation:
 *      `mutate()` answers `queued`, the queue has one entry carrying the optimistic note, and the
 *      shared transport was not asked to send anything;
 *   2. a **new** client over the same adapter and key - a reload - still has one pending write and the
 *      same optimistic note, which is what "survives a reload" means;
 *   3. connectivity returns and `flush()` drains the queue: the server the two clients share
 *      (`createDocsSource`, the app's transport source) records **exactly one** write, the transport
 *      saw exactly one mutation request, and nothing is pending any more.
 *
 * The transport is the same instance across the reload, as a server is; the client is a new one, as a
 * reload is. That is what makes "exactly once" checkable rather than asserted: a second replay would
 * be a second entry in `source.writes`.
 */

import type { StoredMutation } from '@flamme/local';
import { graphql } from '$flamme';

import { createDocsSource, createLocalTransport } from '../../transport.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The mutation: the harness write. It is the app's schema, compiled by the app's compiler. */
const RecordProofWrite = graphql(`
	mutation RecordProofWrite($id: String!, $note: String!) {
		recordProofWrite(id: $id, note: $note) {
			id
			note
			at
		}
	}
`);

/** The optimistic note a queued entry carries, or `null` when it carries none. */
function optimisticNote(queue: readonly StoredMutation[]): string | null {
  const payload: unknown = queue[0]?.optimistic?.['recordProofWrite'];
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const note: unknown = Reflect.get(payload, 'note');
  return typeof note === 'string' ? note : null;
}

export const offlineWriteReplaysOnce: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const server = createLocalTransport(source);
  const adapter = host.adapter();
  const connectivity = { online: false };
  const stamp = Date.now();
  const key = `proof.offline-write.${String(stamp)}`;
  const id = `proof-write-${String(stamp)}`;
  const note = `offline write at ${String(stamp)}`;

  const before = await host.createClient({
    transport: server,
    adapter,
    key,
    online: () => connectivity.online,
  });
  let queued = false;
  let queuedNote: string | null = null;
  let pendingOffline = 0;
  let requestsOffline = 0;
  try {
    const outcome = await before.local?.mutate(RecordProofWrite, {
      variables: { id, note },
      optimistic: { recordProofWrite: { id, note, at: 0 } },
    });
    queued = outcome?.status === 'queued';
    pendingOffline = before.local?.status.pending ?? 0;
    queuedNote = optimisticNote(before.local?.queue ?? []);
    requestsOffline = before.requests().length;
  } finally {
    before.dispose();
  }

  // The reload: a new client, the same device (the adapter) and the same server (the transport).
  const after = await host.createClient({
    transport: server,
    adapter,
    key,
    online: () => connectivity.online,
  });
  try {
    const pendingAfterReload = after.local?.status.pending ?? 0;
    const survivedNote = optimisticNote(after.local?.queue ?? []);
    const writesBeforeFlush = source.writes.length;

    connectivity.online = true;
    await after.local?.flush();

    const serverWrites = source.writes.length;
    const mutationRequests = after
      .requests()
      .filter((request) => request.operationName === 'RecordProofWrite').length;
    const pendingAfterFlush = after.local?.status.pending ?? 0;
    const recorded = source.writes[0]?.note ?? null;

    const ok =
      queued &&
      queuedNote === note &&
      pendingOffline === 1 &&
      requestsOffline === 0 &&
      pendingAfterReload === 1 &&
      survivedNote === note &&
      writesBeforeFlush === 0 &&
      serverWrites === 1 &&
      mutationRequests === 1 &&
      pendingAfterFlush === 0 &&
      recorded === note;
    return {
      ok,
      observed:
        `offline: queued=${String(queued)}, pending=${String(pendingOffline)}, ` +
        `optimistic note=${JSON.stringify(queuedNote)}, requests=${String(requestsOffline)}; ` +
        `after reload: pending=${String(pendingAfterReload)}, note=${JSON.stringify(survivedNote)}; ` +
        `server writes before flush=${String(writesBeforeFlush)}; after flush: ` +
        `writes=${String(serverWrites)}, mutation requests=${String(mutationRequests)}, ` +
        `recorded note=${JSON.stringify(recorded)}, pending=${String(pendingAfterFlush)}`,
    };
  } finally {
    after.dispose();
  }
};
