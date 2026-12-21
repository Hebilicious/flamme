import { bindings, defineConfig } from 'cf/config';

export const WORKER_RUN_FIRST: readonly string[] = ['/graphql'];

export default defineConfig({
  worker: {
    name: 'flamme-pokedex',
    compatibilityDate: '2026-12-01',
    workersDev: true,
    entrypoint: './src/worker.ts',
    env: {
      ASSETS: bindings.assets(),
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: [...WORKER_RUN_FIRST],
    },
  },
});
