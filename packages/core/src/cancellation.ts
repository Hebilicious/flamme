/** Cancellation of a run that writes files: it stops before the first write or not at all. */

import { setImmediate } from 'node:timers/promises';

/**
 * Rejects with the signal's reason when the run was cancelled.
 *
 * The native compiler blocks the event loop, so an interrupt sent meanwhile is still queued when it
 * returns. Two immediates guarantee one poll for I/O between them, which delivers it.
 */
export async function stopIfCancelled(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    return;
  }
  await setImmediate();
  await setImmediate();
  signal.throwIfAborted();
}

/** True when `error` is the reason `signal` was aborted with. */
export function isCancellation(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && error === signal.reason;
}
