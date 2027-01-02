/** TypeScript writes the declarations. Vite bundles the two public entries, the only JavaScript in `dist`. */
import { execSync } from 'node:child_process';

import { build } from 'vite';

execSync('tsc --build tsconfig.build.json', { stdio: 'inherit' });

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
      entry: { index: 'src/index.ts', sfc: 'src/sfc.ts', persisted: 'src/persisted.ts' },
      formats: ['es'],
    },
    rolldownOptions: {
      external: [/^node:/, 'graphql', 'oxc-parser', '@vue/compiler-sfc'],
      output: { entryFileNames: '[name].js', sourcemapExcludeSources: true },
    },
  },
});
