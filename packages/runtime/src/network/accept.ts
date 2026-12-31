/**
 * Lightweight multipart detection and `Accept` header constant for `@defer`/`@stream` (§7.13).
 *
 * Kept separate from `./incremental.js` so `createFetchTransport` can send the header and detect
 * multipart responses without bundling the multipart parser into non-incremental SPAs.
 */

/** The `Accept` header that asks a GraphQL server for incremental delivery when a document uses it. */
export const INCREMENTAL_ACCEPT = 'multipart/mixed; deferSpec=20220824, application/json';

/** The `content-type` prefix of an incremental response. */
const MULTIPART = 'multipart/mixed';

/** `true` when this response is a multipart incremental response rather than one JSON body. */
export function isMultipart(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').toLowerCase().startsWith(MULTIPART);
}
