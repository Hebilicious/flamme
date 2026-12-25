/**
 * Nitro server plugin registered by `@flamme-graphql/nuxt`: upgrades SSR HTML responses with
 * pending `@defer` streams into streaming `ReadableStream<Uint8Array>` responses carrying CSP
 * nonce-aware `<script>` patch chunks.
 */
import { applyNitroStreamingResponse, type NitroRenderResponseLike } from './streaming.js';

interface NitroAppLike {
  readonly hooks: {
    hook(
      name: 'render:response',
      listener: (response: NitroRenderResponseLike, context: { readonly event: unknown }) => void,
    ): unknown;
  };
}

export default function flammeNitroStreamingPlugin(nitroApp: NitroAppLike): void {
  nitroApp.hooks.hook('render:response', (response, { event }) => {
    applyNitroStreamingResponse(response, event);
  });
}
