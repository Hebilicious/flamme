# `@babel/parser` → `oxc-parser` in `@flamme/core` document extraction

Slice `slice/contracts`. Scope of the change: `packages/core/**` plus the
`packages/core` importer entry in `pnpm-lock.yaml`.

## Verdict

The swap is **complete**: `@flamme/core` no longer imports `@babel/parser`, and
the extraction behaviour is unchanged on every input I could construct. The one
thing that does not survive byte-for-byte is the *text* of the parser's own
syntax-error message inside FLM1011 (§3), which is parser-specific by
definition.

Performance, measured (not asserted): the default Oxc Node API is **1.20×
slower** than Babel on the extraction corpus (§4). Oxc's Rust parser is faster;
its napi AST deserialisation is what costs. Oxc's `experimentalRawTransfer`
inverts the result to **1.18× faster**, but that option is untyped and marked
experimental in 0.149.0, so it is not enabled (§4.5).

## 1. The Oxc API used

```ts
// oxc-parser/src-js/index.d.ts (0.149.0)
export declare function parseSync(
  filename: string,
  sourceText: string,
  options?: ParserOptions | undefined | null,
): ParseResult;

export interface ParserOptions {
  lang?: 'js' | 'jsx' | 'ts' | 'tsx' | 'dts';
  sourceType?: 'script' | 'module' | 'commonjs' | 'unambiguous' | undefined;
  astType?: 'js' | 'ts';
  range?: boolean;              // @default false
  preserveParens?: boolean;     // @default true
  showSemanticErrors?: boolean; // @default false
}
```

`parseSync` is synchronous and does not throw on bad syntax; it returns
`{ program, module, comments, errors }`, where each `OxcError` is
`{ severity, message, labels: [{ message, start, end }], helpMessage, codeframe }`.
`start`/`end` on every node are **UTF-16 code-unit offsets**, identical to
JavaScript string indices and therefore identical to Babel's `start`/`end`
(verified against emoji: a 4-byte emoji counts as 2, not 4). `parse` (async)
exists but the same deserialisation happens on the calling thread, so
`parseSync` is the right call for this workload.

Options chosen in `parserOptionsFor()`:

| option | value | why |
| --- | --- | --- |
| `lang` | `js→jsx`, else identity | Babel's plugin set was `jsx` for `.js` too; Oxc only parses JSX under `jsx`/`tsx` |
| `sourceType` | `'module'` | Babel was configured with `'module'` |
| `preserveParens` | `false` | Babel's default; with Oxc's default `true`, `(graphql)(…)` has a `ParenthesizedExpression` callee and the document would be dropped |
| `showSemanticErrors` | `true` | Babel performs early-error checks while parsing (duplicate declarations, illegal `break`, `with` in strict mode). Without this pass Oxc accepts those scripts and the FLM1011 degradation contract would change |

Platform package and runtime:

```
$ node -e "…req.resolve('@oxc-parser/binding-linux-x64-gnu')"
…/node_modules/.pnpm/@oxc-parser+binding-linux-x64-gnu@0.149.0/node_modules/@oxc-parser/binding-linux-x64-gnu/parser.linux-x64-gnu.node
$ ls -l …/parser.linux-x64-gnu.node
-rw-r--r-- 2 heb heb 2154016 Sep 12 21:59 parser.linux-x64-gnu.node
$ $HOME/.proto/tools/node/22.23.2/bin/node --input-type=module -e "import {parseSync,rawTransferSupported} from 'oxc-parser'; …"
node v22.23.2 program Program errors 0 rawTransfer true
```

So: a prebuilt `linux-x64-gnu` binary is published for `oxc-parser@0.149.0`
(`optionalDependencies`, cpu/os gated), it loads under the repo's pinned Node
22.23.2, and `rawTransferSupported()` is `true` here. `moon` runs every task
under 22.23.2 (verified with a throwaway task that printed `node --version`);
the `pnpm` warnings about Node 25 come from interactive shells, not from moon.

## 2. What changed in the walker

`walkAst` itself is unchanged: it is a structural DFS over own enumerable
properties with a `SKIPPED_KEYS` set, and Oxc nodes are structurally the same
shape (`type` plus children, numeric `start`/`end`). The only rename is the
file-local, non-exported node interface `BabelNode` → `AstNode`.

Five AST differences had to be handled:

