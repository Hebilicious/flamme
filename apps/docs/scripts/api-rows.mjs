#!/usr/bin/env node
/**
 * Generates `apps/docs/content/api-reference.md` from the packages' public entry points.
 *
 * Each declared entry point is the source of truth: the set of names it re-exports *is* the public
 * API of that package or subpath. For each name this walks the re-export graph until it reaches the
 * declaration and transcribes the declaration as written there, so a new export cannot land without
 * a row and a removed one cannot leave a stale row behind.
 *
 * Two properties the page has to keep:
 *
 *   - every name is documented where it is declared, by the entry point nearest that declaration,
 *     so an entry that merely republishes a name (from another package, or from a sibling entry of
 *     the same package) points at the owning section instead of repeating the row;
 *   - nothing is dropped quietly. A name that resolves to no declaration is reported by name and
 *     listed on the page as `unresolved`, and a binding whose declaration lives in a dependency is
 *     listed as `external` with the specifier that owns it.
 *
 * Usage:  node apps/docs/scripts/api-rows.mjs [--check | --write] [--root <dir>]
 *
 *   (default)  print one line per export, with its kind, its declaration and its file, plus the
 *              names that did not resolve
 *   --write    write `apps/docs/content/api-reference.md`
 *   --check    regenerate in memory and compare with the committed page; non-zero when it is stale,
 *              and non-zero when an export resolves to no declaration at all
 *
 * `--root <dir>` (or `FLAMME_REPO_ROOT`) reads another checkout instead of this one, which is how the
 * script is exercised against a copy of the workspace. The default is computed from this file's own
 * location (`apps/docs/scripts` -> three levels up), never hardcoded.
 *
 * The page is formatted with Prettier before it is written or compared, because the app's own format
 * check reads `content/**` as markdown: a generator that emitted its own table padding would make
 * every regeneration a formatting failure.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format } from 'prettier';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
const appDir = resolve(here, '..');
/** `apps/docs/content/api-reference.md`, the page this script owns. */
export const pagePath = resolve(appDir, 'content/api-reference.md');

/** The page inside the checkout a run reads, so `--root <dir>` writes where it read. */
const pageIn = (root) => resolve(root, 'apps/docs/content/api-reference.md');
/** The repository root, unless `--root` or `FLAMME_REPO_ROOT` says otherwise. */
const computedRepoRoot = resolve(here, '../../..');

// ---------------------------------------------------------------------------------------
// The entry points
// ---------------------------------------------------------------------------------------

/**
 * The eight package roots and the five subpath entries, in the order the page documents them.
 *
 * `title` is both the heading and the specifier an app imports, so the same string keys the entry
 * table below. A subpath is its own section because it is its own public surface: an app imports
 * `@flamme/router/auto`, not the package root, and a page that folded the two together would
 * document neither.
 */
const SECTIONS = [
  {
    key: 'core',
    title: '@flamme/core',
    entry: 'packages/core/src/index.ts',
    blurb:
      'The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, ' +
      'inspection and the generated tree. Node only.',
  },
  {
    key: 'runtime',
    title: '@flamme/runtime',
    entry: 'packages/runtime/src/index.ts',
    blurb:
      'The client, document store, plugin pipeline and normalized cache. Framework-agnostic and ' +
      'free of workspace dependencies.',
  },
  {
    key: 'vue',
    title: '@flamme/vue',
    entry: 'packages/vue/src/index.ts',
    blurb: 'The app plugin and the composables, plus the runtime bindings a template needs.',
  },
  {
    key: 'vite',
    title: '@flamme/vite',
    entry: 'packages/vite/src/index.ts',
    blurb:
      'One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, and the ' +
      'seams they are built from.',
  },
  {
    key: 'cli',
    title: '@flamme/cli',
    entry: 'packages/cli/src/index.ts',
    blurb:
      'The `flamme` executable and its programmatic surface: generate, check, explain, refs and init.',
  },
  {
    key: 'router',
    title: '@flamme/router',
    entry: 'packages/router/src/index.ts',
    blurb: 'The vue-router data-loader adapter and the loader-backed query handle.',
  },
  {
    key: 'effect',
    title: '@flamme/effect',
    entry: 'packages/effect/src/index.ts',
    blurb:
      'The Effect-native client: a `Context.Service` over a Flamme client, the layers that build ' +
      'it, and queries, mutations and subscriptions as `Effect`s and `Stream`s. `effect` is a peer ' +
      'dependency.',
  },
  {
    key: 'local',
    title: '@flamme/local',
    entry: 'packages/local/src/index.ts',
    blurb:
      'The local-first store: a durable normalized cache, queued local mutations with replay, the ' +
      'adapters it persists through, and the sync status a UI renders.',
  },
  {
    key: 'core/sfc',
    title: '@flamme/core/sfc',
    entry: 'packages/core/src/sfc.ts',
    blurb:
      '**Node only.** The SFC analyzer seam: the Vize and `@vue/compiler-sfc` backends behind one ' +
      'interface.',
  },
  {
    key: 'router/auto',
    title: '@flamme/router/auto',
    entry: 'packages/router/src/auto.ts',
    blurb:
      "**The entry an app imports.** Filesystem routing with automatic loaders: " +
      '`createFlammeRouter`, `usePageQuery`, the route table types and the generator\'s runtime ' +
      'contract.',
  },
  {
    key: 'router/codegen',
    title: '@flamme/router/codegen',
    entry: 'packages/router/src/codegen.ts',
    blurb:
      '**Node only.** The filesystem route generator: the conventions, the planner, the document ' +
      'composition planner and the emitters `@flamme/vite` calls.',
  },
  {
    key: 'effect/vue',
    title: '@flamme/effect/vue',
    entry: 'packages/effect/src/vue/index.ts',
    blurb:
      'The atoms half of the Effect seam: atoms over the same client, the plugin that installs ' +
      'them, the accessor a component reads, and the atom types per document kind.',
  },
  {
    key: 'local/vue',
    title: '@flamme/local/vue',
    entry: 'packages/local/src/vue.ts',
    blurb:
      'The Vue binding of the local-first store: the plugin, the sync handle and the per-call ' +
      'mutation handle. `vue` is a peer dependency of this entry point only.',
  },
];

