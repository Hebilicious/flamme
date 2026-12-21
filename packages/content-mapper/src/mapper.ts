/**
 * Core TypeScript 7.1 Content Mapper state machine backed by `@flamme-graphql/core`'s native
 * Rust compiler (`contentMapperOpenProject` / `contentMapperTransform` / `contentMapperCloseProject`).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { loadNativeModule, toPosix, type NativeModule } from '@flamme-graphql/core';

import { findConfigUpwards, loadProjectConfig } from './project-config.js';
import type { ConfigWorkerInput, ConfigWorkerOutput } from './config-worker.js';
import type {
  CloseProjectParams,
  InitializeParams,
  InitializeResult,
  JsonRpcRequest,
  JsonRpcResponse,
  OpenProjectParams,
  OpenProjectResult,
  OptionDiagnosticResult,
  TransformParams,
  TransformResult,
} from './protocol.js';

/** Mapper-specific options accepted in `tsconfig.json` `contentMappers[].options`. */
export interface FlammeContentMapperOptions {
  readonly config?: string;
  readonly schema?: string;
  readonly include?: readonly string[];
}

/** Injectable dependencies for testing {@link createContentMapper}. */
export interface ContentMapperDeps {
  readonly loadNative?: () => NativeModule;
  readonly loadProjectConfig?: (input: ConfigWorkerInput) => Promise<ConfigWorkerOutput>;
}

/** Stateful TypeScript 7.1 content mapper instance handling JSON-RPC requests. */
export interface ContentMapperServer {
  initialize(params: InitializeParams): InitializeResult;
  openProject(params: OpenProjectParams): Promise<OpenProjectResult>;
  transform(params: TransformParams): TransformResult;
  closeProject(params: CloseProjectParams): null;
  handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null>;
  dispose(): void;
}

interface OpenProjectState {
  readonly nativeProjectId: number | null;
}

interface ContentMapperNative {
  version(): string;
  contentMapperOpenProject(payload: string): number;
  contentMapperTransform(projectId: number, payload: string): string;
  contentMapperCloseProject(projectId: number): void;
}