| what | Babel | Oxc | handling |
| --- | --- | --- | --- |
| string literal | `StringLiteral` | `Literal` | the `graphql('…')` branch tests `Literal` with `typeof value === 'string'` (a regex/BigInt/number literal still falls through to FLM1011) |
| type arguments | `TSTypeReference.typeParameters` | `TSTypeReference.typeArguments` | `childNode(type, 'typeArguments')`; a bare `GraphQL` reference has `typeArguments: null` and stays ignored |
| parse failure | throws (`errorRecovery: false`) | returns `errors[]`, never throws | any `severity === 'Error'` becomes the FLM1011 diagnostic and the scan returns no candidates, exactly as before |
| template element span | `TemplateElement` spans only the text between the delimiters | **flavour-dependent**: the `js` AST flavour spans only the text, the `ts` flavour spans from the opening backtick/`${` through the closing one | the document's source span is taken from the enclosing `TemplateLiteral` (+1/−1), which is backtick-inclusive in Babel, Oxc-`js` and Oxc-`ts` alike |
| parentheses | transparent by default | `ParenthesizedExpression` unless `preserveParens: false` | option set to `false` |

The `TemplateElement` quirk is the trap the task warned about: it is a property
of the *AST flavour* (`astType`), not of `lang`, so the same code parsed as
`lang: 'jsx'` and `lang: 'ts'` yields element spans that differ by one character
on each side. Taking the span from the quasi instead removes the flavour from the
equation. `cookTemplate` (escape/CRLF cooking, `sourceOffsets`) is untouched and
is fed the same source slices as before.

Public API: the emitted declarations are byte-identical apart from the
file-local interface name and one doc comment:

```
$ diff /tmp/oxc-swap/old-build/extract.d.ts packages/core/dist/extract.d.ts
84,85c84,85
< /** A minimal structural view of a Babel AST node; avoids a `@babel/types` dependency. */
< interface BabelNode {
---
> /** A minimal structural view of a parser AST node; avoids an `@oxc-project/types` dependency. */
> interface AstNode {
90c90
< export declare function walkAst(node: BabelNode, visit: (node: BabelNode) => void): void;
---
> export declare function walkAst(node: AstNode, visit: (node: AstNode) => void): void;
108,111c108,112
<  * Babel's `quasi.value.raw` normalises …
---
>  * A parser's own view of a template quasi normalises …
```

`AstNode` is not exported and has the same structure as `BabelNode`
(`{ readonly type: string; readonly [key: string]: unknown }`), so `walkAst`'s
signature is structurally unchanged; every other declaration file in
`packages/core/dist` is byte-identical, and the packages that consume core
typecheck (`vite:typecheck`, `cli:typecheck`, `router:typecheck` all pass in §7).

## 3. Differential proof: old vs new `scanCode`

`packages/core` was compiled twice with the same `tsc` — once from the pre-swap
sources (Babel) and once from the swapped sources (Oxc) — and both `scanCode`
implementations were run over every input I could assemble: every
`.ts/.tsx/.js/.jsx/.mts/.cts` file in `packages/**` and `apps/**`, every
`<script>`/`<script setup>` block of every `.vue` file, and 51 synthetic edge
cases, each of the latter also re-run with a non-zero block offset and the whole
SFC as `source`. The comparison covers candidate text, candidate offset, the
entire `sourceOffsets` array, diagnostic code/severity/message/location, imports,
importedNames and unbound offsets.

```
$ node /tmp/oxc-swap/diff-scan.mjs
composition: 260 code files + 41 .vue script blocks + 51 synthetic cases x 2 offsets
compared 403 scanCode inputs
  10 differ in any field (10 of them only in the parser's error text)
  393 byte-identical
```

The 10 differences are 5 unparsable scripts × the two offset variants, and with
the messages blanked they compare equal: same code, same severity, same location,
no candidates on either side. Examples:

| script | Babel message | Oxc message |
| --- | --- | --- |
| `const 😀 = 1; …` | `Unexpected character '😀'. (1:6)` | `Invalid Character \`😀\` (1:7)` |
| `export const H = …\nconst = 1` | `Unexpected token (2:6)` | `Unexpected token (2:7)` |
| `function (` | `Unexpected token (1:9)` | `Expected function name (1:10)` |
| `let x = 1; let x = 2; …` | `Identifier 'x' has already been declared. (1:15)` | `Identifier \`x\` has already been declared (1:5)` |
| `break; …` | `Unsyntactic break. (1:0)` | `Illegal break statement (1:1)` |

The position suffix is now the same 1-based line:column every other Flamme
diagnostic uses (`locationAt`), where Babel printed a 0-based column. This is the
only intentional text change, and no test asserted the old text.

The repo-wide corpus also settled the `showSemanticErrors` question: over the 259
real source files, Babel-throws and Oxc-reports-an-error agree on **all 259**
files with the semantic pass on (and disagree on 5 with it off: duplicate
declarations, illegal `break`, `with` in strict mode). The pass costs nothing
measurable (§4.4).