/** Every declared entry point, by the specifier a workspace package imports it under. */
const ENTRIES = new Map(SECTIONS.map((section) => [section.title, section.entry]));

/** The repository root the current run reads. `buildSurface` sets it; the default is computed. */
let repoRoot = computedRepoRoot;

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

/**
 * A top-level exported declaration, as the scan for an entry point's own names reads it.
 *
 * `function*` (a generator) is why the kind is followed by an optional `*` rather than by
 * whitespace alone: `export async function* parseMultipart()` is a declaration like any other, and a
 * pattern that missed it would drop the name from the page without a word.
 */
const EXPORTED_DECLARATION =
  /^export\s+(?:(?:declare|async|abstract)\s+)*(?:const|let|var|function|class|interface|type|enum)\b(?:\s*\*\s*|\s+)([A-Za-z0-9_$]+)/gm;

/** The declaration of `name` in `source`, with comments stripped and whitespace collapsed. */
function declaration(source, name) {
  const clean = stripComments(source);
  // `export async function`, `export declare const`, ...: the modifiers are optional and in any
  // order, which is the difference between finding a declaration and reporting a phantom gap.
  const re = new RegExp(
    `^(?:export\\s+)?(?:(?:declare|async|abstract)\\s+)*(const|let|var|function|class|interface|type|enum)\\b(?:\\s*\\*\\s*|\\s+)${name}\\b`,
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
      // A declared-but-unimplemented signature, or the overload above an implementation: the
      // declaration the reader sees is the signature, and it ends at the `;`.
      return { kind: 'function', text: clean.slice(start, semi + 1).replace(/\s+/g, ' ').trim() };
    }
    // The signature is everything up to the matching close paren of the parameter list; the last
    // `)` in the region is not it, because a default value can contain a call.
    const params = clean.indexOf('(', start);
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
      kind,
      text: clean.slice(start, end + 1).replace(/\s+/g, ' ').trim(),
    };
  }
  // A `const` or `type` statement ends at a top-level `;`. Strings and template literals are skipped
  // so a `\`` or a `;` inside one cannot end the statement early.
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
 * Every re-export clause in a module, in source order: `export { a, type B as C } from './x.js'`.
 *
 * `local` is the name the binding has in the module it came from, which differs from the public name
 * after `export { Local as public }`; `from` is `.` when the clause has no `from` at all, meaning the
 * binding is imported at the top of the same file.
 */
function reExports(source) {
  const clean = stripComments(source);
  const out = [];
  const pattern =
    /export\s+(?:type\s+)?\{([\s\S]*?)\}\s*(?:from\s*['"]([^'"]+)['"])?|export\s+\*\s+from\s*['"]([^'"]+)['"]/g;
  for (const match of clean.matchAll(pattern)) {
    if (match[3] !== undefined) {
      out.push({ name: '*', local: '*', from: match[3] });
      continue;
    }
    const from = match[2] ?? '.';
    for (const raw of (match[1] ?? '').split(',')) {
      const part = raw.trim();
      if (part === '') continue;
      const bare = part.replace(/^type\s+/, '');
      const pieces = bare.split(/\s+as\s+/).map((piece) => piece.trim());
      const local = pieces[0] ?? '';
      const name = pieces.at(-1) ?? '';
      if (!/^[A-Za-z0-9_$]+$/.test(name) || !/^[A-Za-z0-9_$]+$/.test(local)) continue;
      out.push({ name, local, from });
    }
  }
  return out;
}

