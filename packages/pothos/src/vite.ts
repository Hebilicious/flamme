/**
 * `@flamme-graphql/pothos/vite` — Vite plugin that synchronizes a Pothos `GraphQLSchema` to a
 * deterministic `schema.graphql` file on build/dev start and watched server-file edits without
 * touching mtime when the printed SDL is unchanged.
 */

import { isAbsolute, resolve } from 'node:path';

import type { GraphQLSchema } from 'graphql';
import type { Plugin, ViteDevServer } from 'vite';

import { writeFlammeSchema } from './schema.js';
import type { PrintFlammeSchemaOptions, WriteFlammeSchemaResult } from './types.js';

/** Schema provider accepted by {@link flammePothosSchema}. */
export type PothosSchemaLoader =
  | GraphQLSchema
  | ((context: {
      readonly server: ViteDevServer | null;
    }) => GraphQLSchema | Promise<GraphQLSchema>);

/** Options for {@link flammePothosSchema}. */
export interface FlammePothosViteOptions extends PrintFlammeSchemaOptions {
  /** Executable Pothos `GraphQLSchema` or loader invoked on build/dev sync. */
  readonly schema: PothosSchemaLoader;
  /** Output SDL path, relative to Vite's `root` (default `'./schema.graphql'`). */
  readonly output?: string;
  /**
   * File paths, directory prefixes, or predicate deciding which edited files trigger a re-sync
   * during `vite dev`.
   */
  readonly watch?: string | readonly string[] | ((file: string) => boolean);
  /** Optional callback invoked after every sync attempt. */
  readonly onSync?: (result: WriteFlammeSchemaResult) => void;
}

function normalizePosix(path: string): string {
  return path.replaceAll('\\', '/');
}

function createWatcherPredicate(
  rootDir: string,
  watch: FlammePothosViteOptions['watch'],
): ((file: string) => boolean) | null {
  if (watch === undefined) {
    return null;
  }
  if (typeof watch === 'function') {
    return watch;
  }
  const entries = (typeof watch === 'string' ? [watch] : watch).map((entry) =>
    normalizePosix(isAbsolute(entry) ? entry : resolve(rootDir, entry)),
  );
  return (file: string): boolean => {
    const normalized = normalizePosix(resolve(file));
    return entries.some(
      (entry) => normalized === entry || normalized.startsWith(`${entry.replace(/\/+$/u, '')}/`),
    );
  };
}

/**
 * Vite plugin (`enforce: 'pre'`) that keeps `schema.graphql` synced from a Pothos schema so
 * `@flamme-graphql/vite`, `@flamme-graphql/content-mapper`, and `flamme-lsp` always see fresh SDL.
 */
export function flammePothosSchema(options: FlammePothosViteOptions): Plugin {
  let rootDir = process.cwd();
  let devServer: ViteDevServer | null = null;
  let inFlight: Promise<WriteFlammeSchemaResult> | null = null;
  let queued = false;
  let matchesWatch: ((file: string) => boolean) | null = null;

  const resolveOutputPath = (): string => {
    const target = options.output ?? './schema.graphql';
    return isAbsolute(target) ? target : resolve(rootDir, target);
  };

  const runSyncOnce = async (): Promise<WriteFlammeSchemaResult> => {
    const loaded =
      typeof options.schema === 'function'
        ? await options.schema({ server: devServer })
        : options.schema;
    const printOpts: PrintFlammeSchemaOptions = {
      ...(options.sort === undefined ? {} : { sort: options.sort }),
      ...(options.includeKeyDirective === undefined
        ? {}
        : { includeKeyDirective: options.includeKeyDirective }),
    };
    const result = await writeFlammeSchema(loaded, resolveOutputPath(), printOpts);
    options.onSync?.(result);
    return result;
  };

  const drain = async (): Promise<WriteFlammeSchemaResult> => {
    const result = await runSyncOnce();
    if (!queued) {
      return result;
    }
    queued = false;
    return drain();
  };

  const sync = (): Promise<WriteFlammeSchemaResult> => {
    if (inFlight !== null) {
      queued = true;
      return inFlight;
    }
    inFlight = drain().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return {
    name: 'vite:flamme-pothos-schema',
    enforce: 'pre',
    configResolved(config) {
      rootDir = config.root;
      matchesWatch = createWatcherPredicate(rootDir, options.watch);
    },
    async buildStart() {
      if (devServer === null) {
        await sync();
      }
    },
    async configureServer(server) {
      devServer = server;
      await sync();
      if (matchesWatch !== null) {
        const predicate = matchesWatch;
        const onFileEvent = (file: string): void => {
          if (predicate(file)) {
            void sync().catch((error: unknown) => {
              const message = error instanceof Error ? error.message : String(error);
              server.config.logger.error(`[flamme-pothos] schema sync failed: ${message}`);
            });
          }
        };
        server.watcher.on('change', onFileEvent);
        server.watcher.on('add', onFileEvent);
        server.watcher.on('unlink', onFileEvent);
      }
    },
  };
}
