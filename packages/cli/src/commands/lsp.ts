/**
 * `lsp.serve` (`flamme lsp`): runs the Flamme GraphQL Language Server over stdio
 * using the native `flamme-lsp` engine backed by `crates/flamme-core`.
 */

import type { Readable, Writable } from 'node:stream';

import { callFailure, fail, ok, type Outcome } from '@acid-cat/core-ts';
import {
  findConfigFile,
  loadNativeModule,
  missingCompilerMessage,
  readSchemaSourceForCompiler,
  type NativeModule,
  type ResolvedConfig,
} from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureNativeUnavailable,
  FailureSchemaError,
  LspServeInput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError } from '../errors.js';
import { loadProjectConfig } from './project.js';

/** Runtime streams and cancellation for {@link executeLsp}. */
export interface LspRuntime {
  readonly cwd: string;
  readonly signal?: AbortSignal | undefined;
  readonly input?: Readable | undefined;
  readonly output?: Writable | undefined;
}

/** Parsed response from `NativeModule.lspHandleMessage`. */
interface NativeLspResponse {
  readonly messages: readonly string[];
  readonly exitCode: number | null;
}

/** Serializes the `RustConfig` subset expected by `crates/flamme-core`. */
function serializeNativeConfig(config: ResolvedConfig): Record<string, unknown> {
  return {
    projectDir: config.projectDir,
    runtimeDir: config.runtimeDir,
    include: config.include,
    exclude: config.exclude,
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
    defaultCachePolicy: config.defaultCachePolicy,
    defaultPartial: config.defaultPartial,
    defaultPaginateMode: config.defaultPaginateMode,
    defaultListPosition: config.defaultListPosition,
    defaultListTarget: config.defaultListTarget,
    defaultFragmentMasking: config.defaultFragmentMasking,
    inlineLeafFragments: config.inlineLeafFragments,
    logLevel: config.logLevel,
    routing: config.routing ?? {},
    ...(config.clientName === undefined ? {} : { client: config.clientName }),
  };
}

/** Builds the optional `WorkspacePreset` JSON when a project config is present. */
async function buildWorkspacePreset(cwd: string, input: LspServeInput): Promise<string> {
  if (input.config === undefined && findConfigFile(cwd) === undefined) {
    return '{}';
  }
  const project = await loadProjectConfig(cwd, input.config);
  const scope = clientScopeOf(project, input.client);
  const schema = await readSchemaSourceForCompiler(scope);
  return JSON.stringify({
    config: serializeNativeConfig(scope),
    schemaSdl: schema.sdl,
    schemaFile: schema.file,
  });
}

/** Writes one `Content-Length`-framed LSP JSON-RPC payload to `output`. */
function writeFramedMessage(
  output: Writable,
  payload: string,
  onComplete: (error?: Error | null) => void,
): void {
  const bytes = Buffer.from(payload, 'utf8');
  const frame = Buffer.concat([
    Buffer.from(`Content-Length: ${bytes.byteLength}\r\n\r\n`, 'ascii'),
    bytes,
  ]);
  output.write(frame, onComplete);
}

/** Extracts the `Content-Length` byte count from a raw LSP header block. */
function parseContentLength(headerText: string): number | undefined {
  for (const line of headerText.split(/\r?\n/u)) {
    const colon = line.indexOf(':');
    if (colon === -1) {
      continue;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name === 'content-length') {
      const value = Number.parseInt(line.slice(colon + 1).trim(), 10);
      if (Number.isFinite(value) && value >= 0) {
        return value;
      }
    }
  }
  return undefined;
}

/** Finds the byte offset and length of the header/body separator (`\r\n\r\n` or `\n\n`). */
function findHeaderBoundary(
  buffer: Buffer,
): { readonly index: number; readonly length: number } | undefined {
  const crlf = buffer.indexOf('\r\n\r\n');
  const lf = buffer.indexOf('\n\n');
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { index: crlf, length: 4 };
  }
  if (lf !== -1) {
    return { index: lf, length: 2 };
  }
  return undefined;
}

/** Native module narrowed to one exporting all three LSP entry points. */
type NativeLspModule = NativeModule & {
  readonly lspCreateSession: (presetJson: string) => number;
  readonly lspHandleMessage: (sessionId: number, messageJson: string) => string;
  readonly lspCloseSession: (sessionId: number) => void;
};

/** True when `native` exports the LSP session functions. */
function hasLspBindings(native: NativeModule | undefined): native is NativeLspModule {
  return (
    native !== undefined &&
    typeof native.lspCreateSession === 'function' &&
    typeof native.lspHandleMessage === 'function' &&
    typeof native.lspCloseSession === 'function'
  );
}

/** Runs `lsp.serve` over stdio and returns its AcidCat outcome. */
export async function executeLsp(
  runtime: LspRuntime,
  input: LspServeInput,
): Promise<
  Outcome<
    null,
    FailureConfigError | FailureSchemaError | FailureCompileFailed | FailureNativeUnavailable
  >