/** The bindings a module imports: `import { A as B, type C } from './x.js'` -> `A` as local `B`. */
function boundImports(source) {
  const clean = stripComments(source);
  const out = [];
  for (const match of clean.matchAll(
    /import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g,
  )) {
    for (const raw of (match[1] ?? '').split(',')) {
      const bare = raw.replace(/^type\s+/, '').trim();
      if (bare === '') continue;
      const pieces = bare.split(/\s+as\s+/).map((piece) => piece.trim());
      const imported = pieces[0] ?? '';
      const local = pieces.at(-1) ?? '';
      if (!/^[A-Za-z0-9_$]+$/.test(imported) || !/^[A-Za-z0-9_$]+$/.test(local)) continue;
      out.push({ imported, local, from: match[2] });
    }
  }
  return out;
}

/** Resolves `./x.js` next to `file` to the `.ts` source that actually declares it. */
const resolveSpecifier = (file, specifier) =>
  join(dirname(file), specifier.replace(/\.js$/, '.ts'));

/**
 * Where a specifier points: another module of the workspace, a declared entry point, or a dependency.
 *
 * The distinction is what makes the page's ownership rule possible: a binding reached through
 * `@flamme/runtime` is documented in that package's section, and a binding reached through
 * `vue-router/experimental` has no declaration in this repository to transcribe.
 */
function targetOf(file, specifier) {
  // `from '.'` is the clause with no `from` at all: the binding is declared in this very module
  // under its local name, which is what `export { Local as public }` needs.
  if (specifier === '.') return { kind: 'file', file };
  if (specifier.startsWith('.')) {
    return { kind: 'file', file: resolveSpecifier(file, specifier) };
  }
  const entry = ENTRIES.get(specifier);
  if (entry !== undefined) {
    return { kind: 'entry', file: resolve(repoRoot, entry), title: specifier };
  }
  return { kind: 'external', specifier };
}

// ---------------------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------------------

/**
 * The public names of one entry point, in the order the entry writes them.
 *
 * `export * from './x.js'` contributes the names of that module, which is the one case where an
 * entry's surface is not spelled out in the entry itself.
 */
function publicNames(entryFile) {
  const names = [];
  const push = (name) => {
    if (!names.includes(name)) names.push(name);
  };
  const source = readFileSync(entryFile, 'utf8');
  const clean = stripComments(source);
  for (const match of clean.matchAll(EXPORTED_DECLARATION)) {
    push(match[1]);
  }
  for (const clause of reExports(source)) {
    if (clause.name === '*') {
      for (const name of moduleExportNames(targetOf(entryFile, clause.from))) push(name);
      continue;
    }
    push(clause.name);
  }
  return names;
}

/**
 * Every name a module exports, following the relative `export *` clauses it contains.
 *
 * A `export *` from a package outside the workspace cannot be expanded, and the caller is told
 * rather than handed a short list: a silently missing expansion is exactly the kind of loss the
 * generator exists to prevent.
 */
function moduleExportNames(target, seen = new Set()) {
  if (target.kind === 'external') {
    throw new Error(
      `api-rows: \`export * from '${target.specifier}'\` cannot be expanded: ` +
        'the module is outside this workspace, so its names cannot be listed',
    );
  }
  if (seen.has(target.file)) return [];
  seen.add(target.file);
  const source = readFileSync(target.file, 'utf8');
  const clean = stripComments(source);
  const names = [];
  const push = (name) => {
    if (!names.includes(name)) names.push(name);
  };
  for (const match of clean.matchAll(EXPORTED_DECLARATION)) {
    push(match[1]);
  }
  for (const clause of reExports(source)) {
    if (clause.name === '*') {
      for (const name of moduleExportNames(targetOf(target.file, clause.from), seen)) push(name);
      continue;
    }
    push(clause.name);
  }
  return names;
}

/**
 * Resolves one public name through the re-export graph of `entryFile`.
 *
 * The result is the declaration nearest the entry point:
 *
 *   - `{ kind, text, file, distance }` when a module of this workspace declares it;
 *   - `{ external, distance }` when the binding belongs to a dependency;
 *   - `{ distance: Infinity }` when nothing declares it, which the caller reports and never drops.
 *
 * Breadth first, so the declaration an entry point actually re-exports wins over one it could only
 * reach through another package, and one level past an external binding is enough to know no
 * declaration is nearer.
 */
