/**
 * Proof: a transport failure reaches the caller as a tagged `NetworkError`, not as a bare message.
 *
 * The check builds a client whose transport rejects the way a real one does when nothing answered: it
 * throws the platform's own failure, not a `NetworkError`. What the caller gets is the runtime's
 * classification of it, which is the value an app branches on (`instanceof NetworkError`, or
 * `error.code`), with the original failure kept as `cause` so nothing is lost.
 *
 * The second half is the payload case. A response whose body the transport could not read as a GraphQL
 * response is an error too, and the same client classifies it as a rejection rather than handing back a
 * `data: null` a caller might mistake for an empty answer.
 */

import { DocPage } from '$flamme';
import { NetworkError } from '@flamme-graphql/runtime';
import type { TransportFn } from '@flamme-graphql/runtime';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the failing read asks for. The failure happens before the content matters. */
const SLUG = 'proofs';

/** `true` for a value carrying a runtime error's `code` field. */
function codeOf(error: unknown): string | null {
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
  return typeof code === 'string' ? code : null;
}

/** `true` when the rejection carries the original failure as its `cause`. */
function causedBy(error: unknown, cause: unknown): boolean {
  const found: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'cause') : null;
  return found === cause;
}

/** Reads the document through one transport and returns the rejection, or `null` when it resolved. */
async function rejectionOf(
  host: Parameters<ProofCheck>[0],
  key: string,
  transport: TransportFn,
): Promise<unknown> {
  const client = await host.createClient({
    key,
    adapter: host.memoryAdapter(),
    transport,
    local: false,
  });
  try {
    await client.client.query(DocPage, { variables: { slug: SLUG } });
    return null;
  } catch (error) {
    return error;
  } finally {
    client.dispose();
  }
}

export const transportFailureIsNetworkError: ProofCheck = async (host): Promise<ProofOutcome> => {
  const original = new TypeError('fetch failed');
  const network = await rejectionOf(host, 'proof.transport.offline', () =>
    Promise.reject(original),
  );
  const errorsOnly = await rejectionOf(host, 'proof.transport.errors', () =>
    Promise.resolve({ data: null, errors: [{ message: 'the server refused the selection' }] }),
  );

  const networkOk =
    network instanceof NetworkError && network.code === 'FLM3001' && causedBy(network, original);
  const errorsOnlyRejected = errorsOnly !== null;
  const errorsOnlyMessage = errorsOnlyMessageOf(errorsOnly);
  const errorsOnlyOk =
    errorsOnlyRejected && errorsOnlyMessage === 'the server refused the selection';
  const ok = networkOk && errorsOnlyOk;
  const networkName = network instanceof Error ? network.name : String(network);
  const networkCode = codeOf(network) ?? 'none';
  const causeKept = causedBy(network, original);
  return {
    ok,
    observed: ok
      ? `A failing transport rejected with ${networkName} (${networkCode}) preserving the original TypeError as cause, and an errors-only GraphQL response rejected with "${errorsOnlyMessage}".`
      : `Transport error check failed: received ${networkName} (${networkCode}, cause kept: ${String(causeKept)}), errors-only rejected=${String(errorsOnlyRejected)}.`,
    metrics: [
      { label: 'Transport error', value: `${networkName} (${networkCode})` },
      { label: 'Original cause', value: causeKept ? 'Preserved' : 'Lost' },
      { label: 'Errors-only payload', value: errorsOnlyOk ? 'Rejected' : 'Unexpected' },
    ],
    steps: [
      {
        label: 'Reject raw transport call with TypeError',
        detail: networkOk
          ? `Wrapped the transport failure as ${networkName} with code ${networkCode} and kept the original TypeError on error.cause.`
          : `Expected NetworkError (FLM3001) with original cause, received ${networkName} (${networkCode}).`,
        ok: networkOk,
      },
      {
        label: 'Return GraphQL errors-only payload (data: null)',
        detail: errorsOnlyOk
          ? `Rejected the query with "${errorsOnlyMessage}" instead of resolving an empty result.`
          : `Expected rejection with server message, observed ${errorsOnlyMessage ?? 'resolved'}.`,
        ok: errorsOnlyOk,
      },
    ],
  };
};

/** The message of an errors-only rejection: the error list, or the one Error it carries. */
function errorsOnlyMessageOf(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  if (Array.isArray(error)) {
    const first: unknown = error[0];
    const message: unknown =
      typeof first === 'object' && first !== null ? Reflect.get(first, 'message') : null;
    return typeof message === 'string' ? message : null;
  }
  return null;
}
