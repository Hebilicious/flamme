/**
 * Compiles the ESM library and the CommonJS entry of the executable, then bundles what the
 * executable loads, AcidCat included, into `dist/bin-main.js`. Node resolves every import of every
 * separate file, which costs more time than running the code. `@flamme-graphql/core` stays outside,
 * because a project's config imports the same copy.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';

import { build } from 'vite';

const tsc = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
execFileSync(tsc, ['--build', 'tsconfig.build.json'], { stdio: 'inherit' });
execFileSync(tsc, ['-p', 'tsconfig.bin.json'], { stdio: 'inherit' });
await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    ssr: true,
    target: 'node24',
    emptyOutDir: false,
    minify: false,
    sourcemap: true,
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
    lib: { entry: { 'bin-main': 'src/bin-main.ts' }, formats: ['es'] },
    rolldownOptions: {
      external: [/^node:/, /^@flamme-graphql\//, /^typescript(?:\/|$)/],
      output: {
        entryFileNames: '[name].js',
        codeSplitting: false,
        sourcemapExcludeSources: true,
      },
    },
  },
  ssr: { noExternal: true },
});
writeFileSync('dist/bin/package.json', '{"type":"commonjs"}\n', 'utf8');
if (process.platform !== 'win32') {
  chmodSync('dist/bin/bin.js', 0o755);
}
