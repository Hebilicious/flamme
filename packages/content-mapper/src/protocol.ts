/**
 * TypeScript 7.1 Content Mapper JSON-RPC 2.0 protocol types and Content-Length framing.
 *
 * Matches `typescript@7.1.2/schemas/contentmapper.schema.json`.
 */

/** Coordinate space negotiated during `initialize`. */
export type PositionEncoding = 'utf-8' | 'utf-16';

/** Parameters for the `initialize` request. */
export interface InitializeParams {
  readonly locale?: string;
  readonly positionEncodings: readonly PositionEncoding[];
}

/** Response to the `initialize` request. */
export interface InitializeResult {
  readonly positionEncoding: PositionEncoding;
  readonly diagnosticSource: string;
}

/** Diagnostic reported against mapper options in `tsconfig.json`. */
export interface OptionDiagnosticResult {
  readonly path: readonly (string | number)[];
  readonly messageText: string;
  readonly code: number;
}

/** Parameters for the `openProject` request. */
export interface OpenProjectParams {
  readonly configFileName: string;
  readonly projectHandle: string;
  readonly options?: unknown;
  readonly compilerOptions: Readonly<Record<string, unknown>>;
}

/** Response to the `openProject` request. */
export interface OpenProjectResult {
  readonly configIdentity?: string;
  readonly watchedFiles?: readonly string[];
  readonly optionDiagnostics?: readonly OptionDiagnosticResult[];
}

/** Parameters for the `closeProject` request. */
export interface CloseProjectParams {
  readonly projectHandle: string;
}

/** Parameters for the `transform` request. */
export interface TransformParams {
  readonly fileName: string;
  readonly content: string;
  readonly projectHandle: string;
}

/** `[virtualStart, virtualLength, originalStart, originalLength, kind, features?]` */
export type SpanMapSegment = readonly [number, number, number, number, number, number?];

/** Mapper-authored diagnostic in original-source coordinates. */
export interface MapperDiagnostic {
  readonly messageText: string;
  readonly start: number;
  readonly length: number;
  readonly code: number;
}

/** Response to the `transform` request. */
export interface TransformResult {
  readonly text: string;
  readonly extension: '.ts' | '.tsx' | '.js' | '.jsx' | '.mts' | '.cts' | '.mjs' | '.cjs' | '.json';
  readonly mappings?: readonly SpanMapSegment[] | null;
  readonly diagnostics?: readonly MapperDiagnostic[];
}

/** Incoming JSON-RPC 2.0 request envelope. */
export interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: unknown;
}

/** Outgoing JSON-RPC 2.0 response envelope. */
export interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

/** Content-Length framed stream parser for JSON-RPC messages over stdio. */
export class FrameDecoder {
  #buffer: Buffer = Buffer.alloc(0);

  /** Appends raw bytes and returns all complete JSON-RPC message strings decoded so far. */
  push(chunk: Buffer): string[] {
    this.#buffer = this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk]);
    const messages: string[] = [];
    while (true) {
      const sep = this.#buffer.indexOf('\r\n\r\n');
      if (sep === -1) {
        break;
      }
      const headerText = this.#buffer.subarray(0, sep).toString('ascii');
      const lengthMatch = /Content-Length:\s*(\d+)/iu.exec(headerText);
      if (lengthMatch === null) {
        this.#buffer = this.#buffer.subarray(sep + 4);
        continue;
      }
      const bodyLen = Number.parseInt(lengthMatch[1] ?? '0', 10);
      const total = sep + 4 + bodyLen;
      if (this.#buffer.length < total) {
        break;
      }
      messages.push(this.#buffer.subarray(sep + 4, total).toString('utf8'));
      this.#buffer = this.#buffer.subarray(total);
    }
    return messages;
  }
}

/** Encodes one JSON-RPC response payload with a `Content-Length` header. */
export function encodeFrame(response: JsonRpcResponse): Buffer {
  const body = Buffer.from(JSON.stringify(response), 'utf8');
  const header = Buffer.from(`Content-Length: ${String(body.length)}\r\n\r\n`, 'ascii');
  return Buffer.concat([header, body]);
}
