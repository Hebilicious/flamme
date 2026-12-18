/**
 * Proof: a persisted read sends the id alone first, then retries once with the document.
 *
 * The docs app has no persisted-query server, so the check supplies one: a transport that answers the
 * first attempt with the APQ miss (`PersistedQueryNotFound`) and delegates the retry to the app's own
 * local transport. Everything else is the app's own: `createDocsClient` builds the client, the
 * document is the compiled `DocPage` artifact, and the retry's data is written into the app's cache.
 *
 * Four facts are measured:
 *
 *   1. the first attempt carries the id alone (`persistedQuery.sendDocument === false`);
 *   2. the id it advertises is the artifact's own `hash` and, when the platform exposes WebCrypto,
 *      that hash is `sha256` of the printed document the retry sends;
 *   3. exactly one retry follows a miss, with `sendDocument === true`;
 *   4. the read resolves with the page's title, so the retry's document really executed.
 */

import type { TransportFn } from '@flamme-graphql/runtime';
import { DocPage } from '$flamme';

import { createLocalTransport } from '../../transport.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The slug the check reads: this app's own proofs page. */
const SLUG = 'proofs';

/** The id rule the manifest commits and the client advertises: `sha256(raw)`. */
async function sha256Hex(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    return null;
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** One attempt as the transport saw it. */
interface Attempt {
  /** The id the request advertised. */
  readonly id: string;
  /** `true` when the request asked for the id without the document. */
  readonly idOnly: boolean;
}

export const persistedQuerySendsIdFirst: ProofCheck = async (host): Promise<ProofOutcome> => {
  const attempts: Attempt[] = [];
  const local = createLocalTransport();
  let first = true;
  const transport: TransportFn = async (request, signal) => {
    const spec = request.persistedQuery;
    attempts.push({ id: spec?.hash ?? request.hash, idOnly: spec?.sendDocument === false });
    if (first) {
      first = false;
      return { errors: [{ message: 'PersistedQueryNotFound' }] };
    }
    return local(request, signal);
  };

  const client = await host.createClient({
    key: 'proof.persisted-query',
    adapter: host.memoryAdapter(),
    transport,
    persistedQueries: true,
  });
  try {
    const result = await client.client.query(DocPage, { variables: { slug: SLUG } });
    const digest = await sha256Hex(DocPage.raw);
    const title = result.data?.page?.title ?? null;
    const firstAttempt = attempts[0];
    const retry = attempts[1];
    const ok =
      attempts.length === 2 &&
      firstAttempt !== undefined &&
      firstAttempt.idOnly &&
      firstAttempt.id === DocPage.hash &&
      (digest === null || digest === DocPage.hash) &&
      retry !== undefined &&
      !retry.idOnly &&
      title !== null;
    return {
      ok,
      observed:
        `${String(attempts.length)} attempt(s); the first sent the id ` +
        `${firstAttempt?.id.slice(0, 16) ?? '(none)'}… alone (${String(firstAttempt?.idOnly)}); ` +
        `the retry sent the document (${String(retry === undefined ? false : !retry.idOnly)}); ` +
        `the id is the artifact's own hash and sha256(raw) is ` +
        `${digest === null ? 'not measurable here (no WebCrypto)' : String(digest === DocPage.hash)}; ` +
        `the read answered with title ${JSON.stringify(title)}`,
    };
  } finally {
    client.dispose();
  }
};
