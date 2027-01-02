declare module 'virtual:flamme/runtime' {
  import type { RuntimeCapabilities, ScalarCodecs } from '@flamme-graphql/runtime';
  export * from '@flamme-graphql/runtime';
  export const COMPILER_VERSION: string;
  export const RUNTIME_VERSION: string;
  export const schemaHash: string;
  export const cacheKeys: Readonly<Record<string, readonly string[]>>;
  export const cacheMerge: readonly string[];
  export const defaultKeys: readonly string[];
  export const snapshotScope: string;
  export interface ProjectRuntimeCapabilities {
    readonly abstract: boolean;
    readonly defer: boolean;
    readonly directives: boolean;
    readonly embeddedMerge: boolean;
    readonly fragmentAliases: boolean;
    readonly fragments: boolean;
    readonly lists: boolean;
    readonly loading: boolean;
    readonly multiClient: boolean;
    readonly optimistic: boolean;
    readonly paginate: boolean;
    readonly refetch: boolean;
    readonly required: boolean;
    readonly scalars: boolean;
    readonly subscriptions: boolean;
    readonly uploads: boolean;
  }
  export const runtimeCapabilities: ProjectRuntimeCapabilities;
  export const capabilities: RuntimeCapabilities;
  export const scalars: ScalarCodecs | undefined;
}

declare module 'virtual:flamme/routes' {
  export interface VirtualFlammeRouteRecord {
    readonly name: string;
    readonly path: string;
    readonly segment?: string | undefined;
    readonly parent?: string | undefined;
    readonly params?: readonly string[] | undefined;
    readonly meta: {
      readonly flamme: 'page' | 'layout';
    };
  }
  export interface VirtualFlammePageMeta {
    readonly file: string;
    readonly path: string;
    readonly params: readonly string[];
    readonly documents: readonly string[];
  }
  export const records: readonly VirtualFlammeRouteRecord[];
  export const pages: Readonly<Record<string, VirtualFlammePageMeta>>;
  export const pageQueries: Readonly<Record<string, unknown>>;
  export const routes: readonly Record<string, unknown>[];
  export default routes;
}

declare module 'virtual:flamme/manifest' {
  export interface VirtualFlammeManifestDocument {
    readonly name: string;
    readonly kind: 'query' | 'mutation' | 'subscription' | 'fragment';
    readonly hash: string;
    readonly file: string;
    readonly sources: readonly string[];
    readonly client?: string;
  }
  export interface VirtualFlammeManifest {
    readonly version: number;
    readonly compiler: string;
    readonly runtime: string;
    readonly schemaHash: string;
    readonly documents: readonly VirtualFlammeManifestDocument[];
    readonly lists: Readonly<
      Record<string, { readonly type: string; readonly connection: boolean }>
    >;
    readonly fragments: Readonly<Record<string, string>>;
    readonly paginated: Readonly<Record<string, readonly string[]>>;
    readonly persisted?: boolean;
  }
  const manifest: VirtualFlammeManifest | null;
  export default manifest;
}
