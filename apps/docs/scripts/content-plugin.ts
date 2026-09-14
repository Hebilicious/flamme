/**
 * The `vite dev` half of the markdown pipeline.
 *
 * In a build, `scripts/build.ts` runs the pipeline before Vite starts, so this plugin does nothing and
 * the generated module is already on disk. In `vite dev` there is no such step, so the plugin runs the
 * pipeline once and again whenever a page's markdown changes, then asks Vite for a full reload: the
 * generated module is imported by the app, not by a virtual id, so a reload is what re-reads it.
 */

import { resolve } from 'node:path';

import type { Plugin } from 'vite';

import {
  appDir,
  buildContent,
  buildSearchIndex,
  writeContentModule,
  writeSearchIndex,
} from './build-content.ts';

/** `apps/docs/docs` and `apps/docs/content`; the two markdown directories the pipeline reads. */
const WATCHED = [resolve(appDir, '../../docs'), resolve(appDir, 'content')];

/** `true` for a markdown file under either directory. */
function isSourceMarkdown(file: string): boolean {
  return file.endsWith('.md') && WATCHED.some((dir) => file.startsWith(dir));
}

/** The plugin `vite.config.ts` registers first. */
export function docsContent(): Plugin {
  let pending: Promise<void> | null = null;
  const regenerate = (): Promise<void> => {
    pending ??= buildContent()
      .then(async ({ content, warnings }) => {
        await writeContentModule(content);
        await writeSearchIndex(buildSearchIndex(content));
        for (const warning of warnings) {
          console.warn(`[docs-content] ${warning}`);
        }
        return undefined;
      })
      .finally(() => {
        pending = null;
        return undefined;
      });
    return pending;
  };
  return {
    name: 'flamme-docs-content',
    apply: 'serve',
    async configureServer(server) {
      await regenerate();
      server.watcher.add(WATCHED);
      server.watcher.on('change', (file) => {
        if (!isSourceMarkdown(file)) return;
        void regenerate().then(() => {
          server.ws.send({ type: 'full-reload' });
          return undefined;
        });
      });
    },
  };
}
