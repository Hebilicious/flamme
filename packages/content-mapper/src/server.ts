/**
 * Stdio JSON-RPC entry point spawned by TypeScript 7.1 (`package.json#typescript.contentMapper.exec`).
 *
 * Routes any incidental `console.log` calls to `stderr` so `stdout` carries exclusively
 * Content-Length framed JSON-RPC responses.
 */
import { createContentMapper } from './mapper.js';
import { FrameDecoder, encodeFrame, type JsonRpcRequest } from './protocol.js';

console.log = (...args: unknown[]) => {
  console.error(...args);
};

const mapper = createContentMapper();
const decoder = new FrameDecoder();
let queue: Promise<void> = Promise.resolve();

function writeResponse(payload: Buffer): void {
  process.stdout.write(payload);
}

process.stdin.on('data', (chunk: Buffer) => {
  const messages = decoder.push(chunk);
  for (const raw of messages) {
    queue = queue.then(async () => {
      let request: JsonRpcRequest;
      try {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON-RPC frame parsed from stdio
        request = JSON.parse(raw) as JsonRpcRequest;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        writeResponse(
          encodeFrame({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: `Parse error: ${message}` },
          }),
        );
        return undefined;
      }
      const response = await mapper.handleRequest(request);
      if (response !== null) {
        writeResponse(encodeFrame(response));
      }
      return undefined;
    });
  }
});

process.stdin.on('end', () => {
  void queue.finally(() => {
    mapper.dispose();
  });
});
