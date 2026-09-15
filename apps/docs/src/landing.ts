/**
 * The landing page's claims, each one next to the proof that decides it.
 *
 * The hero states what Flamme is; these three lines are what a reader can check before reading
 * anything else. The `slug` names the page that declares the proof and `proof` its id, so the link is
 * `/routing#proof-one-composed-request-per-navigation` and the anchor is the one the pipeline leaves
 * in that page's prose. `test/nav-order.test.ts` asserts that every claim still names a proof the
 * content declares, so a renamed proof fails the suite instead of shipping a dead link.
 */

/** One landing claim: a one-line assertion and the proof that decides it. */
export interface LandingClaim {
  /** The claim, in the reader's words. */
  readonly title: string;
  /** One sentence of what the claim means, without restating it. */
  readonly detail: string;
  /** The slug of the page that declares the proof. */
  readonly slug: string;
  /** The proof's id, as its ```proof block writes it. */
  readonly proof: string;
}

export const CLAIMS: readonly LandingClaim[] = [
  {
    title: 'One composed request per navigation',
    detail:
      'A route declares its documents. The layout, the page and every nested route group load in one pass, and the deepest record names the request.',
    slug: 'routing',
    proof: 'one-composed-request-per-navigation',
  },
  {
    title: 'Local-first',
    detail:
      'The cache is durable. A warm load paints from the device and sends nothing, and a write made offline is queued, shown at once and replayed once on reconnect.',
    slug: 'local-first',
    proof: 'offline-write-replays-once',
  },
  {
    title: 'End-to-end types',
    detail:
      'A URL segment becomes a typed variable, a document compiles to typed artifacts, and reading a field a fragment did not select stops the build.',
    slug: 'types',
    proof: 'vue-tsc-rejects-masked-field',
  },
];

/** The route a claim's proof hangs off: the page, then the anchor the pipeline left for it. */
export function claimHref(claim: LandingClaim): string {
  const path = claim.slug === 'index' ? '/' : `/${claim.slug}`;
  return `${path}#proof-${claim.proof}`;
}
