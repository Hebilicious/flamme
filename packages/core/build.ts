/** Compiles `@flamme-graphql/core` and the `@flamme-graphql/core-wasm32-wasi` loader. */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '--build', 'tsconfig.build.json'], { stdio: 'inherit' });
execFileSync(process.execPath, [tsc, '-p', 'npm/wasm32-wasi/tsconfig.build.json'], {
  stdio: 'inherit',
});