function resolveName(entryFile, name) {
  const queue = [{ file: entryFile, local: name, distance: 0 }];
  const visited = new Set();
  let external = null;
  while (queue.length > 0) {
    const current = queue.shift();
    if (external !== null && current.distance > external.distance) return external;
    const key = `${current.file}::${current.local}`;
    if (visited.has(key)) continue;
    visited.add(key);
    let source;
    try {
      source = readFileSync(current.file, 'utf8');
    } catch {
      continue;
    }
    const found = declaration(source, current.local);
    if (found !== null) {
      return { ...found, file: current.file, distance: current.distance };
    }
    const edges = [];
    // A local re-export (`export { X }`) names a binding imported at the top of the same file.
    for (const clause of boundImports(source)) {
      if (clause.local === current.local) {
        edges.push({ specifier: clause.from, local: clause.imported });
      }
    }
    for (const clause of reExports(source)) {
      if (clause.name === '*') {
        edges.push({ specifier: clause.from, local: current.local });
      } else if (clause.name === current.local) {
        edges.push({ specifier: clause.from, local: clause.local });
      }
    }
    for (const edge of edges) {
      const target = targetOf(current.file, edge.specifier);
      const distance = current.distance + 1;
      if (target.kind === 'external') {
        if (external === null || distance < external.distance) {
          external = { external: target.specifier, distance };
        }
        continue;
      }
      queue.push({ file: target.file, local: edge.local, distance });
    }
  }
  return external ?? { distance: Number.POSITIVE_INFINITY };
}

// ---------------------------------------------------------------------------------------
// The surface
// ---------------------------------------------------------------------------------------

/** The package a section belongs to: `@flamme/router/auto` is `@flamme/router`. */
const packageOf = (title) => title.split('/').slice(0, 2).join('/');

/** The file a row names: relative to the package, e.g. `packages/core/src/config.ts` -> `src/config.ts`. */
function fileCell(file) {
  const path = relative(repoRoot, file);
  return path.replace(/^packages\/[^/]+\//, '');
}

/** Two resolutions describe the same declaration when they name the same file or specifier. */
function sameDeclaration(left, right) {
  if (left === undefined || right === undefined) return false;
  if (left.file !== undefined && right.file !== undefined) return left.file === right.file;
  if (left.external !== undefined && right.external !== undefined) {
    return left.external === right.external;
  }
  return left.file === undefined && right.file === undefined;
}

/**
 * The exported classes whose public methods are documented as rows of their own.
 *
 * A class row answers "the class exists" and, clipped at 150 characters, not much more: the runtime
 * read a reader looks for by name is `fetchFragmentPage`, and a row that only says `Client` sends
 * that reader to the source. The list is explicit rather than every exported class, because the
 * error classes and the cache internals declare no method a page documents and a table of all of
 * them would bury the surface it describes.
 */
const METHOD_CLASSES = new Set(['Client']);

/** The header of a class member: its modifiers, its accessor kind, its name and its parameter list. */
const MEMBER_HEADER =
  /^((?:(?:public|protected|private|static|readonly|abstract|override|declare)\s+)*)(?:(get|set)\s+)?(?:async\s+)?(\*)?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^<>()]*>)?\s*\(/;

/** The offset of the bracket that closes the one opening at `from`, or `-1` when it never does. */
function matchingBracket(text, from) {
  const open = text[from];
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let depth = 0;
  let quote = null;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (quote !== null) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The offset just past the class member that starts at `from`, whatever kind of member it is.
 *
 * A member ends at the `{` that opens its body, at the `{` of an initializer, or at the `;` of a
 * declaration. Braces inside a parameter list or a type belong to the member, so only a brace at the
 * top level ends it.
 */
function endOfMember(text, from) {
  let depth = 0;
  let quote = null;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (quote !== null) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') {
      if (c === '{' && depth === 0) {
        const close = endOfBlock(text, i);
        return close === -1 ? text.length : close + 1;
      }
      depth += 1;
      continue;
    }
    if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      continue;
    }
    if (c === ';' && depth <= 0) return i + 1;
  }
  return text.length;
}

/**
 * The end of a method's return type, which starts just after the parameter list, or `from` when no
 * return type is written.
 *
 * The return type is what a caller most needs from a method row (`observe` returns a
 * `DocumentStore`, `serialize` a `SerializedCache`), so it is kept. A top-level `{` after the
 * parameter list is either the body or an object type: the group is part of the type when the body's
 * `{` or an overload's `;` follows it, and the body otherwise.
 */
