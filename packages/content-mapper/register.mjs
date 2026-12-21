/**
 * CLI preload entry point (`node --import @flamme-graphql/content-mapper/register script.ts`).
 *
 * Reads `FLAMME_PROJECT_DIR` (defaults to `process.cwd()`) and optional `FLAMME_CONFIG_FILE`,
 * compiles the project in memory, and registers the Node ESM hooks before user code runs.
 */

import { registerFlammeNodeLoader } from './dist/node-loader.js';

const projectDir = process.env['FLAMME_PROJECT_DIR'];
const configFile = process.env['FLAMME_CONFIG_FILE'];

export const flammeNodeLoader = await registerFlammeNodeLoader({
  ...(projectDir === undefined ? {} : { projectDir }),
  ...(configFile === undefined ? {} : { configFile }),
});