## 4. Benchmark

Script: `packages/core/test/bench-extract.mjs` (in-repo; `build` writes a corpus
manifest, `run` times one implementation in a fresh process). Corpus: the 25
`<script>` blocks and `.ts` sources of `apps/pokedex/src`, replicated to **200
copies** = 5,000 scans of 5,568,000 characters, sha256 of the manifest
`4ab242ba…7f5b5`. Host: 22 cores, load average ~7–12 during the runs (other
agents were working), Node 22.23.2.

"Babel" is the pre-swap `extract.ts` compiled from the same sources;
"Oxc" is the shipped implementation; "Oxc raw" is the same build with
`experimentalRawTransfer: true` injected, measured only to size the option.

### 4.1 Warm, full `scanCode` (parse + both walks)

12 passes per variant, alternating Babel → Oxc → Oxc-raw inside one process, with
a forced full GC before each timed pass so no variant inherits another's garbage:

| implementation | min | median | max | µs/scan | vs Babel (min) |
| --- | --- | --- | --- | --- | --- |
| `@babel/parser` (before) | 850.2 ms | 976.0 ms | 1337.8 ms | 170.0 | — |
| `oxc-parser` (after, shipped) | 1024.4 ms | 1119.3 ms | 1457.2 ms | 204.9 | **0.83×** (1.20× slower) |
| `oxc-parser` + `experimentalRawTransfer` | 722.5 ms | 840.9 ms | 1128.0 ms | 144.5 | 1.18× faster |

### 4.2 Cold (fresh process, one pass, modules and binding loaded inside the run)

Five interleaved runs each (`old`, `new`, `old`, `new`, …):

| run | 1 | 2 | 3 | 4 | 5 | min | median |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Babel | 2304.9 | 2569.0 | 2414.9 | 1912.3 | 1657.5 | 1657.5 ms | 2304.9 ms |
| Oxc | 2218.5 | 2452.9 | 1923.7 | 1781.8 | 1453.9 | **1453.9 ms** | **2218.5 ms** |

Cold favours Oxc by ~1.14× (min) because Babel's ~2 MB of JavaScript has to be
parsed and compiled, where Oxc loads a native binding.

### 4.3 Where the warm time goes (10 alternating GC-isolated passes, parser only, no walk)

| parser | min | median | max | µs/scan |
| --- | --- | --- | --- | --- |
| `@babel/parser` | 379.3 ms | 522.5 ms | 709.6 ms | 75.9 |
| `oxc-parser` `parseSync` | 277.9 ms | 740.0 ms | 1197.8 ms | 55.6 |
| `oxc-parser` raw transfer | 191.7 ms | 275.7 ms | 343.4 ms | 38.3 |

Oxc's parser is faster at its best (277.9 vs 379.3 ms) but the default napi path
has a 4× spread between min and max, while Babel's is stable; the deserialisation
of the AST into JS objects, not the Rust parse, is what the swap pays for, and it
is also why `scanCode` regresses warm while the parser-only minimum improves.

### 4.4 Walk cost and memory

Walking the two ASTs directly (`walkAst` over 5,000 pre-parsed programs, 6
alternating passes): Babel AST 400,600 nodes / 258.8 ms, Oxc AST 401,800 nodes /
265.4 ms — **+2.5 %**, so the walker is not the problem. Retained heap for those
5,000 programs (`--expose-gc`, measured after a full GC): Babel 132.1 MB heap /
224.0 MB RSS, Oxc 75.9 MB heap / 175.9 MB RSS — Oxc's AST is the smaller one in
memory, so the warm regression is not retained size.

### 4.5 Why raw transfer is not enabled

It is a ~1.18× win, but in 0.149.0 `experimentalRawTransfer` is **not in
`ParserOptions`** in the published `index.d.ts` (it is only reachable by casting),
it is named experimental, and it needs a `rawTransferSupported()` capability
branch with a second behaviour path. For a swap whose entire point is "no
behaviour change" that trade is not worth ~0.2 s per 5.5 M characters, so the
documented, typed default path ships. The numbers above let a later slice flip
that decision with evidence.

## 5. Dependency diff

Before:

```
$ pnpm why @babel/parser
@babel/parser@7.29.8
├── @flamme/core@0.0.0 (dependencies)
├─┬ @vue/compiler-core@3.5.42
…
Found 1 version of @babel/parser
```

After (the `@flamme/core` edge is gone; the package itself is still there
transitively):

