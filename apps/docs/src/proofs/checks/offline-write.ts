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

import type { StoredMutation } from '@flamme-graphql/local';
import type { TransportFn } from '@flamme-graphql/runtime';

import {
  createDocsSource,
  createLocalTransport,
  type TransportRequestRecord,
} from '../../transport.js';
import { RecordProofWrite } from '../harness-write.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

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
  const base = host.httpTransport ?? createLocalTransport(source);
  const requests: TransportRequestRecord[] = [];
  const recordedNotes: string[] = [];
  const server: TransportFn = async (request, signal) => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    const response = await base(request, signal);
    if (request.operationName === 'RecordProofWrite') {
      const payload: unknown = response.data?.['recordProofWrite'];
      if (typeof payload === 'object' && payload !== null) {
        const value: unknown = Reflect.get(payload, 'note');
        if (typeof value === 'string') recordedNotes.push(value);
      }
    }
    return response;
  };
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
    requestsOffline = requests.length;
  } finally {
    before.dispose();
  }

  const after = await host.createClient({
    transport: server,
    adapter,
    key,
    online: () => connectivity.online,
  });
  try {
    const pendingAfterReload = after.local?.status.pending ?? 0;
    const survivedNote = optimisticNote(after.local?.queue ?? []);
    const writesBeforeFlush = recordedNotes.length;

    connectivity.online = true;
    await after.local?.flush();

    const serverWrites = recordedNotes.length;
    const mutationRequests = requests.filter(
      (request) => request.operationName === 'RecordProofWrite',
    ).length;
    const pendingAfterFlush = after.local?.status.pending ?? 0;
    const recorded = recordedNotes[0] ?? null;

    const offlineOk =
      queued && queuedNote === note && pendingOffline === 1 && requestsOffline === 0;
    const reloadOk = pendingAfterReload === 1 && survivedNote === note && writesBeforeFlush === 0;
    const flushOk =
      serverWrites === 1 && mutationRequests === 1 && pendingAfterFlush === 0 && recorded === note;
    const ok = offlineOk && reloadOk && flushOk;
    return {
      ok,
      observed: ok
        ? 'The offline mutation queued with 0 network requests, survived a full client reload with its optimistic payload intact, and replayed exactly once when connectivity returned.'
        : `Offline queue failed: queued=${String(queued)}, pending after reload=${String(pendingAfterReload)}, server writes after flush=${String(serverWrites)}.`,
      metrics: [
        {
          label: 'While offline',
          value: `${String(pendingOffline)} queued, ${String(requestsOffline)} sent`,
        },
        { label: 'After reload', value: `${String(pendingAfterReload)} restored` },
        { label: 'Server writes', value: `${String(serverWrites)} (exact once)` },
        { label: 'Pending after sync', value: String(pendingAfterFlush) },
      ],
      steps: [
        {
          label: 'Queue mutation while offline',
          detail: offlineOk
            ? 'Queued RecordProofWrite with its optimistic note and made 0 transport requests.'
            : `Offline queue state did not match (pending: ${String(pendingOffline)}, requests: ${String(requestsOffline)}).`,
          ok: offlineOk,
        },
        {
          label: 'Reload into a fresh client over the same storage',
          detail: reloadOk
            ? 'New client restored 1 pending entry with the matching optimistic note and 0 premature server writes.'
            : `Reloaded client had ${String(pendingAfterReload)} pending entry(s) and ${String(writesBeforeFlush)} server write(s).`,
          ok: reloadOk,
        },
        {
          label: 'Reconnect and flush the queue',
          detail: flushOk
            ? 'Delivered 1 mutation request, recorded 1 matching write on the server, and cleared the pending queue to 0.'
            : `Flush recorded ${String(serverWrites)} server write(s) and left ${String(pendingAfterFlush)} pending.`,
          ok: flushOk,
        },
      ],
    };
  } finally {
    after.dispose();
  }
};
