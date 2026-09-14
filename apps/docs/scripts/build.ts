/**
 * The build: content, client bundle, SSR bundle, prerender, service worker.
 *
 * One script rather than a chain of shell commands, because the steps share state: the content module
 * is generated first (so the client bundle can import it), the SSR build's output is what the
 * prerender imports, and the prerender is what writes the service worker's version.
 *
 *   `vite build`             → `dist/` (the client, the CSS, `index.html` as a template)
 *   `vite build --ssr`       → `dist-ssr/entry-server.js` (the render entry)
 *   `scripts/prerender.ts`   → `dist/<route>/index.html`, `dist/precache-manifest.json`, `dist/sw.js`
 *
 * The moon `build` task runs this file; `apps/docs/package.json`'s `build` script does the same, so an
 * app-scoped build needs no task runner.
 */

import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

import { build } from 'vite';

import { appDir, buildContent, buildSearchIndex, writeContentModule, writeSearchIndex } from './build-content.ts';
import { prerender } from './prerender.ts';

/** Runs the whole build and prints what it produced. */
export async function buildApp(): Promise<void> {
  const { content, warnings } = await buildContent();
  await writeContentModule(content);
  const index = buildSearchIndex(content);
  await writeSearchIndex(index);
  console.log(`build: content ${content.pages.length} pages, ${index.entries.length} search entries`);
  for (const warning of warnings) {
    console.warn(`build: content warning: ${warning}`);
  }

  // `dist-ssr` is a build scratch directory: the prerender imports it, then it is only kept for a
  // reader who wants to inspect the render entry.
  await rm(resolve(appDir, 'dist-ssr'), { recursive: true, force: true });

  await build({
    root: appDir,
    configFile: resolve(appDir, 'vite.config.ts'),
    build: { outDir: 'dist', emptyOutDir: true, sourcemap: true },
  });
  await build({
    root: appDir,
    configFile: resolve(appDir, 'vite.config.ts'),
    build: {
      ssr: resolve(appDir, 'src/entry-server.ts'),
      outDir: 'dist-ssr',
      emptyOutDir: true,
      sourcemap: true,
    },
  });

  const result = await prerender();
  console.log(
    `build: ${result.routes.length} prerendered routes, ${result.files.length} precached files, ` +
      `service worker cache ${result.version}`,
  );
}

await buildApp();
