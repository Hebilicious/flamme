/** Shared Vite 8 production bundle measurement harness for `@flamme-graphql/vue` tree-shake proofs. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build, type Alias } from 'vite';

/** Absolute repository root derived from `packages/vue/test/bundle-helpers.ts`. */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

const TMP_ROOT = join(REPO_ROOT, '.tmp');

/** Measured Vite 8 production bundle output for one fixture entry. */
export interface ProdBundleReport {
  readonly eagerCode: string;
  readonly allCode: string;
  readonly eagerGzBytes: number;
  readonly eagerModuleBytes: ReadonlyMap<string, number>;
  readonly allModuleBytes: ReadonlyMap<string, number>;
}

/** Builds a temporary TypeScript entry with Vite 8 in production mode and returns eager/total measurements. */
export async function buildProdBundle(options: {
  readonly prefix: string;
  readonly entrySource: string;
  readonly alias: readonly Alias[];
  readonly external: readonly string[];
  readonly minify: boolean;
}): Promise<ProdBundleReport> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, options.prefix));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, options.entrySource, 'utf8');
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode: 'production',
      resolve: { alias: [...options.alias] },
      build: {
        write: false,
        minify: options.minify,
        rollupOptions: {
          input: entry,
          external: [...options.external],
        },
      },
    });
    const output = Array.isArray(result) ? result[0] : result;
    if (output === undefined || !('output' in output)) {
      throw new Error('Vite build produced no bundle output');
    }
    const chunks = output.output.filter((chunk) => chunk.type === 'chunk');
    const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
    const entryChunk = chunks.find((chunk) => chunk.isEntry);
    if (entryChunk === undefined) {
      throw new Error('Vite build produced no entry chunk');
    }

    const eagerFiles = new Set<string>();
    const visitEager = (fileName: string): void => {
      if (eagerFiles.has(fileName)) {
        return;
      }
      const chunk = byFile.get(fileName);
      if (chunk === undefined) {
        return;
      }
      eagerFiles.add(fileName);
      for (const imported of chunk.imports) {
        visitEager(imported);
      }
    };
    visitEager(entryChunk.fileName);

    const normalize = (id: string): string =>
      id.replaceAll('\\', '/').replace(`${REPO_ROOT.replaceAll('\\', '/')}/`, '');

    let eagerCode = '';
    const eagerModuleBytes = new Map<string, number>();
    for (const fileName of eagerFiles) {
      const chunk = byFile.get(fileName);
      if (chunk === undefined) {
        continue;
      }
      eagerCode += chunk.code;
      for (const [id, mod] of Object.entries(chunk.modules)) {
        const key = normalize(id);
        eagerModuleBytes.set(key, (eagerModuleBytes.get(key) ?? 0) + mod.renderedLength);
      }
    }

    let allCode = '';
    const allModuleBytes = new Map<string, number>();
    for (const chunk of chunks) {
      allCode += chunk.code;
      for (const [id, mod] of Object.entries(chunk.modules)) {
        const key = normalize(id);
        allModuleBytes.set(key, (allModuleBytes.get(key) ?? 0) + mod.renderedLength);
      }
    }

    return {
      eagerCode,
      allCode,
      eagerGzBytes: gzipSync(eagerCode).byteLength,
      eagerModuleBytes,
      allModuleBytes,
    };
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
