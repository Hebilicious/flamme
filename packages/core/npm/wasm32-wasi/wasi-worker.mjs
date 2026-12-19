/**
 * Worker thread bootstrap for `@flamme-graphql/core-wasm32-wasi`.
 *
 * Hosts WASI thread workers spawned by `flamme-core` during parallel project reads.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { parse } from 'node:path';
import { parentPort, Worker, workerData } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const {
  WASI,
  MessageHandler,
  emnapiAsyncWorkPlugin,
  emnapiTSFNPlugin,
  getDefaultContext,
  instantiateNapiModuleSync,
} = require('@napi-rs/wasm-runtime');

Object.assign(globalThis, {
  self: globalThis,
  require,
  Worker,
  postMessage(message) {
    if (parentPort) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- node:worker_threads MessagePort takes no targetOrigin
      parentPort.postMessage(message);
    }
  },
});

const emnapiContext = getDefaultContext();
const rootDir =
  workerData && typeof workerData.rootDir === 'string' && workerData.rootDir.length > 0
    ? workerData.rootDir
    : parse(process.cwd()).root;

const handler = new MessageHandler({
  onLoad({ wasmModule, wasmMemory }) {
    const wasi = new WASI({
      version: 'preview1',
      fs,
      env: process.env,
      preopens: { [rootDir]: rootDir },
    });

    return instantiateNapiModuleSync(wasmModule, {
      childThread: true,
      wasi,
      context: emnapiContext,
      plugins: [emnapiAsyncWorkPlugin, emnapiTSFNPlugin],
      overwriteImports(importObject) {
        importObject.env = {
          ...importObject.env,
          ...importObject.napi,
          ...importObject.emnapi,
          memory: wasmMemory,
        };
      },
    });
  },
});

if (parentPort) {
  parentPort.on('message', (data) => {
    handler.handle({ data });
  });
}
