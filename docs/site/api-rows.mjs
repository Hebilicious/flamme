#!/usr/bin/env node
/**
 * Generates the `api-reference.md` tables from the packages' public entry points.
 *
 * The source of truth is `packages/<name>/src/index.ts`: the set of names a package
 * re-exports *is* its public API. For each name this resolves the declaring file through the
 * re-export graph and transcribes the declaration, so a new export cannot land without a row
 * and a removed one cannot leave a stale row behind.
 *
 * Usage:  node docs/site/api-rows.mjs [--check]
 *
 *   (default)  print the tables
 *   --check    print a report of names the committed `docs/api-reference.md` does not list, and
 *              exit non-zero when the page is out of date
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

const PACKAGES = ['core', 'runtime', 'vue', 'vite', 'cli', 'router'];

/**
 * The subpath entries, which are as public as a package root.
 *
 * `@flamme/router/auto` is what an app imports (the generated route module imports it too) and
 * `@flamme/router/codegen` is the Node-side generator; `@flamme/core/sfc` is the SFC analyzer seam.
 * A package root's section does not describe them, so each gets its own.
 */
const SUBENTRIES = [
  {
    key: 'router/auto',
    title: '@flamme/router/auto',
    file: 'packages/router/src/auto.ts',
    blurb: '**The entry an app imports.** Filesystem routing with automatic loaders: `createFlammeRouter`, `usePageQuery`, the route table types and the generator\'s runtime contract.',
  },
  {
    key: 'router/codegen',
    title: '@flamme/router/codegen',
    file: 'packages/router/src/codegen.ts',
    blurb: '**Node only.** The filesystem route generator: the conventions, the planner and the two emitters `@flamme/vite` and `flammeRoutesPlugin()` call.',
  },
  {
    key: 'core/sfc',
    title: '@flamme/core/sfc',
    file: 'packages/core/src/sfc.ts',
    blurb: '**Node only.** The SFC analyzer seam: the Vize and `@vue/compiler-sfc` backends behind one interface.',
  },
];

/** Names re-exported from another package, which the owning package's section documents. */
const FOREIGN = new Set(['Pending', 'PendingValue', 'isLoaded', 'isPending', 'fragmentKey', 'isFragmentRef', 'DataLoaderPlugin', 'reroute']);

// ---------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------

