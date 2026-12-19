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
  const http = host.createHttpTransport?.({
    'x-flamme-apq-session': `apq-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`,
  });
  const local = createLocalTransport();
  let first = true;
  const transport: TransportFn = async (request, signal) => {
    const spec = request.persistedQuery;
    attempts.push({ id: spec?.hash ?? request.hash, idOnly: spec?.sendDocument === false });
    if (http !== undefined) {
      return http(request, signal);
    }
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
    const digestOk = digest === null || digest === DocPage.hash;
    const firstOk =
      firstAttempt !== undefined &&
      firstAttempt.idOnly &&
      firstAttempt.id === DocPage.hash &&
      digestOk;
    const retryOk = attempts.length === 2 && retry !== undefined && !retry.idOnly && title !== null;
    const ok = firstOk && retryOk;
    const shortId = firstAttempt?.id.slice(0, 12) ?? 'none';
    return {
      ok,
      observed: ok
        ? `Attempt 1 sent only SHA-256 id ${shortId}… (matching the artifact hash), and after PersistedQueryNotFound attempt 2 retried once with the document text and resolved "${title}".`
        : `Observed ${String(attempts.length)} attempt(s) (id-only first: ${String(firstAttempt?.idOnly ?? false)}, retry with body: ${String(retry === undefined ? false : !retry.idOnly)}, title: ${title ?? 'missing'}).`,
      metrics: [
        { label: 'Attempts', value: `${String(attempts.length)} (hash -> retry)` },
        { label: 'SHA-256 prefix', value: `${shortId}…` },
        {
          label: 'Digest check',
          value:
            digest === null ? 'No WebCrypto' : digest === DocPage.hash ? 'Verified' : 'Mismatch',
        },
        { label: 'Resolved title', value: title ?? 'missing' },
      ],
      steps: [
        {
          label: 'Send hash-only persisted query first',
          detail: firstOk
            ? `Sent SHA-256 id ${shortId}… with query text omitted, matching DocPage.hash${digest === null ? '' : ' and WebCrypto sha256(raw)'}.`
            : 'First attempt did not send the expected hash-only persisted query.',
          ok: firstOk,
        },
        {
          label: 'Retry once with query text after PersistedQueryNotFound',
          detail: retryOk
            ? `Sent 1 retry carrying the full document and resolved page title "${title}".`
            : `Expected 2 total attempts with document text on retry, observed ${String(attempts.length)} attempt(s).`,
          ok: retryOk,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};
