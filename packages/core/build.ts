/** Compiles `@flamme-graphql/core` and the `@flamme-graphql/core-wasm32-wasi` loader. */
import { execFileSync } from 'node:child_process';

const tsc = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
execFileSync(tsc, ['--build', 'tsconfig.build.json'], { stdio: 'inherit' });
execFileSync(tsc, ['-p', 'npm/wasm32-wasi/tsconfig.build.json'], { stdio: 'inherit' });
