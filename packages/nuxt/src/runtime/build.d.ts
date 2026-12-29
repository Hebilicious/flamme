/**
 * `#build/flamme.mjs`, the template `@flamme-graphql/nuxt` writes into Nuxt's build directory
 * (`../template.ts`), as the runtime plugin sees it.
 */
declare module '#build/flamme.mjs' {
  import type { FlammeLocalInput } from '@flamme-graphql/vue';

  /** The key the cache is written under in `nuxtApp.payload`. */
  export const payloadKey: string;
  /** The request headers a server request forwards. */
  export const forwardHeaders: readonly string[];
  /** Origins besides the app's own that also receive the forwarded headers. */
  export const forwardHeadersTo: readonly string[];
  /** Whether `NuxtLink`'s prefetch warms the target page's reads. */
  export const prefetchLinks: boolean;
  /** Whether the Flamme Vue DevTools inspector is enabled in dev builds. */
  export const devtools: boolean;
  /** Opt-in browser-only local-first persistence factory (`flamme.local`). */
  export const local: false | FlammeLocalInput;
  /** One entry per client: its generated name (`undefined` for one schema), cache keys, and merge types. */
  export const clients: readonly {
    readonly name: string | undefined;
    readonly keys: Readonly<Record<string, readonly string[]>>;
    readonly mergeTypes?: readonly string[];
    readonly defaultKeys: readonly string[];
    readonly schemaHash?: string;
  }[];
}

/** `#build/fetch`, Nuxt's own `$fetch`: on the server it calls the app's routes in process. */
declare module '#build/fetch' {
  export const $fetch: {
    readonly raw: (
      request: string,
      options: object,
    ) => Promise<{ readonly status: number; readonly headers: Headers }>;
  };
}
