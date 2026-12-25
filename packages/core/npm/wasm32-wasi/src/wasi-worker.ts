/**
 * Worker thread bootstrap for `@flamme-graphql/core-wasm32-wasi`.
 *
 * Hosts WASI thread workers spawned by `flamme-core` during parallel project reads and compiles.
 */
import * as fs from 'node:fs';
import { parse } from 'node:path';
import { parentPort, Worker, workerData } from 'node:worker_threads';

import {
  MessageHandler,
  WASI,
  emnapiAsyncWorkPlugin,
  emnapiTSFNPlugin,
  getDefaultContext,
  instantiateNapiModuleSync,
} from '@napi-rs/wasm-runtime';

function extractRootDir(data: unknown): string {
  if (typeof data === 'object' && data !== null) {
    const candidate: unknown = Reflect.get(data, 'rootDir');
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }
  return parse(process.cwd()).root;
}

Object.assign(globalThis, {
  self: globalThis,
  require,
  Worker,
  postMessage(message: unknown) {
    if (parentPort !== null) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- node:worker_threads MessagePort takes no targetOrigin
      parentPort.postMessage(message);
    }
  },
});

const emnapiContext = getDefaultContext();
const rootDir = extractRootDir(workerData);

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

if (parentPort !== null) {
  parentPort.on('message', (data: unknown) => {
    handler.handle({ data });
  });
}
