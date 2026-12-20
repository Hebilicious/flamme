import { bindings, defineConfig } from 'cf/config';

export const WORKER_RUN_FIRST: readonly string[] = [
  '/*',
  '!/assets/*',
  '!/hero/*',
  '!/sw.js',
  '!/precache-manifest.json',
  '!/search-index.json',
  '!/manrope.woff2',
  '!/manrope-LICENSE.txt',
  '!/favicon.*',
  '!/favicon-*.png',
  '!/apple-touch-icon.png',
  '!/mark.svg',
  '!/wordmark.svg',
  '!/llms.txt',
  '!/llms-full.txt',
  '!/robots.txt',
  '!/sitemap.xml',
  '!/*.md',
  '!/errors/*.md',
  '!/api-reference/*.md',
];

export default defineConfig({
  worker: {
    name: 'flamme',
    compatibilityDate: '2026-12-01',
    workersDev: true,
    entrypoint: './src/worker.ts',
    env: {
      ASSETS: bindings.assets(),
    },
    assets: {
      htmlHandling: 'drop-trailing-slash',
      notFoundHandling: 'none',
      runWorkerFirst: [...WORKER_RUN_FIRST],
    },
  },
});
