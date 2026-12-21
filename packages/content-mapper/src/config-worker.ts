/**
 * Disposable `worker_threads` worker that loads a project's Flamme configuration and local
 * GraphQL schema SDL files in a fresh ESM module graph.
 *
 * Running config evaluation in a short-lived worker avoids Node's permanent ESM cache when users
 * edit `flamme.config.ts` or any module it imports, and `module.registerHooks` captures every
 * local file loaded during evaluation so TypeScript watches them via `watchedFiles`.
 */
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

import {
  clientConfig,
  clientsOf,
  findConfigFile,
  loadConfig,
  nativeConfig,
  readSchemaSourceForCompiler,
  resolveConfig,
  toPosix,
  type ResolvedConfig,
} from '@flamme-graphql/core';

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

async function readLocalSchema(
  config: ResolvedConfig,
  watched: Set<string>,
  diagnostics: OptionDiagnosticResult[],
): Promise<{ readonly sdl: string; readonly schemaPath: string | null } | undefined> {
  if (config.schemaPath === undefined && config.schema === undefined && config.url !== undefined) {
    diagnostics.push({
      path: ['schema'],
      code: 2002,
      messageText:
        `Flamme content mapper does not fetch remote schema "${config.url}" during type checking; ` +
        'point schemaPath at a local SDL snapshot.',
    });
    return undefined;
  }
  try {
    const loaded = await readSchemaSourceForCompiler({
      projectDir: config.projectDir,
      ...(config.schemaPath === undefined ? {} : { schemaPath: config.schemaPath }),
      ...(config.schema === undefined ? {} : { schema: config.schema }),
    });
    const isFile = loaded.file !== '<inline>' && loaded.file !== '<introspection>';
    if (isFile) {
      watched.add(normalize(loaded.file));
    }
    return { sdl: loaded.sdl, schemaPath: isFile ? toPosix(loaded.file) : null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push({
      path: ['schema'],
      code: 2002,
      messageText: `Flamme content mapper could not read schema: ${message}`,
    });
    return undefined;
  }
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

function findConfigUpwards(startDir: string): string | undefined {
  let current = normalize(startDir);
  while (true) {
    const found = findConfigFile(current);
    if (found !== undefined) {
      return found;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

async function run(): Promise<ConfigWorkerOutput> {
  const input = parseWorkerInput(workerData);
  const initialDir = normalize(input.projectDir);
  const watched = new Set<string>();
  const optionDiagnostics: OptionDiagnosticResult[] = [];

  const hooks = registerHooks({
    load(url, context, nextLoad) {
      recordLocalUrl(url, watched);
      return nextLoad(url, context);
    },
  });

  try {
    let resolved: ResolvedConfig;
    const explicitConfig =
      input.configPath === undefined
        ? findConfigUpwards(initialDir)
        : resolve(initialDir, input.configPath);
    const projectDir =
      explicitConfig !== undefined && existsSync(explicitConfig)
        ? normalize(dirname(explicitConfig))
        : initialDir;

    if (explicitConfig !== undefined && existsSync(explicitConfig)) {
      watched.add(normalize(explicitConfig));
      resolved = await loadConfig(projectDir, { configFile: explicitConfig });
    } else {
      const schemaCandidate = resolve(projectDir, input.schemaPath ?? './schema.graphql');
      resolved = resolveConfig(
        {
          schemaPath: schemaCandidate,
          ...(input.include === undefined ? {} : { include: [...input.include] }),
        },
        projectDir,
      );
    }

    const clients: ResolvedMapperClient[] = [];
    const clientEntries = clientsOf(resolved);
    if (clientEntries.length > 0) {
      const loadedClients = await Promise.all(
        clientEntries.map(async (entry) => {
          const sub = clientConfig(resolved, entry.name);
          const schema = await readLocalSchema(sub, watched, optionDiagnostics);
          return schema === undefined
            ? undefined
            : {
                name: entry.name,
                schemaSdl: schema.sdl,
                schemaPath: schema.schemaPath,
                config: nativeConfig(sub),
              };
        }),
      );
      for (const client of loadedClients) {
        if (client !== undefined) {
          clients.push(client);
        }
      }
    } else {
      const schema = await readLocalSchema(resolved, watched, optionDiagnostics);
      if (schema !== undefined) {
        clients.push({
          name: 'default',
          schemaSdl: schema.sdl,
          schemaPath: schema.schemaPath,
          config: nativeConfig(resolved),
        });
      }
    }

    return {
      projectDir: toPosix(projectDir),
      clients,
      watchedFiles: [...watched].toSorted(),
      optionDiagnostics,
    };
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
