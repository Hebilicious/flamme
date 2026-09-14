/**
 * Proof: a subscription receives a frame, and the frame reaches the cache every reader shares.
 *
 * The app declares one subscription (`src/proofs/ProofFrames.gql`) and nothing in the app opens it, so
 * the check supplies the frames: it builds a client through the app's own `createDocsClient`, with the
 * app's own cache and cache keys, and passes `subscribe` a transport that delivers two payloads. That
 * transport is the only part the app does not already have, because the docs app has no server to
 * stream from.
 *
 * Three facts are measured:
 *
 *   1. the mounted `useSubscription` reports `connected` once the transport accepted;
 *   2. the handle's `data` is the **last** frame, not the first;
 *   3. the payload was written into the normalized cache, which is what makes it worth having: the
 *      record is there, read back under the key `flamme.config.ts` gives `Frame`.
 */

import type { SubscribeFn } from '@flamme/runtime';

import FrameProbe from '../FrameProbe.vue';
import { mountProbe } from '../probe.js';
import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

/** The key field of the harness frame, from `flamme.config.ts` (`Frame: { keys: ['sequence'] }`). */
const SEQUENCE = 7;
/** The two payloads the transport delivers, so "the last frame" is distinguishable from the first. */
const FRAMES = [
  { sequence: SEQUENCE, title: 'first frame' },
  { sequence: SEQUENCE, title: 'second frame' },
] as const;

/** The frame as the cache holds it, or `null` when the write never happened. */
function readFrame(client: ProofClient): { readonly sequence: number; readonly title: string } | null {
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

/** One reported line, parsed back out of the probe's own text. */
function field(lines: readonly string[], name: string): string | null {
  const line = lines.find((entry) => entry.startsWith(`${name}=`));
  return line === undefined ? null : line.slice(name.length + 1);
}

export const subscriptionReceivesFrame: ProofCheck = async (host): Promise<ProofOutcome> => {
  /** Every frame the transport delivered, so the check can show it delivered them all. */
  const delivered: string[] = [];
  let closed = false;
  const subscribe: SubscribeFn = (_request, handlers): (() => void) => {
    for (const frame of FRAMES) {
      delivered.push(frame.title);
      handlers.next({ data: { proofFrame: { __typename: 'Frame', ...frame } } });
    }
    return () => {
      closed = true;
    };
  };

  const client = await host.createClient({
    key: 'proof.subscription',
    adapter: host.memoryAdapter(),
    online: () => true,
    subscribe,
  });
  try {
    const probe = await mountProbe(client.client, FrameProbe, { sequence: SEQUENCE });
    let lines: readonly string[] = [];
    let frame: ReturnType<typeof readFrame> = null;
    try {
      lines = probe.log.values;
      frame = readFrame(client);
    } finally {
      probe.unmount();
    }
    const connected = field(lines, 'connected');
    const last = field(lines, 'frame');
    // The probe reports the handle's four fields; what the claim is about is the frame inside them,
    // because the payload is what the cache is written from.
    const parsed: unknown = last === null ? null : JSON.parse(last);
    const reported =
      typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'proofFrame') : null;
    const ok =
      delivered.length === FRAMES.length &&
      connected === 'true' &&
      reported !== null &&
      JSON.stringify(reported) === JSON.stringify(FRAMES.at(-1)) &&
      frame?.title === FRAMES.at(-1)?.title &&
      closed;
    return {
      ok,
      observed:
        `the transport delivered ${JSON.stringify(delivered)}; the handle reported ` +
        `connected=${String(connected)} and frame=${String(last)}; the cache holds ` +
        `${JSON.stringify(frame)}; the socket was closed=${String(closed)}`,
    };
  } finally {
    client.dispose();
  }
};