function endOfReturnType(text, from) {
  let i = from;
  while (i < text.length && /\s/u.test(text[i])) i += 1;
  if (text[i] !== ':') return from;
  let depth = 0;
  for (i += 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '<') depth += 1;
    else if (c === ')' || c === ']' || c === '>') depth -= 1;
    else if (c === '{') {
      if (depth > 0) {
        depth += 1;
        continue;
      }
      const close = endOfBlock(text, i);
      if (close === -1) return i;
      let next = close + 1;
      while (next < text.length && /\s/u.test(text[next])) next += 1;
      if (text[next] === '{' || text[next] === ';') {
        i = close;
        continue;
      }
      return i;
    } else if (c === ';' && depth <= 0) {
      return i;
    }
  }
  return text.length;
}

/**
 * The public methods a class declares, in source order, each with its signature as written.
 *
 * The scan walks the body one member at a time. `private` and `protected` members are collected but
 * not returned, a `#`-named member is skipped as the property it is, the constructor is left to the
 * class row, and a `get`/`set` accessor keeps its own kind. An overloaded method is one row: the
 * first signature is the documented one, as it is for an overloaded function.
 */
function classMethods(source, className) {
  const clean = stripComments(source);
  const at = new RegExp(
    `^(?:export\\s+)?(?:(?:declare|abstract)\\s+)*class\\b(?:\\s*\\*\\s*|\\s+)${className}\\b`,
    'm',
  ).exec(clean);
  if (at === null) return [];
  const open = clean.indexOf('{', at.index);
  const end = open === -1 ? -1 : endOfBlock(clean, open);
  if (end === -1) return [];
  const body = clean.slice(open + 1, end);
  const methods = [];
  const documented = new Set();
  let cursor = 0;
  while (cursor < body.length) {
    const gap = /^[\s;]+/.exec(body.slice(cursor));
    if (gap !== null) {
      cursor += gap[0].length;
      continue;
    }
    const header = MEMBER_HEADER.exec(body.slice(cursor));
    const stop = endOfMember(body, cursor);
    if (header !== null) {
      const modifiers = header[1] ?? '';
      const name = header[4] ?? '';
      const params = cursor + header[0].length - 1;
      const close = matchingBracket(body, params);
      const hidden = /(?:^|\s)(?:private|protected)\s/u.test(modifiers);
      if (close !== -1 && !hidden && name !== 'constructor' && !documented.has(name)) {
        documented.add(name);
        const signature = body.slice(cursor, endOfReturnType(body, close + 1));
        methods.push({
          name,
          kind: header[2] === undefined ? 'method' : 'getter',
          text: signature.replace(/\s+/g, ' ').trim(),
        });
      }
    }
    cursor = stop;
  }
  return methods;
}

/** One row: a method of a documented class, named `Class.method` so it cannot be read as a duplicate. */
function methodRowsOf(name, resolution) {
  if (!METHOD_CLASSES.has(name) || resolution.kind !== 'class' || resolution.file === undefined) {
    return [];
  }
  const file = fileCell(resolution.file);
  return classMethods(readFileSync(resolution.file, 'utf8'), name).map((method) => ({
    name: `${name}.${method.name}`,
    kind: method.kind,
    text: method.text,
    file,
  }));
}

/**
 * One row of the page.
 *
 * @typedef {object} ApiRow
 * @property {string} name The export name, as the entry point writes it.
 * @property {string} kind `const`, `function`, `class`, `interface`, `type`, `enum`, `external` or
 *   `unresolved`.
 * @property {string} text The declaration as written at its declaration site, or what owns the name.
 * @property {string} file The declaring file relative to its package, or the owning specifier.
 */

/**
 * The names of one section that another section documents.
 *
 * @typedef {object} ApiElsewhere
 * @property {{ title: string }} owner The section that carries the rows.
 * @property {'foreign' | 'shared' | 'separate'} kind How this section reaches the names.
 * @property {{ name: string, file: string }[]} names The names, each with this section's own
 *   declaration site when it declares the name separately.
 * @property {string} sentence The line the page prints.
 */

/**
 * Reads every entry point and decides which section documents each name.
 *
 * Ownership is the declaration nearest an entry point (the smallest re-export distance), and the
 * earliest section wins a tie, so the page is deterministic. A section that also exports a name it
 * does not own lists it under a one-line cross-reference instead of a second row.
 */
