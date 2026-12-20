declare module '@napi-rs/wasm-runtime' {
  import type * as nodeFs from 'node:fs';
  import type { Worker } from 'node:worker_threads';

  export interface WasiOptions {
    readonly version: 'preview1';
    readonly fs: typeof nodeFs;
    readonly preopens?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string | undefined>>;
  }

  export interface WASI {
    readonly wasiImport: Record<string, unknown>;
  }

  export const WASI: new (options: WasiOptions) => WASI;

  export interface EmnapiContext {
    readonly __brand: 'EmnapiContext';
  }

  export interface EmnapiPlugin {
    readonly __brand: 'EmnapiPlugin';
  }

  export interface WasmImportObject {
    env?: Record<string, unknown>;
    napi?: Record<string, unknown>;
    emnapi?: Record<string, unknown>;
    [key: string]: unknown;
  }

  export interface InstantiateNapiOptions {
    readonly context: EmnapiContext;
    readonly plugins: readonly EmnapiPlugin[];
    readonly wasi: WASI;
    readonly childThread?: boolean;
    readonly asyncWorkPoolSize?: number;
    readonly reuseWorker?: boolean;
    readonly onCreateWorker?: () => Worker;
    readonly overwriteImports?: (importObject: WasmImportObject) => WasmImportObject | void;
    readonly beforeInit?: (context: { readonly instance: WebAssembly.Instance }) => void;
  }

  export interface InstantiatedNapiModule {
    readonly instance: WebAssembly.Instance;
    readonly module: WebAssembly.Module;
    readonly napiModule: {
      readonly exports: Record<string, unknown>;
    };
  }

  export interface MessageHandlerLoadContext {
    readonly wasmModule: WebAssembly.Module;
    readonly wasmMemory: WebAssembly.Memory;
  }

  export class MessageHandler {
    constructor(options: {
      readonly onLoad: (context: MessageHandlerLoadContext) => InstantiatedNapiModule;
    });
    handle(event: { readonly data: unknown }): void;
  }

  export const emnapiAsyncWorkPlugin: EmnapiPlugin;
  export const emnapiTSFNPlugin: EmnapiPlugin;
  export function createContext(): EmnapiContext;
  export function getDefaultContext(): EmnapiContext;
  export function instantiateNapiModuleSync(
    input: Uint8Array | WebAssembly.Module,
    options: InstantiateNapiOptions,
  ): InstantiatedNapiModule;
}