function hasContentMapperNative(
  mod: NativeModule | undefined,
): mod is NativeModule & ContentMapperNative {
  return (
    mod !== undefined &&
    typeof mod.contentMapperOpenProject === 'function' &&
    typeof mod.contentMapperTransform === 'function' &&
    typeof mod.contentMapperCloseProject === 'function'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMapperOptions(raw: unknown): FlammeContentMapperOptions {
  if (!isRecord(raw)) {
    return {};
  }
  const config = typeof raw['config'] === 'string' ? raw['config'] : undefined;
  const schema = typeof raw['schema'] === 'string' ? raw['schema'] : undefined;
  const include = Array.isArray(raw['include'])
    ? raw['include'].filter((entry): entry is string => typeof entry === 'string')
    : undefined;
  return {
    ...(config === undefined ? {} : { config }),
    ...(schema === undefined ? {} : { schema }),
    ...(include === undefined ? {} : { include }),
  };
}

function defaultLoadProjectConfig(input: ConfigWorkerInput): Promise<ConfigWorkerOutput> {
  const configPath =
    input.configPath === undefined
      ? findConfigUpwards(input.projectDir)
      : resolve(input.projectDir, input.configPath);
  if (configPath === undefined || !existsSync(configPath)) {
    const { configPath: _missing, ...fallback } = input;
    return loadProjectConfig(fallback);
  }
  const resolved = { ...input, configPath };
  if (configPath.endsWith('.json')) {
    return loadProjectConfig(resolved);
  }
  const sibling = fileURLToPath(new URL('./config-worker.js', import.meta.url));
  const workerPath = existsSync(sibling)
    ? sibling
    : fileURLToPath(new URL('../dist/config-worker.js', import.meta.url));
  return new Promise<ConfigWorkerOutput>((resolvePromise, rejectPromise) => {
    const worker = new Worker(workerPath, { workerData: resolved });
    let settled = false;
    worker.once('message', (message: unknown) => {
      settled = true;
      if (isRecord(message) && message['ok'] === true && isRecord(message['output'])) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated shape posted by config-worker.ts
        resolvePromise(message['output'] as unknown as ConfigWorkerOutput);
      } else {
        const errText =
          isRecord(message) && typeof message['error'] === 'string'
            ? message['error']
            : 'config worker failed';
        rejectPromise(new Error(errText));
      }
    });
    worker.once('error', (error) => {
      if (!settled) {
        settled = true;
        rejectPromise(error);
      }
    });
    worker.once('exit', (code) => {
      if (!settled) {
        settled = true;
        rejectPromise(new Error(`config worker exited with code ${String(code)}`));
      }
    });
  });
}

function computeConfigIdentity(output: ConfigWorkerOutput, nativeVersion: string): string {
  const hash = createHash('sha256');
  hash.update(nativeVersion);
  hash.update('\0');
  hash.update(JSON.stringify(output.clients));
  return hash.digest('hex');
}

function initializeMapper(params: InitializeParams): InitializeResult {
  const encoding = params.positionEncodings.includes('utf-16')
    ? 'utf-16'
    : (params.positionEncodings[0] ?? 'utf-16');
  return {
    positionEncoding: encoding,
    diagnosticSource: 'FLM',
  };
}

/** Creates a TypeScript 7.1 Content Mapper server for Flamme `.gql` and `.graphql` files. */
export function createContentMapper(deps: ContentMapperDeps = {}): ContentMapperServer {
  const getNative = deps.loadNative ?? loadNativeModule;
  const loadConfig = deps.loadProjectConfig ?? defaultLoadProjectConfig;
  const projects = new Map<string, OpenProjectState>();

  function requireNative(): ContentMapperNative {
    const mod = getNative();
    if (!hasContentMapperNative(mod)) {
      throw new Error(
        'Flamme native module does not export content-mapper entry points; rebuild with `moon run core:native`.',
      );
    }
    return mod;
  }

  async function openProject(params: OpenProjectParams): Promise<OpenProjectResult> {
    const existing = projects.get(params.projectHandle);
    if (existing !== undefined && existing.nativeProjectId !== null) {
      requireNative().contentMapperCloseProject(existing.nativeProjectId);
    }

    const projectDir =
      params.configFileName.length > 0 ? dirname(params.configFileName) : process.cwd();
    const options = parseMapperOptions(params.options);
    const workerInput: ConfigWorkerInput = {
      projectDir,
      ...(options.config === undefined ? {} : { configPath: options.config }),
      ...(options.schema === undefined ? {} : { schemaPath: options.schema }),
      ...(options.include === undefined ? {} : { include: options.include }),
    };

    let loaded: ConfigWorkerOutput;
    try {
      loaded = await loadConfig(workerInput);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      const diagnostic: OptionDiagnosticResult = {
        path: ['config'],
        code: 2001,
        messageText: `Flamme content mapper failed to load config: ${messageText}`,
      };
      projects.set(params.projectHandle, { nativeProjectId: null });
      return {
        configIdentity: createHash('sha256').update(messageText).digest('hex'),
        watchedFiles: params.configFileName.length > 0 ? [params.configFileName] : [],
        optionDiagnostics: [diagnostic],
      };
    }

    const native = requireNative();
    const rootDirOption = params.compilerOptions['rootDir'];
    const rootDir =
      typeof rootDirOption === 'string' && rootDirOption.length > 0
        ? toPosix(isAbsolute(rootDirOption) ? rootDirOption : resolve(projectDir, rootDirOption))
        : undefined;

    const optionDiagnostics = [...loaded.optionDiagnostics];
    let nativeProjectId: number | null = null;
    if (loaded.clients.length > 0) {
      try {
        const openPayload = JSON.stringify({
          projectDir: loaded.projectDir,
          ...(rootDir === undefined ? {} : { rootDir }),
          clients: loaded.clients,
        });
        nativeProjectId = native.contentMapperOpenProject(openPayload);
      } catch (error) {
        const messageText = error instanceof Error ? error.message : String(error);
        optionDiagnostics.push({
          path: ['schema'],
          code: 2002,
          messageText,
        });
      }
    }

    projects.set(params.projectHandle, { nativeProjectId });
    return {
      configIdentity: computeConfigIdentity(loaded, native.version()),
      watchedFiles: loaded.watchedFiles,
      ...(optionDiagnostics.length > 0 ? { optionDiagnostics } : {}),
    };
  }

  function transform(params: TransformParams): TransformResult {
    const state = projects.get(params.projectHandle);
    if (state === undefined || state.nativeProjectId === null) {
      return { text: 'export {};\n', extension: '.ts', mappings: [] };
    }
    const native = requireNative();
    const raw = native.contentMapperTransform(
      state.nativeProjectId,
      JSON.stringify({ fileName: params.fileName, content: params.content }),
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- serialized directly from Rust ContentMapperTransformResult
    return JSON.parse(raw) as TransformResult;
  }

  function closeProject(params: CloseProjectParams): null {
    const state = projects.get(params.projectHandle);
    projects.delete(params.projectHandle);
    if (state !== undefined && state.nativeProjectId !== null) {
      requireNative().contentMapperCloseProject(state.nativeProjectId);
    }
    return null;
  }

  async function handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = request.id ?? null;
    if (typeof request.method !== 'string') {
      return null;
    }
    try {
      switch (request.method) {
        case 'initialize': {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated by JSON-RPC method contract
          const result = initializeMapper(request.params as InitializeParams);
          return { jsonrpc: '2.0', id, result };
        }
        case 'openProject': {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated by JSON-RPC method contract
          const result = await openProject(request.params as OpenProjectParams);
          return { jsonrpc: '2.0', id, result };
        }
        case 'transform': {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated by JSON-RPC method contract
          const result = transform(request.params as TransformParams);
          return { jsonrpc: '2.0', id, result };
        }
        case 'closeProject': {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated by JSON-RPC method contract
          const result = closeProject(request.params as CloseProjectParams);
          return { jsonrpc: '2.0', id, result };
        }
        default: {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${request.method}` },
          };
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { jsonrpc: '2.0', id, error: { code: -32603, message } };
    }
  }

  function dispose(): void {
    for (const handle of projects.keys()) {
      closeProject({ projectHandle: handle });
    }
  }

  return {
    initialize: initializeMapper,
    openProject,
    transform,
    closeProject,
    handleRequest,
    dispose,
  };
}