export function buildSurface(options = {}) {
  repoRoot = options.repoRoot === undefined ? computedRepoRoot : resolve(options.repoRoot);
  const sections = [];
  for (const definition of SECTIONS) {
    const entryFile = resolve(repoRoot, definition.entry);
    if (!existsSync(entryFile)) {
      throw new Error(`api-rows: ${definition.title} has no entry point at ${definition.entry}`);
    }
    const names = publicNames(entryFile);
    const resolved = new Map(names.map((name) => [name, resolveName(entryFile, name)]));
    sections.push({
      key: definition.key,
      title: definition.title,
      entry: definition.entry,
      blurb: definition.blurb,
      names,
      resolved,
      /** @type {ApiRow[]} */
      rows: [],
      /** @type {ApiElsewhere[]} */
      elsewhere: [],
      /** @type {string[]} */
      unresolved: [],
    });
  }

  const owners = new Map();
  for (const section of sections) {
    for (const name of section.names) {
      const candidate = { section, resolution: section.resolved.get(name) };
      const current = owners.get(name);
      const better =
        current === undefined ||
        candidate.resolution.distance < current.resolution.distance ||
        (candidate.resolution.distance === current.resolution.distance &&
          sections.indexOf(candidate.section) < sections.indexOf(current.section));
      if (better) owners.set(name, candidate);
    }
  }

  for (const section of sections) {
    const groups = new Map();
    for (const name of section.names) {
      const owner = owners.get(name);
      const resolution = section.resolved.get(name);
      if (owner === undefined || owner.section === section) {
        section.rows.push(rowOf(name, resolution));
        // The methods of a documented class follow their class row, so a reader meets the surface
        // of `Client` where the class is named.
        for (const method of methodRowsOf(name, resolution)) section.rows.push(method);
        if (resolution.file === undefined && resolution.external === undefined) {
          section.unresolved.push(name);
        }
        continue;
      }
      const kind = sameDeclaration(resolution, owner.resolution)
        ? packageOf(owner.section.title) === packageOf(section.title)
          ? 'shared'
          : 'foreign'
        : 'separate';
      const key = `${owner.section.title}::${kind}`;
      const group = groups.get(key) ?? { owner: owner.section, kind, names: [], sentence: '' };
      group.names.push({
        name,
        file: kind === 'separate' && resolution.file !== undefined ? fileCell(resolution.file) : '',
      });
      groups.set(key, group);
    }
    // The sentence is written once every name of the group is known.
    for (const group of groups.values()) {
      group.sentence = crossReference(group);
      section.elsewhere.push(group);
    }
  }

  const counts = sections.map((section) => ({
    title: section.title,
    rows: section.rows.length,
    total: section.names.length,
  }));
  return {
    sections,
    counts,
    total: counts.reduce((sum, entry) => sum + entry.total, 0),
    rows: counts.reduce((sum, entry) => sum + entry.rows, 0),
    unresolved: sections.flatMap((section) =>
      section.unresolved.map((name) => `${section.title}: ${name}`),
    ),
  };
}

/** One row: the export name, its kind, its declaration text and the file that declares it. */
function rowOf(name, resolution) {
  if (resolution.external !== undefined) {
    return {
      name,
      kind: 'external',
      text: `re-exported from ${resolution.external}, whose source is outside this repository`,
      file: resolution.external,
    };
  }
  if (resolution.file === undefined) {
    return {
      name,
      kind: 'unresolved',
      text: 'no declaration was found through this entry point',
      file: 'not found',
    };
  }
  return { name, kind: resolution.kind, text: resolution.text, file: fileCell(resolution.file) };
}

/** The one line a section uses for the names another section documents. */
function crossReference(group) {
  const names = group.names
    .map((entry) => (entry.file === '' ? `\`${entry.name}\`` : `\`${entry.name}\` (\`${entry.file}\`)`))
    .join(', ');
  if (group.kind === 'foreign') {
    return `Re-exported from \`${group.owner.title}\`, documented in that section: ${names}.`;
  }
  if (group.kind === 'shared') {
    return `Documented in the \`${group.owner.title}\` section: ${names}.`;
  }
  return `Separate declarations, documented in the \`${group.owner.title}\` section: ${names}.`;
}

// ---------------------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------------------

/**
 * A table cell has to stay readable, so a signature longer than this is cut at a word boundary and
 * marked with `…`. The full text is always in the file named in the last column.
 */
const CLIP = 150;

/**
 * The declarations whose members the page is read for, so they are transcribed whole.
 *
 * `RoutingConfig` is the config a reader looks up a key in (`routing.compose`,
 * `routing.documentExtensions`), and a row clipped at `layoutDocumentFile` sends that reader to the
 * source for the two members the routing pages name. The list is explicit rather than a higher CLIP,
 * because the value of the clip is that every other row stays one screen wide.
 */
