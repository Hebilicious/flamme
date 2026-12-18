/** Compiles both the ESM library and the CommonJS CLI entry point under `dist/bin/`. */
import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';

const tsc = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
execFileSync(tsc, ['--build', 'tsconfig.build.json'], { stdio: 'inherit' });
execFileSync(tsc, ['-p', 'tsconfig.bin.json'], { stdio: 'inherit' });
writeFileSync('dist/bin/package.json', '{"type":"commonjs"}\n', 'utf8');
if (process.platform !== 'win32') {
  chmodSync('dist/bin/bin.js', 0o755);
}