> {
  const native = loadNativeModule();
  if (!hasLspBindings(native)) {
    return fail({
      _tag: 'NativeUnavailable',
      code: 'FLM2010',
      message: missingCompilerMessage(),
    });
  }

  let presetJson: string;
  try {
    presetJson = await buildWorkspacePreset(runtime.cwd, input);
  } catch (error) {
    return fail(mapCoreError(error));
  }

  const sessionId = native.lspCreateSession(presetJson);
  const handleMessage = (id: number, message: string): string =>
    native.lspHandleMessage(id, message);
  const closeSession = (id: number): void => {
    native.lspCloseSession(id);
  };

  const inputStream = runtime.input ?? process.stdin;
  const outputStream = runtime.output ?? process.stdout;

  try {
    type LspExitReason = 'ok' | 'negative' | 'cancelled';
    const exitReason = await new Promise<LspExitReason>((resolve, reject) => {
      type TransportState = 'active' | 'draining' | 'closed';
      let state: TransportState = 'active';
      let pendingWrites = 0;
      let pendingReason: LspExitReason = 'ok';
      let buffer: Buffer = Buffer.alloc(0);

      const detachInput = (): void => {
        inputStream.off('data', onData);
        inputStream.off('end', onEnd);
        inputStream.off('error', onError);
        inputStream.pause();
        const unrefable: unknown = Reflect.get(inputStream, 'unref');
        if (typeof unrefable === 'function') {
          Reflect.apply(unrefable, inputStream, []);
        }
        runtime.signal?.removeEventListener('abort', onAbort);
      };

      const close = (): void => {
        detachInput();
        outputStream.off('error', onOutputError);
      };

      const settleIfDrained = (): void => {
        if (state === 'draining' && pendingWrites === 0) {
          state = 'closed';
          close();
          resolve(pendingReason);
        }
      };

      const finish = (reason: LspExitReason): void => {
        if (state !== 'active') {
          return;
        }
        state = 'draining';
        pendingReason = reason;
        detachInput();
        settleIfDrained();
      };

      const failTransport = (error: unknown, keepOutputErrorListener = false): void => {
        if (state === 'closed') {
          return;
        }
        state = 'closed';
        if (keepOutputErrorListener || pendingWrites > 0) {
          detachInput();
        } else {
          close();
        }
        reject(error);
      };

      const onAbort = (): void => {
        finish('cancelled');
      };

      const onData = (chunk: Buffer | string): void => {
        if (state !== 'active') {
          return;
        }
        const incoming = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        buffer = buffer.byteLength === 0 ? incoming : Buffer.concat([buffer, incoming]);
        try {
          while (true) {
            const boundary = findHeaderBoundary(buffer);
            if (boundary === undefined) {
              break;
            }
            const headerText = buffer.subarray(0, boundary.index).toString('ascii');
            const contentLength = parseContentLength(headerText);
            if (contentLength === undefined) {
              failTransport(new Error('flamme lsp: missing Content-Length header'));
              return;
            }
            const bodyStart = boundary.index + boundary.length;
            const bodyEnd = bodyStart + contentLength;
            if (buffer.byteLength < bodyEnd) {
              break;
            }
            const body = buffer.subarray(bodyStart, bodyEnd).toString('utf8');
            buffer = buffer.subarray(bodyEnd);

            const parsed: NativeLspResponse = JSON.parse(handleMessage(sessionId, body));
            for (const outgoing of parsed.messages) {
              pendingWrites += 1;
              writeFramedMessage(outputStream, outgoing, (writeError) => {
                pendingWrites -= 1;
                if (writeError !== undefined && writeError !== null) {
                  failTransport(writeError, true);
                  return;
                }
                if (state === 'closed' && pendingWrites === 0) {
                  outputStream.off('error', onOutputError);
                  return;
                }
                settleIfDrained();
              });
            }
            if (parsed.exitCode !== null) {
              finish(parsed.exitCode === 0 ? 'ok' : 'negative');
              return;
            }
          }
        } catch (error) {
          failTransport(error);
        }
      };

      const onEnd = (): void => {
        finish('ok');
      };

      const onError = (error: Error): void => {
        failTransport(error);
      };

      const onOutputError = (error: Error): void => {
        if (state === 'closed') {
          outputStream.off('error', onOutputError);
          return;
        }
        failTransport(error);
      };

      if (runtime.signal?.aborted === true) {
        finish('cancelled');
        return;
      }
      runtime.signal?.addEventListener('abort', onAbort, { once: true });
      inputStream.on('data', onData);
      inputStream.on('end', onEnd);
      inputStream.on('error', onError);
      outputStream.on('error', onOutputError);
    });
    if (exitReason === 'cancelled') {
      return callFailure('cancelled', 'The call was cancelled.');
    }
    return exitReason === 'ok' ? ok(null) : ok(null, { verdict: 'negative' });
  } finally {
    closeSession(sessionId);
  }
}
