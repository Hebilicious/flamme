/**
 * Micro-benchmark for the document-extraction parser swap (`@babel/parser` →
 * `oxc-parser` in `@flamme/core`).
 *
 * It measures `scanCode` — the parser plus the AST walk, which is exactly what
 * changed — over a corpus of the Pokedex application's real `<script>` blocks and
 * `.ts` sources, replicated to `--copies` (default 200) copies of the whole set.
 *
 * Usage:
 *   node test/bench-extract.mjs build --out /tmp/corpus.json [--copies 200]
 *   node test/bench-extract.mjs run --impl <built-extract.js> --corpus /tmp/corpus.json
 *
 * `--impl` must point at a built `dist/extract.js` (ESM). To produce the "before"
 * implementation: `git stash` the swap, `moon run core:build`, copy
 * `packages/core/dist` somewhere outside the repo, `git stash pop`.
 *
 * Each `run` is a fresh process, so its first pass over the corpus is the cold
 * measurement (module load, native binding load, first-call JIT) and the
 * following passes are the warm ones.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../../..', import.meta.url).pathname;
const args = process.argv.slice(2);
const command = args[0];
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};

/** Every `.vue` script block and every `.ts`/`.mts`/`.cts` file of `dir`. */
function collect(dir, out) {
  for (const entry of readdirSync(dir).toSorted()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collect(full, out);
      continue;
    }
    const extension = extname(entry);
    if (extension === '.vue') {
      out.push(full);
    } else if (['.ts', '.mts', '.cts', '.tsx', '.js', '.jsx'].includes(extension)) {
      out.push(full);
    }
  }
  return out;
}

async function build(out, copies) {
  const { parse } = await import('@vue/compiler-sfc');
  const sourceDir = flag('source', join(ROOT, 'apps/pokedex/src'));
  const blocks = [];
  for (const file of collect(sourceDir, [])) {
    const source = readFileSync(file, 'utf8');
    const relativePath = relative(ROOT, file);
    if (extname(file) === '.vue') {
      const { descriptor } = parse(source, { filename: file });
      for (const block of [descriptor.scriptSetup, descriptor.script]) {
        if (block === null || block === undefined) {
          continue;
        }
        const lang = ['ts', 'tsx', 'js', 'jsx'].includes(block.attrs.lang) ? block.attrs.lang : 'js';
        blocks.push({
          file,
          relativePath,
          offset: block.loc.start.offset,
          source,
          code: block.content,
          lang,
        });
      }
      continue;
    }
    const lang = ['.ts', '.mts', '.cts'].includes(extname(file)) ? 'ts' : 'jsx';
    blocks.push({ file, relativePath, offset: 0, source, code: source, lang });
  }

  const corpus = [];
  for (let copy = 0; copy < copies; copy += 1) {
    for (const block of blocks) {
      corpus.push({ ...block, relativePath: `${block.relativePath}#${copy}` });
    }
  }
  const bytes = corpus.reduce((total, entry) => total + entry.code.length, 0);
  writeFileSync(
    out,
    JSON.stringify({ source: relative(ROOT, sourceDir), copies, blocks: blocks.length, bytes, corpus }),
  );
  console.log(
    `corpus: ${blocks.length} blocks x ${copies} copies = ${corpus.length} scans, ${bytes} characters -> ${out}`,
  );
}

async function run(implPath, corpusPath, warmPasses) {
  const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
  // `--impl` is resolved against the caller's cwd, not this file.
  const resolvedImpl = pathToFileURL(resolve(process.cwd(), implPath)).href;
  const module = await import(resolvedImpl);
  const passes = [];
  let candidates = 0;
  // The first pass is the cold one: nothing about the corpus or the parser has
  // been touched yet in this process.
  for (let pass = 0; pass <= warmPasses; pass += 1) {
    const started = performance.now();
    let found = 0;
    for (const entry of corpus.corpus) {
      const result = module.scanCode(
        entry.code,
        entry.file,
        entry.relativePath,
        entry.offset,
        entry.source,
        entry.lang,
      );
      found += result.candidates.length;
    }
    const elapsed = performance.now() - started;
    passes.push(elapsed);
    if (pass === 0) {
      candidates = found;
    }
  }
  const warm = passes.slice(1).toSorted((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        impl: implPath,
        scans: corpus.corpus.length,
        bytes: corpus.bytes,
        candidates,
        coldMs: Number(passes[0].toFixed(1)),
        warmMedianMs: Number((warm[Math.floor(warm.length / 2)] ?? 0).toFixed(1)),
        warmMinMs: Number((warm[0] ?? 0).toFixed(1)),
        warmMaxMs: Number((warm[warm.length - 1] ?? 0).toFixed(1)),
        perPassMs: passes.map((value) => Number(value.toFixed(1))),
      },
      null,
      0,
    ),
  );
}

if (command === 'build') {
  await build(flag('out', '/tmp/oxc-swap/corpus.json'), Number(flag('copies', '200')));
} else if (command === 'run') {
  await run(flag('impl'), flag('corpus', '/tmp/oxc-swap/corpus.json'), Number(flag('warm', '10')));
} else {
  throw new Error(`unknown command: ${command}`);
}
