/**
 * `flamme lsp`: runs the Flamme GraphQL Language Server over stdio using the
 * native `flamme-lsp` engine backed by `crates/flamme-core`.
 *
 * Loading `flamme.config.ts` and the schema in Node lets the language server
 * support TypeScript configs, introspection JSON files, and HTTP schema URLs
 * without requiring a separate Rust toolchain.
 */

import type { Readable, Writable } from 'node:stream';

import {
  CompileError,
  createDiagnostic,
  findConfigFile,
  loadNativeModule,
  missingCompilerMessage,
  readSchemaSourceForCompiler,
  type NativeModule,
  type ResolvedConfig,
} from '@flamme-graphql/core';

import { clientScopeOf } from '../client-scope.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import type { ResolvedIo } from '../io.js';
import { loadProjectConfig } from './project.js';

/** Everything `flamme lsp` needs from the parsed command line. */
export interface LspContext {
  /** Resolved output sinks and working directory. */
  readonly io: ResolvedIo;
  /** Explicit `--config` path, if any. */
  readonly configFile: string | undefined;
  /** `--client <name>`: scope the server to one client of a multi-client project. */
  readonly client: string | undefined;
  /** Optional abort signal for stopping the stdio loop. */
  readonly signal?: AbortSignal | undefined;
  /** Input byte stream (defaults to `process.stdin`). */
  readonly input?: Readable | undefined;
  /** Output byte stream (defaults to `process.stdout`). */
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
async function buildWorkspacePreset(context: LspContext): Promise<string> {
  if (context.configFile === undefined && findConfigFile(context.io.cwd) === undefined) {
    return '{}';
  }
  const project = await loadProjectConfig(context.io, context.configFile);
  const scope = clientScopeOf(project, context.client);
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

/** Runs `flamme lsp` over stdio and returns its exit code. */
export async function runLsp(context: LspContext): Promise<ExitCode> {
  const native = loadNativeModule();
  if (!hasLspBindings(native)) {
    throw new CompileError([
      createDiagnostic({
        code: 'FLM2010',
        severity: 'error',
        message: missingCompilerMessage(),
        location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
      }),
    ]);
  }

  const presetJson = await buildWorkspacePreset(context);
  const sessionId = native.lspCreateSession(presetJson);
  const handleMessage = (id: number, message: string): string =>
    native.lspHandleMessage(id, message);
  const closeSession = (id: number): void => {
    native.lspCloseSession(id);
  };

  const input = context.input ?? process.stdin;
  const output = context.output ?? process.stdout;

  try {
    const exitCode = await new Promise<ExitCode>((resolve, reject) => {
      type TransportState = 'active' | 'draining' | 'closed';
      let state: TransportState = 'active';
      let pendingWrites = 0;
      let pendingExit: ExitCode = EXIT_CODES.success;
      let buffer: Buffer = Buffer.alloc(0);

      const detachInput = (): void => {
        input.off('data', onData);
        input.off('end', onEnd);
        input.off('error', onError);
        input.pause();
        const unrefable: unknown = Reflect.get(input, 'unref');
        if (typeof unrefable === 'function') {
          Reflect.apply(unrefable, input, []);
        }
        context.signal?.removeEventListener('abort', onAbort);
      };

      const close = (): void => {
        detachInput();
        output.off('error', onOutputError);
      };

      const settleIfDrained = (): void => {
        if (state === 'draining' && pendingWrites === 0) {
          state = 'closed';
          close();
          resolve(pendingExit);
        }
      };

      const finish = (code: ExitCode): void => {
        if (state !== 'active') {
          return;
        }
        state = 'draining';
        pendingExit = code;
        detachInput();
        settleIfDrained();
      };

      const fail = (error: unknown, keepOutputErrorListener = false): void => {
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
        finish(EXIT_CODES.success);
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
              fail(new Error('flamme lsp: missing Content-Length header'));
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
              writeFramedMessage(output, outgoing, (writeError) => {
                pendingWrites -= 1;
                if (writeError !== undefined && writeError !== null) {
                  fail(writeError, true);
                  return;
                }
                if (state === 'closed' && pendingWrites === 0) {
                  output.off('error', onOutputError);
                  return;
                }
                settleIfDrained();
              });
            }
            if (parsed.exitCode !== null) {
              finish(parsed.exitCode === 0 ? EXIT_CODES.success : EXIT_CODES.compileError);
              return;
            }
          }
        } catch (error) {
          fail(error);
        }
      };

      const onEnd = (): void => {
        finish(EXIT_CODES.success);
      };

      const onError = (error: Error): void => {
        fail(error);
      };

      const onOutputError = (error: Error): void => {
        if (state === 'closed') {
          output.off('error', onOutputError);
          return;
        }
        fail(error);
      };

      if (context.signal?.aborted === true) {
        finish(EXIT_CODES.success);
        return;
      }
      context.signal?.addEventListener('abort', onAbort, { once: true });
      input.on('data', onData);
      input.on('end', onEnd);
      input.on('error', onError);
      output.on('error', onOutputError);
    });
    return exitCode;
  } finally {
    closeSession(sessionId);
  }
}
