/**
 * H3 v2 / Nitro 3 server middleware registered by `@flamme-graphql/nuxt`: intercepts rendered SSR
 * `Response` objects when `event.context._flammeDeferredStream` is active, strips `content-length`,
 * returns a streaming Web `Response` carrying CSP nonce-aware `<script>` `@defer` patch chunks,
 * and disposes the per-request Flamme container on request completion or error across both Node
 * and pure Web/H3 runtimes.
 */
import { disposeNuxtRequest, hasNodeResponse, wrapNuxtStreamingResponse } from './streaming.js';

export default async function flammeStreamingMiddleware(
  event: unknown,
  next: () => unknown,
): Promise<unknown> {
  try {
    const result = await next();
    return wrapNuxtStreamingResponse(result, event);
  } catch (error) {
    if (!hasNodeResponse(event)) {
      disposeNuxtRequest(event);
    }
    throw error;
  }
}