```
$ pnpm why @babel/parser
@babel/parser@7.29.8
├─┬ @vue/compiler-core@3.5.42
│ ├─┬ @vue/compiler-dom@3.5.42
│ │ ├─┬ @vue/compiler-sfc@3.5.42
│ │ │ ├── @flamme/core@0.0.0 (dependencies)
…
$ pnpm why oxc-parser
oxc-parser@0.144.0
└─┬ @vizejs/vite-plugin@0.419.0
  └── @flamme/pokedex@0.0.0 (devDependencies)

oxc-parser@0.149.0
└── @flamme/core@0.0.0 (dependencies)
```

Lockfile hunk (only the `packages/core` importer; the `packages/router` hunk in
the same diff belongs to the concurrent router work):

```diff
   packages/core:
     dependencies:
-      '@babel/parser':
-        specifier: 7.29.8
-        version: 7.29.8
       '@flamme/runtime':
         specifier: workspace:*
         version: link:../runtime
@@
       graphql:
         specifier: 16.14.2
         version: 16.14.2
+      oxc-parser:
+        specifier: 0.149.0
+        version: 0.149.0
```

Sizes on disk (apparent / real):

| package | size |
| --- | --- |
| `@babel/parser@7.29.8` (dropped edge) | 2.0 MB |
| `@babel/types@7.29.8` + 2 helpers (dropped edge) | 2.8 MB / 3.4 MB |
| `oxc-parser@0.149.0` (added) | 1.4 MB |
| `@oxc-parser/binding-linux-x64-gnu@0.149.0` (added) | 2.1 MB |
| `@oxc-project/types@0.149.0` (added) | 44 KB |

Two honest caveats:

1. **`@babel/parser` is still in the lockfile and on disk.** It arrives through
   `@vue/compiler-sfc` → `@vue/compiler-core`, which `@flamme/core` itself depends
   on for SFC parsing, and through `magicast` under `vitest`. Removing it from the
   lockfile is not possible without dropping `@vue/compiler-sfc`, which is out of
   scope. What was removed is the *direct* edge, and that is what makes the
   package drop-able later.
2. **The net installed size grows by ~1.5 MB** for the same reason: nothing that
   used Babel went away, and the Oxc closure is new. The store already carried
   `oxc-parser@0.144.0` (via the Vize Vite plugin), so the repo now has two
   copies of the parser and two copies of the native binding; pinning 0.149.0
   rather than reusing 0.144.0 was the instruction, and 0.144.0 is a transitive
   devDependency rather than a contract.

`@babel/traverse` is not (and was not) in the tree: `pnpm why @babel/traverse`
returns nothing.

## 6. Codegen identity (end to end)

The generated tree was captured three times: at HEAD with the pristine Pokedex
and the Babel core (before any of my edits), with the current Pokedex sources and
an in-place rebuild of the pre-swap core, and with the same sources and the Oxc
core. All 15 files hash identically in all three:

```
$ sha256sum /tmp/oxc-swap/before.sha256 /tmp/oxc-swap/after-old.sha256 /tmp/oxc-swap/after-new.sha256
77bfd0de667975ed2c57e12f59f5a247d4d89b9130a6cc2b33f042d70b266238  /tmp/oxc-swap/before.sha256
77bfd0de667975ed2c57e12f59f5a247d4d89b9130a6cc2b33f042d70b266238  /tmp/oxc-swap/after-old.sha256
77bfd0de667975ed2c57e12f59f5a247d4d89b9130a6cc2b33f042d70b266238  /tmp/oxc-swap/after-new.sha256
```

and the direct tree comparison after regenerating with the Oxc core:

```
$ rm -rf apps/pokedex/.flamme && moon run pokedex:codegen --force
$ diff -r /tmp/oxc-swap/flamme-before apps/pokedex/.flamme
$ echo "diff exit=$?"
diff exit=0
```

The last run is the strongest form: `/tmp/oxc-swap/flamme-before` is the tree the
Babel core produced at HEAD, and the current tree was produced by the Oxc core
from Pokedex sources that the concurrent router agent had edited twice in the
meantime. Byte-identical, empty diff.

## 7. Gates

