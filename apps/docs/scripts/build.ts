/**
 * The build: content, `llms.txt`, client bundle, SSR bundle, prerender, service worker, and
 * Cloudflare Build Output v1 (Worker bundle + static assets).
 *
 * One script rather than a chain of shell commands, because the steps share state: the content module
 * is generated first (so the client and Worker bundles can import it), the SSR build's output is what
 * the prerender imports, and the prerender is what writes the service worker's version.
 *
 *   `vite build`             → `dist/` (the client, the CSS, `index.html` as a template, `llms.txt`)
 *   `vite build --ssr`       → `dist-ssr/entry-server.js` (the prerender & local serve entry)
 *   `scripts/prerender.ts`   → `dist/<route>/index.html`, `dist/precache-manifest.json`, `dist/sw.js`
 *   Cloudflare Build Output  → `.cloudflare/output/v1/` (self-contained Worker + static assets)
 *
 * The moon `docs-app:build` task runs this file directly.
 */

import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { build } from 'vite';

import { WORKER_RUN_FIRST } from '../cloudflare.config.ts';
import {
  appDir,
  buildContent,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSearchIndex,
  buildSitemapXml,
  stageBrandAssets,
  writeContentModule,
  writeCrawlerFiles,
  writeErrorMarkdownFiles,
  writeLlmsFullTxt,
  writeLlmsTxt,
  writePageMarkdownFiles,
  writeSearchIndex,
} from './build-content.ts';
import { prerender } from './prerender.ts';

/** Emits Cloudflare Build Output Specification v1 (`.cloudflare/output/v1/`) for `cf deploy --prebuilt`. */
async function writeCloudflareOutput(isPreview: boolean): Promise<void> {
  const outputRoot = resolve(appDir, '.cloudflare/output/v1');
  const workerDir = resolve(outputRoot, 'workers/default');
  const bundleDir = resolve(workerDir, 'bundle');
  const assetsDir = resolve(workerDir, 'assets');

  await rm(resolve(appDir, '.cloudflare/output'), { recursive: true, force: true });
  await mkdir(bundleDir, { recursive: true });

  await build({
    root: appDir,
    configFile: resolve(appDir, 'vite.config.ts'),
    ssr: { noExternal: true },
    build: {
      ssr: resolve(appDir, 'src/worker.ts'),
      outDir: bundleDir,
      emptyOutDir: true,
      sourcemap: false,
      minify: true,
      rolldownOptions: {
        output: {
          entryFileNames: 'index.js',
          codeSplitting: false,
        },
      },
    },
  });

  await cp(resolve(appDir, 'dist'), assetsDir, {
    recursive: true,
    filter: (source) => !source.endsWith('.map'),
  });

  await writeFile(
    resolve(outputRoot, 'config.json'),
    `${JSON.stringify({ buildContext: { isPreview } }, null, 2)}\n`,
    'utf8',
  );

  await writeFile(
    resolve(workerDir, 'worker.config.json'),
    `${JSON.stringify(
      {
        name: 'flamme',
        compatibilityDate: '2026-12-01',
        workersDev: true,
        env: {
          ASSETS: { type: 'assets' },
        },
        assets: {
          htmlHandling: 'drop-trailing-slash',
          notFoundHandling: 'none',
          runWorkerFirst: [...WORKER_RUN_FIRST],
        },
        manifest: {
          type: 'complete',
          mainModule: 'index.js',
          modules: {
            'index.js': { type: 'esm' },
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

/** Runs the whole build and prints what it produced. */
export async function buildApp(): Promise<void> {
  const { content, pageMarkdowns, errorMarkdowns, warnings } = await buildContent();
  await writeContentModule(content);
  await writePageMarkdownFiles(pageMarkdowns);
  await writeErrorMarkdownFiles(errorMarkdowns);
  const index = buildSearchIndex(content);
  await writeSearchIndex(index);
  await writeLlmsTxt(buildLlmsTxt(content));
  await writeLlmsFullTxt(buildLlmsFullTxt(content, pageMarkdowns, errorMarkdowns));
  await writeCrawlerFiles(buildRobotsTxt(), buildSitemapXml(content));
  await stageBrandAssets();
  console.log(
    `build: content ${content.pages.length} pages, ${content.errorCodes.length} error codes, ${index.entries.length} search entries, llms.txt, llms-full.txt`,
  );
  for (const warning of warnings) {
    console.warn(`build: content warning: ${warning}`);
  }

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
  const isPreview = process.env['FLAMME_CF_PREVIEW'] === '1';
  await writeCloudflareOutput(isPreview);
  console.log(
    `build: ${result.routes.length} prerendered routes, ${result.files.length} precached files, ` +
      `service worker cache ${result.version}, cloudflare output (${isPreview ? 'preview' : 'production'})`,
  );
}

await buildApp();