const FULL_SIGNATURE = new Set(['RoutingConfig']);

/** One table cell: pipes escaped, newlines collapsed. */
const cell = (text) => `\`${String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()}\``;

/** One signature cell: the `export` keyword dropped, then clipped unless the name is transcribed whole. */
const signatureCell = (text, name) => {
  const flat = String(text)
    .replace(/^export\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/,\s*\)/g, ')')
    .trim();
  if (flat.length <= CLIP || FULL_SIGNATURE.has(name)) return cell(flat);
  const cut = flat.slice(0, CLIP);
  const at = cut.lastIndexOf(' ');
  return cell(`${(at > CLIP * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`);
};

/** The page's opening paragraph, kept as lines so the wrapping stays stable. */
const PREAMBLE = [
  'Every symbol re-exported by each package root and each subpath entry, with the declaration as',
  'written at its declaration site. The tables are generated from the source by',
  '`scripts/api-rows.mjs`, and `node scripts/api-rows.mjs --check` fails when this page and the',
  'packages disagree: a new export cannot land without a row and a removed one cannot leave a stale',
  'row behind.',
];

/** What a reader has to know to read the tables, and nothing about how this app is built. */
const NOTES = [
  '- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax` import them with',
  '  `import type { ... }`.',
  '- A symbol is documented by the entry point nearest its declaration: the package that declares it,',
  '  or the subpath entry that is that declaration site. An entry that republishes the symbol names',
  '  it as re-exported instead of repeating the row, so a name has one row and one row only.',
  '- A name two packages declare separately carries one row; the section that does not own it names',
  '  its own declaration site.',
  '- The public methods of a class the page documents method by method (`Client`) are rows of their',
  '  own, named `Client.query`, `Client.fetchFragmentPage` and so on, straight after the class row.',
  '  A method row is not a second row for the class: it documents a member the class row cannot show.',
  '- A binding whose declaration lives in a dependency is listed as `external` with the specifier',
  '  that owns it, because its source is not in this repository.',
  '- A symbol exported from a module but not re-exported by an entry point is not public; the',
  '  [limitations page](/limitations) explains why other deep imports are unsupported.',
  '- Each subpath entry (`@flamme/core/sfc`, `@flamme/router/auto`, `@flamme/router/codegen`,',
  '  `@flamme/effect/vue`, `@flamme/local/vue`) has its own section: an app imports',
  '  `@flamme/router/auto`, not the package root.',
  '- Export counts count a name once per entry point that exports it, so a symbol republished by a',
  '  second entry point is counted twice and carries one row.',
  '- An export the generator cannot resolve through its entry point is listed as `unresolved` and',
  '  fails the check, never dropped.',
];

/** The related pages, written as slugs because the pipeline rewrites a `.md` link to its route. */
const RELATED = [
  '- [getting-started.md](/getting-started) for usage.',
  '- [routing.md](/routing) for the filesystem conventions behind `@flamme/router/auto`.',
  '- [errors.md](/errors) for the diagnostic and error taxonomy.',
  '- [limitations.md](/limitations) for what is declared but not wired.',
];

/** The counts line, the same shape the retired page used. */
function countsLine(surface) {
  const parts = surface.counts.map((entry) => `\`${entry.title}\` ${entry.total}`);
  return `Export counts: ${parts.join(', ')}. Total ${surface.total}.`;
}

/** The page, formatted with the repository's Prettier configuration. */
export async function renderPage(surface) {
  const lines = [];
  // The front matter is the app's four flat keys, and it has to be the first thing in the file.
  lines.push('---');
  lines.push('title: "API reference"');
  lines.push('group: "Operating"');
  lines.push('order: 5');
  lines.push('slug: "api-reference"');
  lines.push('---');
  lines.push('');
  lines.push('# API reference');
  lines.push('');
  lines.push(...PREAMBLE);
  lines.push('');
  lines.push('Notes:');
  lines.push('');
  lines.push(...NOTES);
  lines.push('');
  lines.push(countsLine(surface));
  lines.push('');
  for (const section of surface.sections) {
    lines.push(`## \`${section.title}\``);
    lines.push('');
    lines.push(section.blurb);
    lines.push('');
    lines.push('| Export | Kind | Signature | File |');
    lines.push('| --- | --- | --- | --- |');
    for (const row of section.rows) {
      lines.push(
        `| ${cell(row.name)} | ${row.kind} | ${signatureCell(row.text, row.name)} | ${row.file} |`,
      );
    }
    for (const group of section.elsewhere) {
      lines.push('');
      lines.push(group.sentence);
    }
    lines.push('');
  }
  lines.push('## Related pages');
  lines.push('');
  lines.push(...RELATED);
  lines.push('');
  // The filepath is what Prettier resolves the repository's options from, so it names the page of
  // the checkout being read rather than this file's own.
  return format(lines.join('\n'), { filepath: pageIn(repoRoot) });
}