`moon run core:lint core:typecheck core:test core:build --force` (5 tasks: the
four plus `core:test`'s `^:build` dependency):

```
Tasks: 5 completed
 Time: 13s 568ms
core:lint    Found 0 warnings and 0 errors.
core:test    Test Files  21 passed (21)
             Tests  213 passed (213)      # 200 pre-existing, unchanged, + 13 new
Type Errors  no errors
All files    |   93.77 |  85.82 | 94.89 | 93.77 |     (thresholds 90/85/90/90)
extract.ts   |    90.5 |  79.87 |   100 | 90.33 |
```

No existing test was edited. One test file was added
(`packages/core/test/extract-oxc.test.ts`, 13 tests: multi-byte and CRLF
span→offset conversion, the Oxc AST visit, the type-argument/parenthesised/`as
const` shapes, the `.js`+JSX language mapping, and the parse-failure and
interpolation degradations).

Repo-wide `moon run :lint :typecheck :test :build --force`: all 27 tasks that
moon ran to completion passed, and the only failure is **not mine**:

```
$ moon run :lint :typecheck :test :build --force
…
  × Task router:lint failed to run.
  ╰─▶ Process oxlint failed: exit code 1
exit=1
$ grep -E "^▮▮▮▮ .*[0-9](ms|s), " … | sed 's/ (.*//' | sort -u
cli:build cli:lint cli:test cli:typecheck core:build core:lint core:test
core:typecheck pokedex:codegen pokedex:test pokedex:typecheck-server router:build
router:test router:typecheck runtime:build runtime:lint runtime:test
runtime:typecheck vite:build vite:lint vite:test vite:typecheck vue:build vue:lint
vue:test vue:typecheck
```

| task | verdict | owner |
| --- | --- | --- |
| every `core`, `vite`, `cli`, `runtime`, `vue` task | pass | — |
| `router:{typecheck,test,build}`, `pokedex:{codegen,test,typecheck-server}` | pass | — |
| `router:lint` | **fails**: `unicorn(no-useless-spread)` at `packages/router/test/query.test.ts:77` (7 errors earlier in the same session; the file is one of the router agent's untracked test files and the count is dropping as they work) | concurrent router agent |
| `pokedex:lint`, `pokedex:typecheck` | not reached in this run: moon abandons the remaining graph once a task fails. Both pass when run alone (`pokedex:lint` ✓, `pokedex:typecheck` ✓). An earlier run in this session caught `pokedex:typecheck` mid-edit with 6 errors in `SpeciesPreview.vue`/`test/helpers/harnesses.ts`/`test/route-query.test.ts`, all of which the pokedex agent has since fixed | concurrent pokedex agent |

The router failure cannot be caused by the swap: `router` consumes only core's
generated artifacts and public types, the generated tree is byte-identical (§6),
and the declaration surface is structurally identical (§2).

## 8. Behaviour that could not be reproduced exactly

1. **The parser's own error text in FLM1011.** For a script block that does not
   parse, the diagnostic is still `` <file>: cannot parse the script block:
   <message> (<line>:<column>) `` at the same code, severity and location, but
   `message` is Oxc's wording instead of Babel's, and the column is 1-based where
   Babel printed 0-based (§3). No test asserted the old text, and reproducing it
   would mean keeping Babel for exactly the inputs that fail to parse.
2. **`walkAst`'s parameter interface is named `AstNode`** in the emitted
   declarations instead of `BabelNode`. It is file-local and structurally
   identical, so no consumer can observe the difference.
3. **`@babel/parser` and its 3 dependencies remain installed** through
   `@vue/compiler-sfc` and `vitest`'s `magicast` (§5). The direct dependency is
   gone; the toolchain still contains the package.
4. **The `.js`/`.jsx` language mapping is `js → jsx`.** Oxc has no `js`-with-JSX
   language, and Babel's plugin set enabled JSX for `.js`, so `lang: 'js'` is
   translated. A `.js` block is therefore parsed with Oxc's JSX dialect, exactly
   as it was parsed with Babel's `jsx` plugin.

## 9. Reproducing the "before" numbers

`packages/core/test/bench-extract.mjs` takes an `--impl` path to a built
`dist/extract.js`, so the Babel side can be rebuilt at any time:

```
git stash push packages/core                      # or: copy src/ to a temp dir first
moon run core:build --force
cp -a packages/core/dist /tmp/before-dist
git stash pop
node packages/core/test/bench-extract.mjs run --impl /tmp/before-dist/extract.js \
  --corpus /tmp/oxc-swap/corpus.json --warm 5
```

The Babel build needs `@babel/parser` resolvable from `packages/core`, which a
fresh `pnpm install` no longer provides; the runs above used a private copy of
the package rather than a link in `packages/core/node_modules` (a stale link left
by the incremental install was deleted and the suite re-run without it).

The differential harness (`/tmp/oxc-swap/diff-scan.mjs`) needs both builds side by
side and resolves the parser and `graphql` from a scratch `node_modules`; it is a
throwaway harness rather than a repo artifact because it can only run against a
build that no longer exists in the repository.