/** Removes comments while preserving newlines and leaving string contents untouched. */
function stripComments(text) {
  let out = '';
  let quote = null;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (quote !== null) {
      out += c;
      if (c === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const block = text.slice(i, end === -1 ? text.length : end + 2);
      out += block.replace(/[^\n]/g, ' ');
      i += block.length;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** The end offset of the brace group that opens at `from`. */
function endOfBlock(src, from) {
  let depth = 0;
  let quote = null;
  for (let i = from; i < src.length; i += 1) {
    const c = src[i];
    if (quote !== null) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The declaration of `name` in `source`, with comments stripped and whitespace collapsed. */
function declaration(source, name) {
  const clean = stripComments(source);
  // `export async function`, `export declare const`, ...: the modifiers are optional and any
  // order, which is the difference between finding a declaration and reporting a phantom gap.
  const re = new RegExp(
    `^(?:export\\s+)?(?:(?:declare|async|abstract)\\s+)*(const|let|var|function|class|interface|type|enum)\\s+${name}\\b`,
    'm',
  );
  const match = re.exec(clean);
  if (match === null) return null;
  const kind = match[1];
  const start = match.index;
  if (kind === 'function') {
    const open = clean.indexOf('{', start);
    const semi = clean.indexOf(';', start);
    if (open === -1 || (semi !== -1 && semi < open)) {
      // A declared-but-unimplemented signature: it ends at the `;`.
      return { kind: 'function', text: clean.slice(start, semi + 1).replace(/\s+/g, ' ').trim() };
    }
    // The signature is everything up to the matching close paren of the parameter list; the
    // last `)` in the region is not it, because a default value can contain a call.
    const params = clean.indexOf('(', start);
    // Scan the whole declaration, not just up to the body: the parameter list can close after
    // the last `)` that precedes the body, when a parameter's default contains a call.
    let depth = 0;
    let quote = null;
    for (let i = params; i < clean.length; i += 1) {
      const c = clean[i];
      if (quote !== null) {
        if (c === '\\') i += 1;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        quote = c;
        continue;
      }
      if (c === '(') depth += 1;
      else if (c === ')') {
        depth -= 1;
        if (depth === 0) {
          return { kind: 'function', text: clean.slice(start, i + 1).replace(/\s+/g, ' ').trim() };
        }
      }
    }
    return { kind: 'function', text: clean.slice(start, open).replace(/\s+/g, ' ').trim() };
  }
  if (kind === 'interface' || kind === 'class' || kind === 'enum') {
    const open = clean.indexOf('{', start);
    if (open === -1) return null;
    const end = endOfBlock(clean, open);
    return {
      kind: kind === 'class' ? 'class' : kind,
      text: clean
        .slice(start, end + 1)
        .replace(/\s+/g, ' ')
        .replace(/\{ /, '{ ')
        .trim(),
    };
  }
  // A `const` or `type` statement ends at a top-level `;`. Strings and template literals are
  // skipped so a `\`` or a `;` inside one cannot end the statement early.
  let depth = 0;
  let quote = null;
  for (let i = start; i < clean.length; i += 1) {
    const c = clean[i];
    if (quote !== null) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    if (c === '{' || c === '(' || c === '[' || c === '<') depth += 1;
    else if (c === '}' || c === ')' || c === ']' || c === '>') depth -= 1;
    else if (c === ';' && depth <= 0) {
      return {
        kind: kind === 'let' || kind === 'var' ? 'const' : kind,
        text: clean.slice(start, i + 1).replace(/\s+/g, ' ').trim(),
      };
    }
  }
  return null;
}

/**
 * Every re-export clause in a module: `export { a, type B as C } from './x.js'`.
 *
 * Returns one entry per exported name with the file it came from.
 */
function reExports(source) {
  const clean = stripComments(source);
  const out = [];
  const braces = /export\s+(type\s+)?\{([\s\S]*?)\}/g;
  for (const match of clean.matchAll(braces)) {
    const isType = match[1] !== undefined;
    const suffix = clean.slice(match.index + match[0].length);
    const from = /^\s*from\s*['"]([^'"]+)['"]/.exec(suffix);
    for (const raw of match[2].split(',')) {
      const part = raw.trim();
      if (part === '') continue;
      const name = part.replace(/^type\s+/, '').split(/\s+as\s+/).pop().trim();
      if (!/^[A-Za-z0-9_$]+$/.test(name)) continue;
      // `export { Local as public }`: the public name is what the page documents, and the
      // declaration to transcribe is the local one.
      const alias = /\s+as\s+([A-Za-z0-9_$]+)\s*$/.exec(part.replace(/^type\s+/, ''));
      const local = alias === null ? name : part.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      // `from './x.js'` names another module; `from '.'` means the binding is local to this one.
      out.push({
        name,
        local,
        from: from === null ? '.' : from[1],
        isType: isType || /^type\s/.test(part),
      });
    }
  }
  for (const match of clean.matchAll(/export\s+\*\s+from\s*['"]([^'"]+)['"]/g)) {
    out.push({ name: '*', from: match[1], isType: false });
  }
  return out;
}

/** Resolves `./x.js` next to `file` to the `.ts` source that actually declares it. */
const resolveSpecifier = (file, specifier) =>
  specifier === '.' ? file : join(dirname(file), specifier.replace(/\.js$/, '.ts'));

/**
 * Builds one entry point's public surface by walking its re-export graph.
 *
 * A name re-exported from another workspace package is recorded as `foreign`; the owning
 * package's section documents it, and the vue/router sections also list the bindings they
 * republish, so the check compares against those names too.
 */
function publicSurface(entry) {
  const entries = new Map();
  const foreign = new Set();
  const missing = [];

  const top = stripComments(readFileSync(entry, 'utf8'));
  const wanted = new Set();
  const order = [];
  for (const clause of reExports(top)) {
    if (clause.name === '*') {
      // A `export * from './x.js'` contributes the names of that module, in its own order.
      for (const name of declaredNames(resolveSpecifier(entry, clause.from))) {
        if (!wanted.has(name)) {
          wanted.add(name);
          order.push(name);
        }
      }
      continue;
    }
    if (!clause.from.startsWith('.')) {
      // A republished binding from another package; counted with the foreign names.
      if (!wanted.has(clause.name)) {
        wanted.add(clause.name);
        order.push(clause.name);
      }
      continue;
    }
    if (!wanted.has(clause.name)) {
      wanted.add(clause.name);
      order.push(clause.name);
    }
  }
  for (const match of top.matchAll(/^export\s+(?:async\s+)?(?:const|let|function|class|interface|type|enum)\s+([A-Za-z0-9_$]+)/gm)) {
    if (!wanted.has(match[1])) {
      wanted.add(match[1]);
      order.push(match[1]);
    }
  }

  for (const name of wanted) {
    /**
     * Follows the chain for this one name until a file declares it.
     *
     * `queue` holds `{ file, local }`: `local` is the name the binding has in that file, which
     * differs from the public name after an `export { Local as public }`.
     */
    const queue = [{ file: entry, local: name }];
    const visited = new Set();
    let resolved = null;
    while (queue.length > 0 && resolved === null) {
      const current = queue.shift();
      const key = `${current.file}::${current.local}`;
      if (visited.has(key)) continue;
      visited.add(key);
      let source;
      try {
        source = readFileSync(current.file, 'utf8');
      } catch {
        continue;
      }
      const here = declaration(source, current.local);
      if (here !== null) {
        resolved = { ...here, file: current.file.replace(repoRoot + '/', '') };
        break;
      }
      // `export { X }` on a binding imported at the top of the same file: the declaration is
      // in the imported module, so carry the local name across that edge too.
      for (const match of stripComments(source).matchAll(
        /import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g,
      )) {
        for (const raw of match[1].split(',')) {
          const part = raw.trim();
          if (part === '') continue;
          const bare = part.replace(/^type\s+/, '');
          const local = bare.split(/\s+as\s+/).pop().trim();
          if (local !== current.local) continue;
          if (!match[2].startsWith('.')) {
            foreign.add(`${name} (from ${match[2]})`);
            resolved = { foreign: true, file: match[2] };
            break;
          }
          queue.push({ file: resolveSpecifier(current.file, match[2]), local: bare.split(/\s+as\s+/)[0].trim() });
        }
      }
      for (const clause of reExports(source)) {
        if (clause.name === '*') {
          if (clause.from.startsWith('.')) {
            queue.push({ file: resolveSpecifier(current.file, clause.from), local: current.local });
          }
          continue;
        }
        if (clause.name !== current.local) continue;
        if (!clause.from.startsWith('.')) {
          foreign.add(`${name} (from ${clause.from})`);
          resolved = { foreign: true, file: clause.from };
          break;
        }
        queue.push({
          file: resolveSpecifier(current.file, clause.from),
          local: clause.local ?? clause.name,
        });
      }
    }
    if (resolved === null) {
      missing.push(name);
    } else if (resolved.foreign !== true) {
      entries.set(name, resolved);
    }
  }

  const ordered = new Map();
  for (const name of order) if (entries.has(name)) ordered.set(name, entries.get(name));
  for (const [name, value] of entries) if (!ordered.has(name)) ordered.set(name, value);
  return { entries: ordered, foreign, missing };
}

const safeDeclaration = (file, name) => {
  try {
    return declaration(readFileSync(file, 'utf8'), name);
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------------------

const PKG_TITLES = {
  core: ['@flamme/core', 'The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, inspection and the generated tree. Node only.'],
  runtime: ['@flamme/runtime', 'The client, document store, plugin pipeline and normalized cache. Framework-agnostic and free of workspace dependencies.'],
  vue: ['@flamme/vue', 'The app plugin and the four composables, plus the runtime bindings a template needs.'],
  vite: ['@flamme/vite', "One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, and the seams they are built from."],
  cli: ['@flamme/cli', 'The `flamme` executable and its programmatic surface: generate, check, explain, refs and init.'],
  router: ['@flamme/router', 'The vue-router data-loader adapter and the loader-backed query handle.'],
};

/** One table cell: pipes escaped, newlines collapsed. */
const cell = (text) => `\`${String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()}\``;

/**
 * A table cell has to stay readable, so a signature longer than this is cut at a word boundary
 * and marked with `…`. The full text is always in the file named in the last column.
 */
const CLIP = 150;
const signatureCell = (text) => {
  const flat = String(text)
    .replace(/^export\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/,\s*\)/g, ')')
    .trim();
  if (flat.length <= CLIP) return cell(flat);
  const cut = flat.slice(0, CLIP);
  const at = cut.lastIndexOf(' ');
  return cell(`${(at > CLIP * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`);
};

const generate = () => {
  const lines = [];
  // The frontmatter is part of the generated page: VitePress reads it only from the very first
  // line, and a block left further down is rendered as a visible `title: "..."` heading.
  lines.push('---');
  lines.push('title: "API reference"');
  lines.push('---');
  lines.push('');
  lines.push('# API reference');
  lines.push('');
  lines.push('Every symbol re-exported by each package root and subpath entry, with the declaration as written');
  lines.push('at its declaration site. The tables are generated from the source by');
  lines.push('`node docs/site/api-rows.mjs`; `pnpm docs:site` fails when this page and the packages disagree,');
  lines.push('so a new export cannot land without a row and a removed one cannot leave a stale row.');
  lines.push('');
  lines.push('Notes:');
  lines.push('');
  lines.push('- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax` import them with');
  lines.push('  `import type { ... }`.');
  lines.push('- A symbol whose owning package is another package is counted once, in that package\'s section.');
  lines.push('  The `@flamme/vue` and `@flamme/router` sections list the bindings they republish as "re-exported".');
  lines.push('- A symbol exported from a module but not re-exported by an entry point is not public; the');
  lines.push('  [limitations page](/limitations) explains why other deep imports are unsupported.');
  lines.push('- The subpath entries (`@flamme/router/auto`, `@flamme/router/codegen`, `@flamme/core/sfc`)');
  lines.push('  have their own sections: an app imports `@flamme/router/auto`, not the package root.');
  lines.push('');
  const surface = {};
  let total = 0;
  const rootEntries = PACKAGES.map((pkg) => ({
    key: pkg,
    title: `@flamme/${pkg}`,
    file: `packages/${pkg}/src/index.ts`,
    ...(() => {
      const [title, blurb] = PKG_TITLES[pkg];
      return { title, blurb };
    })(),
  }));
  const sections = [...rootEntries, ...SUBENTRIES];
  for (const section of sections) surface[section.key] = publicSurface(join(repoRoot, section.file));
  const counts = sections.map((section) => {
    const own = surface[section.key].entries.size;
    const republished = (section.key === 'vue' || section.key === 'router')
      ? [...surface[section.key].foreign].filter((name) => /from @flamme\/runtime/.test(name)).length
      : 0;
    total += own + republished;
    return `\`${section.title}\` ${own + republished}`;
  });
  lines.push(`Export counts: ${counts.join(', ')}. Total ${total}.`);
  lines.push('');
  for (const section of sections) {
    const { entries, foreign } = surface[section.key];
    const ownForeign = [...foreign].filter((name) => (section.key === 'vue' || section.key === 'router') && /from @flamme\/runtime/.test(name)).map((name) => name.replace(/ \(from .*\)$/, ''));
    const { title, blurb } = section;
    lines.push(`## \`${title}\``);
    lines.push('');
    lines.push(blurb);
    lines.push('');
    lines.push('| Export | Kind | Signature | File |');
    lines.push('| --- | --- | --- | --- |');
    for (const [name, entry] of entries) {
      lines.push(`| ${cell(name)} | ${entry.kind} | ${signatureCell(entry.text)} | ${entry.file.replace(/^packages\/[^/]+\//, '')} |`);
    }
    if (ownForeign.length > 0) {
      lines.push('');
      lines.push('Re-exported from `@flamme/runtime`, documented in that section:');
      lines.push('');
      lines.push(ownForeign.map((name) => `\`${name}\``).join(', ') + '.');
    }
    lines.push('');
  }
  lines.push('## Related pages');
  lines.push('');
  lines.push('- [getting-started.md](/getting-started) for usage.');
  lines.push('- [errors.md](/errors) for the diagnostic and error taxonomy.');
  lines.push('- [limitations.md](/limitations) for what is declared but not wired.');
  lines.push('');
  return lines.join('\n');
};

const check = process.argv.includes('--check');
const write = process.argv.includes('--write');

if (!check && !write) {
  const sections = [
    ...PACKAGES.map((pkg) => ({ key: pkg, title: `@flamme/${pkg}`, file: `packages/${pkg}/src/index.ts` })),
    ...SUBENTRIES,
  ];
  const surface = {};
  for (const section of sections) surface[section.key] = publicSurface(join(repoRoot, section.file));
  for (const section of sections) {
    const { entries, missing } = surface[section.key];
    console.log(`${section.title}: ${entries.size} declarations`);
    for (const [name, entry] of entries) {
      console.log(`  ${name}\t${entry.kind}\t${entry.text.slice(0, 120)}\t${entry.file}`);
    }
    if (missing.length > 0) console.log(`  UNRESOLVED: ${missing.join(', ')}`);
  }
}

if (write) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(repoRoot, 'docs/api-reference.md'), generate(), 'utf8');
  console.log('docs/api-reference.md written');
}

if (check) {
  const expected = generate();
  const actual = readFileSync(join(repoRoot, 'docs/api-reference.md'), 'utf8');
  if (actual !== expected) {
    console.error('api-reference.md is out of date: run `node docs/site/api-rows.mjs --write`');
    const expectedLines = expected.split('\n');
    const actualLines = actual.split('\n');
    for (let i = 0; i < Math.max(expectedLines.length, actualLines.length); i += 1) {
      if (expectedLines[i] !== actualLines[i]) {
        console.error(`  first difference at line ${i + 1}:`);
        console.error(`    page:      ${JSON.stringify((actualLines[i] ?? '').slice(0, 120))}`);
        console.error(`    generated: ${JSON.stringify((expectedLines[i] ?? '').slice(0, 120))}`);
        break;
      }
    }
    process.exitCode = 1;
  } else {
    console.log(`api-reference.md matches the packages (${expected.split('\n').filter((l) => l.startsWith('| \`')).length} rows)`);
  }
}