/**
 * Regenerates the page in memory and compares it with the committed one.
 *
 * The result carries the first differing line in both directions, because "the page is stale" is not
 * a diagnostic and a line number is: `diff` is `null` when the two agree.
 */
export async function checkPage(options = {}) {
  const surface = buildSurface(options);
  const generated = await renderPage(surface);
  const target = pageIn(repoRoot);
  const actual = existsSync(target) ? readFileSync(target, 'utf8') : null;
  const comparison = compare(actual, generated);
  return {
    current: comparison.difference === null && surface.unresolved.length === 0,
    rows: surface.rows,
    unresolved: surface.unresolved,
    difference: comparison.difference,
  };
}

/** The first line on which the page and the generated text differ, as a report, or `null`. */
function compare(actual, generated) {
  if (actual === null) return { difference: 'the page does not exist' };
  if (actual === generated) return { difference: null };
  const pageLines = actual.split('\n');
  const generatedLines = generated.split('\n');
  const length = Math.max(pageLines.length, generatedLines.length);
  for (let i = 0; i < length; i += 1) {
    if (pageLines[i] !== generatedLines[i]) {
      return {
        difference:
          `line ${i + 1}:\n` +
          `    page:      ${JSON.stringify((pageLines[i] ?? '<missing>').slice(0, 140))}\n` +
          `    generated: ${JSON.stringify((generatedLines[i] ?? '<missing>').slice(0, 140))}`,
      };
    }
  }
  return { difference: `the page has ${pageLines.length} lines, the generated page has ${generatedLines.length}` };
}

// ---------------------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------------------

/** Reads `--root <dir>` / `--root=<dir>` from an argument list, or `undefined` when absent. */
function rootArgument(argv) {
  const index = argv.indexOf('--root');
  if (index !== -1) return argv[index + 1];
  const inline = argv.find((argument) => argument.startsWith('--root='));
  return inline === undefined ? undefined : inline.slice('--root='.length);
}

/** The repository root for this run: the flag, then the environment, then this file's location. */
function rootOf(argv) {
  return resolve(rootArgument(argv) ?? process.env.FLAMME_REPO_ROOT ?? computedRepoRoot);
}

/** The default mode: one line per export, per section, with the unresolved names called out. */
function list(surface) {
  for (const section of surface.sections) {
    console.log(`${section.title}: ${section.names.length} exports, ${section.rows.length} rows here`);
    for (const row of section.rows) {
      console.log(`  ${row.name}\t${row.kind}\t${row.text.slice(0, 120)}\t${row.file}`);
    }
    for (const group of section.elsewhere) {
      console.log(`  ${group.sentence}`);
    }
    if (section.unresolved.length > 0) {
      console.log(`  UNRESOLVED: ${section.unresolved.join(', ')}`);
    }
  }
  console.log(countsLine(surface));
}

async function main() {
  const argv = process.argv.slice(2);
  const repoRootOption = { repoRoot: rootOf(argv) };
  if (argv.includes('--write')) {
    const surface = buildSurface(repoRootOption);
    // `content/` is part of the app, so this only matters for a checkout that has not been through
    // the app's own tooling yet; a missing directory is still not a reason to lose the report.
    const target = pageIn(repoRoot);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, await renderPage(surface), 'utf8');
    console.log(`content/api-reference.md written (${surface.rows} rows)`);
    console.log(countsLine(surface));
    for (const name of surface.unresolved) {
      console.warn(`api-rows: UNRESOLVED: ${name}`);
    }
    return;
  }
  if (argv.includes('--check')) {
    const result = await checkPage(repoRootOption);
    if (result.unresolved.length > 0) {
      console.error(
        `api-reference.md cannot be checked: ${result.unresolved.length} export(s) resolve to no ` +
          `declaration:\n  ${result.unresolved.join('\n  ')}`,
      );
      process.exitCode = 1;
      return;
    }
    if (result.difference !== null) {
      console.error('api-reference.md is out of date: run `node scripts/api-rows.mjs --write`');
      console.error(`  ${result.difference}`);
      process.exitCode = 1;
      return;
    }
    console.log(`api-reference.md matches the packages (${result.rows} rows)`);
    return;
  }
  const surface = buildSurface(repoRootOption);
  list(surface);
  if (surface.unresolved.length > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
