/**
 * `#build/flamme.mjs`, the template `@flamme-graphql/nuxt` writes into Nuxt's build directory
 * (`../template.ts`), as the runtime plugin sees it.
 */
declare module '#build/flamme.mjs' {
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
  /** Opt-in browser-only local-first persistence config (`flamme.local`). */
  export const local:
    | boolean
    | {
        readonly key?: string;
        readonly retry?: {
          readonly initialDelayMs?: number;
          readonly maxDelayMs?: number;
          readonly factor?: number;
        };
        readonly maxAttempts?: number;
        readonly user?: string | null;
        readonly maxAge?: number;
        readonly queryMaxAge?: Readonly<Record<string, number>>;
        readonly maxBytes?: number;
      };
  /** One entry per client: its generated name (`undefined` for one schema) and its cache keys. */
  export const clients: readonly {
    readonly name: string | undefined;
    readonly keys: Readonly<Record<string, readonly string[]>>;
    readonly defaultKeys: readonly string[];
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
