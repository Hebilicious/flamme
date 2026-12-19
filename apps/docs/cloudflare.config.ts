import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'flamme',
    compatibilityDate: '2026-12-01',
    workersDev: true,
    entrypoint: './src/worker.ts',
    assets: {
      htmlHandling: 'drop-trailing-slash',
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
  },
});
