/**
 * Disposable `worker_threads` worker that loads a project's Flamme configuration and local
 * GraphQL schema SDL files in a fresh ESM module graph.
 *
 * Running config evaluation in a short-lived worker avoids Node's permanent ESM cache when users
 * edit `flamme.config.ts` or any module it imports, and `module.registerHooks` captures every
 * local file loaded during evaluation so TypeScript watches them via `watchedFiles`.
 */
import { registerHooks } from 'node:module';
import { normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

import { loadProjectConfig } from './project-config.js';
import type { OptionDiagnosticResult } from './protocol.js';

/** Input passed to the config loader worker via `workerData`. */
export interface ConfigWorkerInput {
  readonly projectDir: string;
  readonly configPath?: string;
  readonly schemaPath?: string;
  readonly include?: readonly string[];
}

/** One resolved client returned to the mapper parent process. */
export interface ResolvedMapperClient {
  readonly name: string;
  readonly schemaSdl: string;
  readonly schemaPath: string | null;
  readonly config: Record<string, unknown>;
}

/** Output posted back to the mapper parent process. */
export interface ConfigWorkerOutput {
  readonly projectDir: string;
  readonly clients: readonly ResolvedMapperClient[];
  readonly watchedFiles: readonly string[];
  readonly optionDiagnostics: readonly OptionDiagnosticResult[];
}

function recordLocalUrl(url: string, watched: Set<string>): void {
  if (!url.startsWith('file://')) {
    return;
  }
  const filePath = fileURLToPath(url);
  if (filePath.includes('/node_modules/') || filePath.includes('\\node_modules\\')) {
    return;
  }
  watched.add(normalize(filePath));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWorkerInput(raw: unknown): ConfigWorkerInput {
  if (!isRecord(raw)) {
    throw new Error('config worker received invalid input');
  }
  const projectDir = raw['projectDir'];
  if (typeof projectDir !== 'string') {
    throw new Error('config worker requires string projectDir');
  }
  const configPath = typeof raw['configPath'] === 'string' ? raw['configPath'] : undefined;
  const schemaPath = typeof raw['schemaPath'] === 'string' ? raw['schemaPath'] : undefined;
  const include = Array.isArray(raw['include'])
    ? raw['include'].filter((entry): entry is string => typeof entry === 'string')
    : undefined;
  return {
    projectDir,
    ...(configPath === undefined ? {} : { configPath }),
    ...(schemaPath === undefined ? {} : { schemaPath }),
    ...(include === undefined ? {} : { include }),
  };
}

async function run(): Promise<ConfigWorkerOutput> {
  const input = parseWorkerInput(workerData);
  const watched = new Set<string>();
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      recordLocalUrl(url, watched);
      return nextLoad(url, context);
    },
  });

  try {
    return await loadProjectConfig(input, watched);
  } finally {
    hooks.deregister();
  }
}

if (parentPort !== null) {
  const port = parentPort;
  void (async () => {
    try {
      const output = await run();
      port.postMessage({ ok: true, output });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      port.postMessage({ ok: false, error: message });
    }
  })();
}
