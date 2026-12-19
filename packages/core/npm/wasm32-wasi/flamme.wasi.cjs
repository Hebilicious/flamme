/**
 * WebAssembly (`wasm32-wasip1-threads`) fallback binding for `@flamme-graphql/core`.
 *
 * Loads `flamme.wasm32-wasi.wasm` synchronously through `@napi-rs/wasm-runtime`,
 * exposing the same `version()`, `compile()`, and `compileProject()` entry points
 * as the native `.node` addons.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const {
  WASI,
  createContext,
  emnapiAsyncWorkPlugin,
  emnapiTSFNPlugin,
  instantiateNapiModuleSync,
} = require('@napi-rs/wasm-runtime');

const wasmFilePath = path.join(__dirname, 'flamme.wasm32-wasi.wasm');
const workerFilePath = path.join(__dirname, 'wasi-worker.mjs');
const rootDir = path.parse(process.cwd()).root;
const preopens = { [rootDir]: rootDir };

const wasi = new WASI({
  version: 'preview1',
  fs,
  preopens,
  env: process.env,
});

const sharedMemory = new WebAssembly.Memory({
  initial: 2048,
  maximum: 65536,
  shared: true,
});

function sanitizeWorkerExecArgv(argv) {
  const sanitized = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--input-type') {
      index += 1;
      continue;
    }
    if (arg.startsWith('--input-type=')) {
      continue;
    }
    sanitized.push(arg);
  }
  return sanitized;
}

const workerExecArgv = sanitizeWorkerExecArgv(process.execArgv);

function unrefWorker(worker) {
  for (const symbol of Object.getOwnPropertySymbols(worker)) {
    const label = symbol.toString();
    if (label.includes('kPublicPort') || label.includes('kHandle')) {
      const handle = worker[symbol];
      if (handle && typeof handle === 'object') {
        handle.ref = () => {};
      }
    }
  }
  worker.unref();
}

const { napiModule } = instantiateNapiModuleSync(fs.readFileSync(wasmFilePath), {
  context: createContext(),
  asyncWorkPoolSize: 4,
  reuseWorker: true,
  plugins: [emnapiAsyncWorkPlugin, emnapiTSFNPlugin],
  wasi,
  onCreateWorker() {
    const worker = new Worker(workerFilePath, {
      execArgv: workerExecArgv,
      workerData: { rootDir },
    });
    unrefWorker(worker);
    return worker;
  },
  overwriteImports(importObject) {
    importObject.env = {
      ...importObject.env,
      ...importObject.napi,
      ...importObject.emnapi,
      memory: sharedMemory,
    };
    return importObject;
  },
  beforeInit({ instance }) {
    for (const name of Object.keys(instance.exports)) {
      if (name.startsWith('__napi_register__')) {
        instance.exports[name]();
      }
    }
  },
});

module.exports = napiModule.exports;
module.exports.version = napiModule.exports.version;
module.exports.compile = napiModule.exports.compile;
module.exports.compileProject = napiModule.exports.compileProject;
