/** TypeScript builds the declarations and project references. Vite bundles the two public ESM entries. */
import { execFileSync } from 'node:child_process';

import { build } from 'vite';

const tsc = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
execFileSync(tsc, ['--build', 'tsconfig.build.json'], { stdio: 'inherit' });

await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    ssr: true,
    target: 'node24',
    emptyOutDir: false,
    sourcemap: true,
    minify: false,
    lib: {
      entry: { index: 'src/index.ts', sfc: 'src/sfc.ts' },
      formats: ['es'],
    },
    rolldownOptions: {
      external: [/^node:/, 'graphql', 'oxc-parser', '@vue/compiler-sfc'],
      output: { entryFileNames: '[name].js' },
    },
  },
});
