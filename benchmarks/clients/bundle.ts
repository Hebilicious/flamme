import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { build } from 'vite';

export type BundleSize = {
  minifiedBytes: number;
  gzipBytes: number;
};

/**
 * Bundles one prepared stack's `adapter.ts` as a production browser ES module
 * (tree-shaken and minified via Vite/Rolldown) and returns its minified and
 * level-9 gzipped byte sizes.
 */
export async function measureBundle(dir: string): Promise<BundleSize> {
  const output = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    define: {
      'process.env.NODE_ENV': '"production"',
      __DEV__: 'false',
    },
    resolve: {
      conditions: ['browser', 'import', 'module', 'default'],
    },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: join(dir, 'adapter.ts'),
        formats: ['es'],
        fileName: () => 'bundle.js',
      },
      rollupOptions: {
        external: [],
      },
    },
  });
  const outputs = Array.isArray(output) ? output : [output];
  let combined = '';
  for (const item of outputs) {
    if ('output' in item) {
      for (const chunk of item.output) {
        if (chunk.type === 'chunk') {
          combined += chunk.code;
        }
      }
    }
  }
  const buf = Buffer.from(combined, 'utf8');
  return {
    minifiedBytes: buf.byteLength,
    gzipBytes: gzipSync(buf, { level: 9 }).byteLength,
  };
}
