/**
 * H3 v2 / Nitro 3 server middleware registered by `@flamme-graphql/nuxt`: intercepts rendered SSR
 * `Response` objects when `event.context._flammeDeferredStream` is active, strips `content-length`,
 * and returns a streaming Web `Response` carrying CSP nonce-aware `<script>` `@defer` patch chunks.
 */
import { wrapNuxtStreamingResponse } from './streaming.js';

export default async function flammeStreamingMiddleware(
  event: unknown,
  next: () => unknown,
): Promise<unknown> {
  const result = await next();
  return wrapNuxtStreamingResponse(result, event);
}
