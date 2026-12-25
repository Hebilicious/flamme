/**
 * WebAssembly (`wasm32-wasip1-threads`) fallback binding for `@flamme-graphql/core`.
 *
 * Loads `flamme.wasm32-wasi.wasm` synchronously through `@napi-rs/wasm-runtime`,
 * exposing the same entry points as the native `.node` addons.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';

import {
  WASI,
  createContext,
  emnapiAsyncWorkPlugin,
  emnapiTSFNPlugin,
  instantiateNapiModuleSync,
} from '@napi-rs/wasm-runtime';

interface FlammeWasiExports {
  readonly version: () => string;
  readonly compile: (requestJson: string) => string;
  readonly compileProject: (requestJson: string) => string;
  readonly lspCreateSession: (presetJson: string) => number;
  readonly lspHandleMessage: (sessionId: number, messageJson: string) => string;
  readonly lspCloseSession: (sessionId: number) => void;
}

function sanitizeWorkerExecArgv(argv: readonly string[]): string[] {
  const sanitized: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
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

function assertWasiExports(value: Record<string, unknown>): FlammeWasiExports {
  const versionValue = value['version'];
  const compileValue = value['compile'];
  const compileProjectValue = value['compileProject'];
  const lspCreateValue = value['lspCreateSession'];
  const lspHandleValue = value['lspHandleMessage'];
  const lspCloseValue = value['lspCloseSession'];
  if (
    typeof versionValue !== 'function' ||
    typeof compileValue !== 'function' ||
    typeof compileProjectValue !== 'function' ||
    typeof lspCreateValue !== 'function' ||
    typeof lspHandleValue !== 'function' ||
    typeof lspCloseValue !== 'function'
  ) {
    throw new Error('flamme-napi WASI module is missing expected exports');
  }
  return {
    version: () => String(Reflect.apply(versionValue, value, [])),
    compile: (requestJson: string) => String(Reflect.apply(compileValue, value, [requestJson])),
    compileProject: (requestJson: string) =>
      String(Reflect.apply(compileProjectValue, value, [requestJson])),
    lspCreateSession: (presetJson: string) =>
      Number(Reflect.apply(lspCreateValue, value, [presetJson])),
    lspHandleMessage: (sessionId: number, messageJson: string) =>
      String(Reflect.apply(lspHandleValue, value, [sessionId, messageJson])),
    lspCloseSession: (sessionId: number) => {
      Reflect.apply(lspCloseValue, value, [sessionId]);
    },
  };
}

const wasmFilePath = path.resolve(__dirname, '..', 'flamme.wasm32-wasi.wasm');
const workerFilePath = path.join(__dirname, 'wasi-worker.js');
const rootDir = path.parse(process.cwd()).root;
const preopens = { [rootDir]: rootDir };
const workerExecArgv = sanitizeWorkerExecArgv(process.execArgv);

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
    worker.unref();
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
        const registrar = instance.exports[name];
        if (typeof registrar === 'function') {
          Reflect.apply(registrar, undefined, []);
        }
      }
    }
  },
});

const bindings = assertWasiExports(napiModule.exports);

export const version: () => string = bindings.version;
export const compile: (requestJson: string) => string = bindings.compile;
export const compileProject: (requestJson: string) => string = bindings.compileProject;
export const lspCreateSession: (presetJson: string) => number = bindings.lspCreateSession;
export const lspHandleMessage: (sessionId: number, messageJson: string) => string =
  bindings.lspHandleMessage;
export const lspCloseSession: (sessionId: number) => void = bindings.lspCloseSession;

export const compileTree = napiModule.exports['compileTree'];
export const land = napiModule.exports['land'];
export const analyzeUsage = napiModule.exports['analyzeUsage'];
export const analyzeImpact = napiModule.exports['analyzeImpact'];
export const analyzeCardinality = napiModule.exports['analyzeCardinality'];
export const analyzeDiff = napiModule.exports['analyzeDiff'];
export const hostFilesystem = true;
