/**
 * Builds the Pokédex client SPA (`dist/`) and Cloudflare Build Output v1 (`.cloudflare/output/v1/`)
 * for deployment via `cf deploy --prebuilt` and `cf previews deploy --prebuilt`.
 */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';

import { WORKER_RUN_FIRST } from '../cloudflare.config.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Emits Cloudflare Build Output Specification v1 (`.cloudflare/output/v1/`) for `cf`. */
async function writeCloudflareOutput(isPreview: boolean): Promise<void> {
  const outputRoot = resolve(appDir, '.cloudflare/output/v1');
  const workerDir = resolve(outputRoot, 'workers/default');
  const bundleDir = resolve(workerDir, 'bundle');
  const assetsDir = resolve(workerDir, 'assets');

  await rm(resolve(appDir, '.cloudflare/output'), { recursive: true, force: true });
  await mkdir(bundleDir, { recursive: true });

  await build({
    root: appDir,
    configFile: false,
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
        name: 'flamme-pokedex',
        compatibilityDate: '2026-12-01',
        workersDev: true,
        env: {
          ASSETS: { type: 'assets' },
        },
        assets: {
          notFoundHandling: 'single-page-application',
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

/** Runs the client build and emits the Cloudflare Build Output v1 bundle. */
export async function buildApp(): Promise<void> {
  await build({
    root: appDir,
    configFile: resolve(appDir, 'vite.config.ts'),
    build: { outDir: 'dist', emptyOutDir: true },
  });

  const isPreview = process.env['FLAMME_CF_PREVIEW'] === '1';
  await writeCloudflareOutput(isPreview);
  console.log(
    `build: pokedex client + cloudflare output (${isPreview ? 'preview' : 'production'})`,
  );
}

await buildApp();
