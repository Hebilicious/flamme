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

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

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
    parent: `ProofWrite:${id}`,
    variables: {},
  });
  return read.hasData ? (read.data?.note ?? null) : null;
}

export const optimisticWriteVisibleFirst: ProofCheck = async (host): Promise<ProofOutcome> => {
  const source = createDocsSource();
  const base = host.httpTransport ?? createLocalTransport(source);
  const stamp = Date.now();
  const id = `optimistic-${String(stamp)}`;
  const optimisticNote = `optimistic note ${String(stamp)}`;
  const serverNote = `server note ${String(stamp)}`;
  let sentToServer = 0;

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
    sentToServer += 1;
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
    await reached.promise;
    const during = readNote(client, id);
    const serverWritesDuring = sentToServer;
    held.resolve();
    await call;
    const after = readNote(client, id);

    const beforeOk = before === null;
    const duringOk = during === optimisticNote && serverWritesDuring === 0;
    const afterOk = after === serverNote;
    const ok = beforeOk && duringOk && afterOk;
    return {
      ok,
      observed: ok
        ? 'The optimistic note appeared in the cache immediately while the server response was still in flight, then settled cleanly to the server value once the response arrived.'
        : `Cache progression was ${before ?? 'empty'} -> ${during ?? 'empty'} (${String(serverWritesDuring)} server writes) -> ${after ?? 'empty'}.`,
      metrics: [
        { label: 'Before call', value: before === null ? 'Empty' : 'Unexpected value' },
        { label: 'While in flight', value: duringOk ? 'Optimistic visible' : 'Not visible' },
        { label: 'After reply', value: afterOk ? 'Server value settled' : 'Mismatch' },
      ],
      steps: [
        {
          label: 'Confirm record is absent before mutation',
          detail: beforeOk
            ? `Cache contained no entry for ProofWrite:${id}.`
            : `Expected empty cache before mutation, found "${before}".`,
          ok: beforeOk,
        },
        {
          label: 'Read cache while network response is held open',
          detail: duringOk
            ? 'Cache immediately returned the optimistic note while 0 writes had reached the server.'
            : `Expected optimistic note with 0 server writes, saw "${during ?? 'empty'}" and ${String(serverWritesDuring)} server write(s).`,
          ok: duringOk,
        },
        {
          label: 'Release server response and verify reconciliation',
          detail: afterOk
            ? 'Server response replaced the optimistic layer with the authoritative server note.'
            : `Expected server note after reply, found "${after ?? 'empty'}".`,
          ok: afterOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};
