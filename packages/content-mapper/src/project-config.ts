import { dirname, normalize, resolve } from 'node:path';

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

import type {
  ConfigWorkerInput,
  ConfigWorkerOutput,
  ResolvedMapperClient,
} from './config-worker.js';
import type { OptionDiagnosticResult } from './protocol.js';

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
      for (const file of loaded.files ?? [loaded.file]) {
        watched.add(normalize(file));
      }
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

export function findConfigUpwards(startDir: string): string | undefined {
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

/** Resolve declarative inputs directly or evaluate an executable config in its worker. */
export async function loadProjectConfig(
  input: ConfigWorkerInput,
  watched = new Set<string>(),
): Promise<ConfigWorkerOutput> {
  const optionDiagnostics: OptionDiagnosticResult[] = [];
  const projectDir = normalize(
    input.configPath === undefined ? input.projectDir : dirname(input.configPath),
  );
  let resolved: ResolvedConfig;
  if (input.configPath !== undefined) {
    watched.add(input.configPath);
    resolved = await loadConfig(projectDir, { configFile: input.configPath });
  } else {
    resolved = resolveConfig(
      {
        schemaPath: resolve(projectDir, input.schemaPath ?? './schema.graphql'),
        ...(input.include === undefined ? {} : { include: [...input.include] }),
      },
      projectDir,
    );
  }

  const entries = clientsOf(resolved);
  const clients =
    entries.length > 0
      ? entries.map(({ name }) => ({ name, config: clientConfig(resolved, name) }))
      : [{ name: 'default', config: resolved }];
  const loaded = await Promise.all(
    clients.map(async ({ name, config }): Promise<ResolvedMapperClient | undefined> => {
      const schema = await readLocalSchema(config, watched, optionDiagnostics);
      return schema === undefined
        ? undefined
        : {
            name,
            schemaSdl: schema.sdl,
            schemaPath: schema.schemaPath,
            config: nativeConfig(config),
          };
    }),
  );

  return {
    projectDir: toPosix(projectDir),
    clients: loaded.filter((client) => client !== undefined),
    watchedFiles: [...watched].toSorted(),
    optionDiagnostics,
  };
}
