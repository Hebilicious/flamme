/**
 * `@flamme-graphql/pothos/vite` — Vite plugin that synchronizes a Pothos `GraphQLSchema` to a
 * deterministic `schema.graphql` file before Flamme's build/dev compilation and on watched
 * server-file edits without touching mtime when the printed SDL is unchanged.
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
  /** Optional callback invoked after every completed sync attempt. */
  readonly onSync?: (result: WriteFlammeSchemaResult) => void;
  /** Optional callback invoked when a background dev-watcher sync fails. */
  readonly onError?: (error: unknown) => void;
}

type SyncState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'syncing';
      pending: boolean;
      readonly run: Promise<WriteFlammeSchemaResult | null>;
    }
  | { readonly kind: 'disposed' };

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
 * Vite plugin (`enforce: 'pre'`) that keeps `schema.graphql` synced from a Pothos schema before
 * `@flamme-graphql/vite` compiles, so Vite, `@flamme-graphql/content-mapper`, and `flamme-lsp`
 * always see fresh SDL.
 */
export function flammePothosSchema(options: FlammePothosViteOptions): Plugin {
  let rootDir = process.cwd();
  let devServer: ViteDevServer | null = null;
  let matchesWatch: ((file: string) => boolean) | null = null;
  let detachWatcher: (() => void) | null = null;
  let state: SyncState = { kind: 'idle' };
  let abortController = new AbortController();

  const resolveOutputPath = (): string => {
    const target = options.output ?? './schema.graphql';
    return isAbsolute(target) ? target : resolve(rootDir, target);
  };

  const reportError = (error: unknown): void => {
    options.onError?.(error);
    if (devServer !== null) {
      const message = error instanceof Error ? error.message : String(error);
      devServer.config.logger.error(`[flamme-pothos] schema sync failed: ${message}`);
    }
  };

  const isDisposed = (): boolean => state.kind === 'disposed';

  const runSyncOnce = async (): Promise<WriteFlammeSchemaResult | null> => {
    const loaded =
      typeof options.schema === 'function'
        ? await options.schema({ server: devServer })
        : options.schema;
    if (isDisposed()) {
      return null;
    }
    const printOpts: PrintFlammeSchemaOptions = {
      ...(options.sort === undefined ? {} : { sort: options.sort }),
      ...(options.includeKeyDirective === undefined
        ? {}
        : { includeKeyDirective: options.includeKeyDirective }),
    };
    const result = await writeFlammeSchema(loaded, resolveOutputPath(), {
      ...printOpts,
      signal: abortController.signal,
    });
    if (isDisposed() || (!result.written && result.changed && abortController.signal.aborted)) {
      return null;
    }
    options.onSync?.(result);
    return result;
  };

  const drain = async (reportFailure: boolean): Promise<WriteFlammeSchemaResult | null> => {
    let lastResult: WriteFlammeSchemaResult | null = null;
    let lastError: unknown = null;
    let failed = false;
    try {
      lastResult = await runSyncOnce();
    } catch (error) {
      failed = true;
      lastError = error;
    }

    if (state.kind === 'disposed') {
      return null;
    }
    if (state.kind === 'syncing' && state.pending) {
      if (failed) {
        reportError(lastError);
      }
      state.pending = false;
      return drain(reportFailure);
    }

    state = { kind: 'idle' };
    if (failed) {
      if (reportFailure) {
        reportError(lastError);
        return null;
      }
      throw lastError;
    }
    return lastResult;
  };

  const sync = (reportFailure = false): Promise<WriteFlammeSchemaResult | null> => {
    if (state.kind === 'disposed') {
      return Promise.resolve(null);
    }
    if (state.kind === 'syncing') {
      state.pending = true;
      return state.run;
    }
    const run = drain(reportFailure);
    state = { kind: 'syncing', pending: false, run };
    return run;
  };

  const dispose = (): void => {
    if (state.kind === 'disposed') {
      return;
    }
    state = { kind: 'disposed' };
    abortController.abort();
    detachWatcher?.();
    detachWatcher = null;
  };

  return {
    name: 'vite:flamme-pothos-schema',
    enforce: 'pre',
    async config(userConfig, env) {
      rootDir = userConfig.root !== undefined ? resolve(userConfig.root) : process.cwd();
      if (env.command === 'build') {
        await sync(false);
      }
    },
    configResolved(config) {
      rootDir = config.root;
      matchesWatch = createWatcherPredicate(rootDir, options.watch);
    },
    async configureServer(server) {
      devServer = server;
      abortController = new AbortController();
      await sync(false);
      const onClose = (): void => {
        dispose();
      };
      server.httpServer?.once('close', onClose);
      if (matchesWatch !== null) {
        const predicate = matchesWatch;
        const onFileEvent = (file: string): void => {
          if (state.kind !== 'disposed' && predicate(file)) {
            void sync(true);
          }
        };
        server.watcher.on('change', onFileEvent);
        server.watcher.on('add', onFileEvent);
        server.watcher.on('unlink', onFileEvent);
        detachWatcher = () => {
          server.watcher.off('change', onFileEvent);
          server.watcher.off('add', onFileEvent);
          server.watcher.off('unlink', onFileEvent);
          server.httpServer?.off('close', onClose);
        };
      } else {
        detachWatcher = () => {
          server.httpServer?.off('close', onClose);
        };
      }
    },
    closeBundle() {
      if (devServer !== null) {
        dispose();
      }
    },
    closeWatcher() {
      dispose();
    },
  };
}
