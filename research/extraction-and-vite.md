# Extraction and Vite build integration for a compiler-first Vue GraphQL client

Research report. Section A SFC parsing offsets, B Houdini's real algorithm, C Vite plugin
structure and HMR, D zero-config TypeScript, E workspace/moon/CI ordering, F risks.

Everything below is quoted from source that was cloned and read, not from documentation, unless
explicitly marked `[DOCS]` or `[UNVERIFIED]`.

## Sources

| Repo | SHA | Date | Version |
|---|---|---|---|
| `vuejs/core` (clone `/tmp/hv-research/vue-core`) | `54097087a0918b98f16c84599b1a6d654e952ca7` | 2026-09-09 | `@vue/compiler-sfc` 3.5.42 |
| `vitejs/vite` (`/tmp/hv-research/vite`) | `99bd9d1d46153fa939f4a304cc0177db42e28776` | 2026-09-10 | vite 8.3.0 |
| `vitejs/vite-plugin-vue` (`/tmp/hv-research/vite-plugin-vue`) | `189148e7c36d26941a046c45d2455ec1c1edf61e` | 2026-09-09 | `@vitejs/plugin-vue` 6.0.8 |
| `HoudiniGraphql/houdini` (`/tmp/hv-research/houdini`) | `00402734889890d2b022f40fdf2b8c9f2325c8e4` | 2026-09-08 | TS orchestration + Go core |
| `posva/unplugin-vue-router` (`/tmp/hv-research/unplugin-vue-router`) | `80abb825abbe686d1286e1888780357b39d0a073` | 2026-02-24 | |
| `danielwaltz/vite-plugin-graphql-codegen` (`/tmp/hv-research/vpgc`) | `ce4a1770e97efd306edf0737d93eccf7de9351d0` | 2026-08-14 | 4.0.1 |
| `0no-co/gql.tada` (`/tmp/hv-research/gql-tada`) | `b530869975fb3a7ba9fb24724ac2c85852bf16f9` | 2026-09-09 | 1.11.3 |
| `0no-co/graphqlsp` (`/tmp/hv-research/graphqlsp`) | — | | 1.17.5 |
| `dotansimha/graphql-code-generator` (`/tmp/hv-research/graphql-code-generator`) | `2e79816804dc965d8fa6fc1e926e737ca29f4f4f` | 2026-09-11 | cli 7.4.1, client preset 6.1.3 |
| `moonrepo/moon` (`/tmp/hv-research/moon`) | `4185f8f2b3ac6523bfc36325a8993f8340fff1fc` | 2026-09-10 | v2 docs |
| `vuejs/language-tools` (`/tmp/hv-research/language-tools`) | `88e8500c1e5f1b29d80f42c8ca065cc9cbd56899` | 2026-09-05 | `vue-tsc` 3.3.11 |

All paths below are relative to those clone roots.

**Naming convention used in this report.** For *our* client, the generated directory is written as
`.graphql/` and the runtime alias as `$graphql`. Houdini's own names (`$houdini`, `.houdini/`) are
kept verbatim inside quotes from Houdini source, so a `$houdini` in a code block means "Houdini's
alias", not ours. The final name is an open decision; `$graphql` collides with the common local
import name `graphql`, and `.graphql/` is easily confused with the `.graphql` **file extension**
used for standalone document files in section B.1, so pick deliberately. Nothing in this report
depends on the choice beyond consistency across the three alias surfaces in section E.1.

---

## A. Parsing `.vue` and getting exact offsets for `<script setup>`

### A.1 `parse()` gives absolute byte offsets for free

`packages/compiler-sfc/src/parse.ts:107`:

```ts
export function parse(
  source: string,
  options: SFCParseOptions = {},
): SFCParseResult {
```

It returns `{ descriptor, errors }` (`parse.ts:98-101`). The descriptor shape is
`SFCDescriptor` (`parse.ts:72-96`), containing `template`, `script`, `scriptSetup`, `styles`,
`customBlocks`, `cssVars`, `slotted`, `shouldForceReload`.

The important part is how a block is built (`parse.ts:317-327`):

```ts
function createBlock(
  node: ElementNode,
  source: string,
  pad: SFCParseOptions['pad'],
): SFCBlock {
  const type = node.tag
  const loc = node.innerLoc!
  const attrs: Record<string, string | true> = {}
  const block: SFCBlock = {
    type,
    content: source.slice(loc.start.offset, loc.end.offset),
    loc,
    attrs,
  }
```

Two consequences:

1. `loc` is `innerLoc`, so `loc.start.offset` is the offset of the **first character of the
   script content**, not of the `<script>` tag. `descriptor.scriptSetup.loc.start.offset` is
   directly usable as an additive offset into the original `.vue` source.
2. `content` is literally `source.slice(loc.start.offset, loc.end.offset)`, so
   `content.length === loc.end.offset - loc.start.offset` and any offset `n` inside `content`
   maps to `loc.start.offset + n` in the file. No line/column conversion is needed.

`SFCScriptBlock` (`parse.ts:50-64`) additionally carries `setup`, `bindings`, `imports`,
`scriptAst`, `scriptSetupAst`, `warnings`, `deps`. Note that `scriptAst`/`scriptSetupAst` are
only populated by `compileScript`, **not** by `parse`. `parse` alone gives you text and offsets;
you have to Babel-parse the content yourself to get an AST.

### A.2 The `pad` trap

`SFCParseOptions.pad` defaults to `false` (`parse.ts:124`). If a caller passes `pad: true|'line'|'space'`,
`createBlock` prepends padding to `block.content` (`parse.ts:326-328`) using `padContent`
(`parse.ts:392-405`):

```ts
function padContent(
  content: string,
  block: SFCBlock,
  pad: SFCParseOptions['pad'],
): string {
  content = content.slice(0, block.loc.start.offset)
  ...
```

`loc` is **not** adjusted. So with `pad` enabled, `content` no longer begins at
`loc.start.offset` and offset arithmetic silently breaks. Recommendation: never pass `pad`, or
always work against `descriptor.source` plus `loc`, never against `content` indices alone.

### A.3 `compileScript` and `genDefaultAs` / `inlineTemplate`

`packages/compiler-sfc/src/compileScript.ts:73-121` documents the options. `id` is required
(`compileScript.ts:78`). The two options that matter here:

```ts
  /**
   * Generate the final component as a variable instead of default export.
   * This is useful in e.g. @vitejs/plugin-vue where the script needs to be
   * placed inside the main module.
   */
  genDefaultAs?: string
```
(`compileScript.ts:105-109`), used at `compileScript.ts:1010-1012`:

```ts
  const genDefaultAs = options.genDefaultAs
    ? `const ${options.genDefaultAs} =`
    : `export default`
```

and `inlineTemplate` (`compileScript.ts:103`), which inlines the render function into the setup
body rather than emitting a separate `?vue&type=template` module.

**`@vitejs/plugin-vue` does not let us pass either of these.** Its `Options.script` is
(`packages/plugin-vue/src/index.ts:45-57`):

```ts
  script?: Partial<
    Omit<
      SFCScriptCompileOptions,
      | 'id'
      | 'isProd'
      | 'inlineTemplate'
      | 'templateOptions'
      | 'sourceMap'
      | 'genDefaultAs'
      | 'customElement'
      | 'defineModel'
      | 'propsDestructure'
    >
  >
```

So there is no supported way to steer `compileScript` from plugin-vue options. Any transformation
of the script has to happen to the **source text** before plugin-vue sees it.

### A.4 Can we parse, extract, scan, rewrite, and hand back? Yes.

plugin-vue's transform receives whatever the previous plugin in the chain produced
(`packages/plugin-vue/src/index.ts:463-486`):

```ts
    transform: {
      // filter is set in options() hook
      handler(code, id, opt) {
        const ssr = opt?.ssr === true
        const { filename, query } = parseVueRequest(id)
        ...
        if (!query.vue) {
          // main request
          return transformMain(
            code,
            filename,
            options.value,
            this,
            ssr,
            customElementFilter.value(filename),
          )
```

and `transformMain` parses exactly that string (`src/main.ts:34-45`):

```ts
export async function transformMain(
  code: string,
  filename: string,
  options: ResolvedOptions,
  pluginContext: Rollup.TransformPluginContext,
  ssr: boolean,
  customElement: boolean,
) {
  const { devServer, isProduction, devToolsEnabled } = options

  const prevDescriptor = getPrevDescriptor(filename)
  const { descriptor, errors } = createDescriptor(filename, code, options)
```

Two real-world implementations do exactly this pattern.

**(1) `unplugin-vue-router`** (`src/core/definePage.ts:27-46`) parses the SFC and takes the
script-setup offset:

```ts
function getCodeAst(code: string, id: string) {
  let offset = 0
  let ast: Program | undefined
  const lang = getLang(id.split(MACRO_DEFINE_PAGE_QUERY)[0]!)
  if (lang === 'vue') {
    const sfc = parseSFC(code, id)
    if (sfc.scriptSetup) {
      ast = sfc.getSetupAst()
      offset = sfc.scriptSetup.loc.start.offset
    } else if (sfc.script) {
      ast = sfc.getScriptAst()
      offset = sfc.script.loc.start.offset
    }
  } else if (/[jt]sx?$/.test(lang)) {
    ast = babelParse(code, lang)
  }
```

then rewrites with MagicString against the raw `.vue` text and returns a transform result
(`definePage.ts:198-208`):

```ts
    const s = new MagicString(code)

    // s.removeNode(definePageNode, { offset })
    s.remove(offset + definePageNode.start!, offset + definePageNode.end!)

    return generateTransform(s, id)
```

`parseSFC`/`getSetupAst` come from `@vue-macros/common`
(`vue-macros/packages/common/src/vue.ts:27-62`); they wrap `@vue/compiler-sfc`'s
`descriptor.scriptSetup.content` and Babel-parse it with the block's own `lang`:

```ts
    getSetupAst() {
      if (!descriptor.scriptSetup) return
      return babelParse(descriptor.scriptSetup.content, lang, {
```

**(2) Houdini's own Svelte plugin** does the equivalent for `.svelte`; see section B.3, including
the sourcemap offsetting that this rewrite requires.

### A.5 Ordering: our plugin must be `enforce: 'pre'`

`@vitejs/plugin-vue` sets **no** `enforce`. Grepping `packages/plugin-vue/src/index.ts` for
`enforce` returns nothing; the plugin starts at `src/index.ts:229-231`:

```ts
  const plugin: Plugin<Api> = {
    name: 'vite:vue',
```

Vite's documented order (`docs/guide/api-plugin.md:628-636`) is:

```
- Alias
- User plugins with `enforce: 'pre'`
- Vite core plugins
- User plugins without enforce value
- Vite build plugins
- User plugins with `enforce: 'post'`
- Vite post build plugins (minify, manifest, reporting)
```

So a user plugin with `enforce: 'pre'` is guaranteed to transform `.vue` source before plugin-vue.
`unplugin-vue-router` relies on this (`src/index.ts:59-60`):

```ts
      name: 'unplugin-vue-router',
      enforce: 'pre',
```

### A.6 The HMR descriptor caveat (important)

plugin-vue keeps two descriptor caches and documents why
(`packages/plugin-vue/src/utils/descriptorCache.ts:17-23`):

```ts
export const cache = new Map<string, SFCDescriptor>()
// we use a separate descriptor cache for HMR purposes.
// The main cached descriptors are parsed from SFCs that may have been
// transformed by other plugins, e.g. vue-macros;
// The HMR cached descriptors are based on the raw, pre-transform SFCs.
export const hmrCache = new Map<string, SFCDescriptor>()
```

`transformMain` seeds the HMR cache from disk (`src/main.ts:47-62`):

```ts
  if (fs.existsSync(filename)) {
    // populate descriptor cache for HMR if it's not set yet
    getDescriptor(
      filename,
      options,
      true,
      true,
      // for vue files, create descriptor from fs read to be consistent with
      // logic in handleHotUpdate()
      // for non vue files, e.g. md files in vitepress, we assume
      // `hmrContext.read` is overwritten so handleHotUpdate() is dealing with
      // post-transform code, so we populate the descriptor with post-transform
      // code here as well.
      filename.endsWith('.vue') ? undefined : code,
    )
  }
```

and `handleHotUpdate` rebuilds from `read()` (`src/handleHotUpdate.ts:35-38`):

```ts
  const content = await read()
  const { descriptor } = createDescriptor(file, content, options, true)
```

Practical meaning for us: plugin-vue's *update classification* (script changed vs template changed)
is computed on the **raw, unrewritten** `.vue` source. Our rewrite is invisible to that comparison,
which is good: a document edit that only changes a query string looks like a script change on both
sides and HMR behaves normally. The actual module rebuild still goes through the module graph and
re-runs the full transform chain, so our rewriter runs again. Do not attempt to keep our own
descriptor cache keyed on our transformed output and feed it to plugin-vue; the two caches
disagree by design.

---

## B. Houdini's real extraction algorithm

### B.0 Architecture, because it changed

Current Houdini (this SHA) is not the 2024 codebase. Extraction and codegen live in a **Go core**
(`packages/houdini-core`, 99 `.go` files) driven from TypeScript through a `CompilerProxy` over a
SQLite orchestration DB. The Vite plugin assembly is
`packages/houdini/src/vite/index.ts:33-60`, which returns:

```ts
	return [
		houdini(ctx),
		watch_local_schema(ctx),
		document_hmr(ctx),
```

and then dynamically loads framework plugins (registered by `houdini-svelte` / `houdini-react`).
The framework package ships a **separate `enforce: 'pre'` transform plugin**
(`packages/houdini-svelte/package/vite/index.ts:8-11`):

```ts
	return {
		name: 'houdini-svelte',
		enforce: 'pre',
		async transform(code: string, filepath: string) {
```

This split (a pre-transform tag rewriter + a codegen/HMR plugin) is the structure to copy.

### B.1 Step 1 and 2: discovery is a filesystem walk with globs, extraction is a regex

`packages/houdini-core/plugin/documents/walk.go:24-46` builds a glob walker from
`config.Include` / `config.Exclude`:

```go
	walker := glob.NewWalker()
	for _, pattern := range config.Include {
		err = walker.AddInclude(pattern)
		...
	for _, pattern := range config.Exclude {
		err = walker.AddExclude(pattern)
```

The default include glob is `src/**/*` (`packages/houdini/src/lib/config.ts:390-391`):

```ts
		// by default, any file of a valid extension in src is good enough
		const include = [`src/**/*`]
```

`ProcessFile` (`packages/houdini-core/plugin/documents/processFile.go:17-105`) does the extraction.
`.graphql`/`.gql` files are one document spanning the file:

```go
	// For .graphql/.gql files, send the whole file as a single document.
	if strings.HasSuffix(fp, ".graphql") || strings.HasSuffix(fp, ".gql") {
		ch <- DiscoveredDocument{
			FilePath:     fp,
			Content:      string(raw),
			OffsetRow:    0,
			OffsetColumn: 0,
		}
		return nil
	}
```

Everything else goes through position-preserving comment stripping, then two regexes
(`processFile.go:69-102`):

```go
	// Strip comments before running the regexes. stripComments preserves all byte
	// positions (replacing comment content with spaces), so indices found in stripped
	// are valid in original.
	stripped := stripComments(original)

	for _, m := range graphqlRegex.FindAllStringSubmatchIndex(stripped, -1) {
		if len(m) < 4 {
			continue
		}
		extracted := strings.ReplaceAll(original[m[2]:m[3]], "\\`", "`")
		row, col := getLineAndColumn(m[2])
		ch <- DiscoveredDocument{
			FilePath:     fp,
			Content:      extracted,
			OffsetRow:    row,
			OffsetColumn: col,
		}
	}
```

The regexes (`processFile.go:176-185`):

```go
// Define the subpattern that matches documents within backticks.
var queryRegex = "\\s*`((?:(?:\\\\`)|[^`])*?)`\\s*"

// Create a regex to match the entire GraphQL block, using queryRegex's pattern.
var graphqlRegex = regexp.MustCompile(fmt.Sprintf("(?s)graphql\\(%s\\)", queryRegex))

// Create a regex to capture the property name (e.g. "user") and the GraphQL content.
var componentFieldRegex = regexp.MustCompile(
	fmt.Sprintf(`(?s)(\w+)\s*:\s*GraphQL<\s*%s\s*>`, queryRegex),
)
```

Three things worth internalizing:

* **Modern Houdini documents are `graphql(\`...\`)` calls, not `graphql\`...\`` tagged templates.**
  `graphqlRegex` matches `graphql(` + backtick string + `)` only. The tagged-template form is
  handled on the *rewrite* side (B.2), not by this extractor.
* It is a plain regex, so it also matches inside a string literal. That is asserted as intended in
  the shared corpus (`packages/houdini-core/plugin/documents/testdata/extract-parity/corpus.txt`):
  `// both extractors leave string contents intact, so this is (deliberately) found` above
  `const locked = "graphql(\`query InsideString { locked }\`)"`.
* The same two regexes are re-implemented in TypeScript for the language server so that unsaved
  buffers produce identical offsets (`packages/houdini-lsp/src/extract.ts:21-24`):

```ts
const QUERY_PATTERN = '\\s*`((?:\\\\`|[^`])*?)`\\s*'
const GRAPHQL_CALL = new RegExp(`graphql\\(${QUERY_PATTERN}\\)`, 'gd')
// the prop name is captured (group 1) ahead of the content (group 2)
const COMPONENT_FIELD = new RegExp(`(\\w+)\\s*:\\s*GraphQL<\\s*${QUERY_PATTERN}\\s*>`, 'gd')
```

A golden-file parity test guards drift between the two
(`packages/houdini-core/plugin/documents/extract_parity_test.go:16-24`).

Column/row are computed by binary search over precomputed newline offsets
(`processFile.go:42-67`), so the DB stores `offset_row` / `offset_column` alongside content for
error reporting (used in `packages/houdini-core/plugin/documents/validate.go:77-78`).

### B.2 The AST walker that handles tagged templates (`find_graphql`)

The Babel-based extractor still exists and is what the framework plugins use for rewriting.
`packages/houdini/src/lib/walk.ts:43-47`:

```ts
// yield the tagged graphql documents contained within the provided AST
export async function find_graphql(
	config: Config,
	parsedScript: Script,
	walker: GraphqlTagWalker
): Promise<void> {
```

It accepts four node shapes (`walk.ts:51-58`) and matches the tagged form precisely
(`walk.ts:66-76`):

```ts
			// process template tags
			if (node.type === 'TaggedTemplateExpression') {
				// grab the string passed to the template tag as the document
				const expr = node as TaggedTemplateExpressionKind

				// we only care about graphql template tags
				if (expr.tag.type !== 'Identifier' || expr.tag.name !== 'graphql') {
					return
				}

				documentString = expr.quasi.quasis[0].value.raw
			}
```

plus `graphql(...)` calls (`walk.ts:78-97`) and `GraphQL<\`...\`>` TS property signatures
(`walk.ts:98-131`). It then parses with `graphql.parse`, requires exactly one definition
(`extractDefinition`, `walk.ts:233-249`), derives the name and artifact kind
(`walk.ts:152-167`), registers a dependency on the generated artifact, and dispatches
(`walk.ts:193-221`):

```ts
			// tell the walk there was a dependency
			walker.dependency?.(config.artifactPath(parsedTag))
			...
				await walker.tag({
					parsedDocument: {
						kind: graphql.Kind.DOCUMENT,
						definitions: [definition.parsed],
					},
					node: {
						...node,
						...this,
						remove: this.remove,
						replaceWith: this.replace,
					},
					artifact: {
						name,
						kind,
					},
					parent,
					tagContent: definition.raw,
				})
```

The `{ ...this, remove, replaceWith }` spread is what makes the caller able to mutate the tree
through recast.

### B.3 How a `.svelte` file is parsed (the direct analogue of section A)

`packages/houdini-svelte/package/vite/parse.ts:65-115`:

```ts
export async function parseSvelte(
	str: string,
	forceRunes: boolean
): Promise<Maybe<EmbeddedScript>> {
	// parsing a file happens in two steps:
	// - first we use svelte's parser to find the bounds of the script tag
	// - then we run the contents through babel to parse it

	// remove generics from script tag — otherwise svelte preprocessor will fail to parse
	// if the generics attribute contains angle brackets
	// Input:  <script lang="ts" generics="T extends Record<string, unknown>">
	// Output: <script lang="ts"                                             >
	str = str.replace(/(<script[^>]*)(\s+)(generics="[^"]+?")/, (_, $1, $2, $3) => {
		return $1 + $2 + ' '.repeat($3.length)
	})

	const preprocessed = await svelte.preprocess(str, [
		{
			script({ content: input }) {
				return {
					code: input.replace(/\S/g, ' '),
				}
			},
			style({ content: input }) {
				return {
					code: input.replace(/\S/g, ' '),
				}
			},
		},
	])
	// parse the result to find the bounds
	const parsed = svelte.parse(preprocessed.code)

	// look at the instance and module of the parsed result to find the correct bounds
	// figure out which we're parsing
	const script = parsed.instance
	if (!script) {
		return null
	}

	// now that we have the bounds we can find the appropriate string to parse
	const [greaterThanIndex, lessThanIndex] = findScriptInnerBounds({
		start: parsed.instance!.start,
		end: parsed.instance!.end - 1,
		text: str,
	})

	const string = str.slice(greaterThanIndex, lessThanIndex)

	// Generate an AST from the code string
	const scriptParsed = parseJS(string)
```

and the bound finder (`parse.ts:180-222`):

```ts
function findScriptInnerBounds({
	start,
	end,
	text,
}: {
	start: number
	end: number
	text: string
}): [number, number] {
	// {start} points to the < of the opening tag, we want to find the >
	let greaterThanIndex = start
	// keep looking until the end
	while (greaterThanIndex < end) {
		// if we found the > we can stop looking
		if (text[greaterThanIndex] === '>') {
			break
		}
		...
```

The technique: blank out the script and style contents with **equal-length whitespace** so the
outer parser can run without choking on TS/JS syntax, parse for bounds, then slice the **original**
string. For Vue we get this for free from `innerLoc` (section A.1) and do not need the blanking
trick.

### B.4 Rewrite: splice the script back into the SFC and shift the sourcemap

`packages/houdini-svelte/package/vite/transform/index.ts:15-22`:

```ts
// tags must be processed last so we don't lose the graphql tags we look for
// context must go last since it looks for GQL_ imports
const pipeline = [session, init, tags]

export default async function apply_transforms(
	framework: Framework,
	page: TransformPage
): Promise<{ code: string; map?: SourceMapInput }> {
```

The tail of the same file (`transform/index.ts:66-137`) is the part to copy:

```ts
	// print the result
	if (page.filepath.endsWith('.svelte')) {
		const { code: scriptCode, map: rawMap } = await printJS(result.script)

		// The script was extracted from inside the .svelte file, so recast's positions are
		// relative to the script content (0-indexed), not the full file. Offset BOTH the
		// generated and original line numbers by the number of lines before the <script> tag
		// so the map references positions inside the full .svelte file. (The previous version
		// only shifted the generated side, leaving original positions off by the same amount.)
		let map: SourceMapInput | undefined
		if (rawMap) {
			const linesBefore = page.content.slice(0, position!.start).split('\n').length - 1
			const mapObj =
				typeof (rawMap as any).toJSON === 'function' ? (rawMap as any).toJSON() : rawMap
			map = offset_script_sourcemap(mapObj, linesBefore, page.filepath, page.content)
		}

		return {
			code: replace_tag_content(page.content, position!.start, position!.end, scriptCode),
			map,
		}
	}
```

```ts
function replace_tag_content(source: string, start: number, end: number, insert: string) {
	// if we're supposed to insert the tag
	if (start === 0 && end === 0) {
		// just add the script at the start
		return `<script>${insert}</script>${source}`
	}

	// replace the content between the closing of the open and open of the close
	return replace_between(source, start, end, insert)
}

const replace_between = (origin: string, startIndex: number, endIndex: number, insertion: string) =>
	origin.substring(0, startIndex) + insertion + origin.substring(endIndex)
```

and the map fixup (`transform/index.ts:101-126`):

```ts
export function offset_script_sourcemap(
	rawMap: { mappings: string; names?: string[] },
	linesBefore: number,
	filepath: string,
	content: string
): SourceMapInput {
	const decoded = decode(rawMap.mappings)
	for (const line of decoded) {
		for (const segment of line) {
			// segment = [genColumn, sourceIndex, originalLine, originalColumn, nameIndex];
			// originalLine (index 2) is absolute after decode, so bump it into file space.
			if (segment.length >= 4) {
				;(segment as number[])[2] += linesBefore
			}
		}
	}
	// prepend empty generated lines so generated positions also reference the full file
	const generatedShift: SourceMapSegment[][] = Array.from({ length: linesBefore }, () => [])
	return {
		version: 3,
		sources: [filepath],
		sourcesContent: [content],
		names: rawMap.names ?? [],
		mappings: encode([...generatedShift, ...decoded]),
	}
}
```

The comment at lines 70-74 is a bug-fix note: the earlier version shifted only the generated side.
Any implementation that re-emits an SFC with a rewritten script must shift **both** sides.

### B.5 What the tag becomes at runtime

`packages/houdini-svelte/package/vite/transform/tags.ts:10-43`:

```ts
export default async function GraphQLTagProcessor(config: Config, page: SvelteTransformPage) {
	let replaced = false
	// all graphql documents need to be turned into a reference to the appropriate store
	await find_graphql(config, page.script, {
		dependency: page.watch_file,
		tag(tag) {
			// pull out what we need
			const { node, parsedDocument } = tag
			const operation = extractDefinition(parsedDocument)

			const { id } = store_import({ page, artifact: { name: operation.name!.value } })

			// we're going to turn the graphql tag into a reference to the document's
			// store
			node.replaceWith(AST.newExpression(id, []))
			replaced = true
		},
	})
}

function store_import({
	page,
	artifact,
}: {
	page: SvelteTransformPage
	artifact: { name: string }
}): { id: Identifier; added: number } {
	const { ids, added } = ensure_imports({
		script: page.script,
		sourceModule: `$houdini/plugins/houdini-svelte/stores/${artifact.name}`,
		import: [`${artifact.name}Store`],
	})

	return { ids: ids[0], added }
}
```

So `graphql\`query X {...}\`` becomes `new XStore()` plus an import. The React variant replaces
the tag with an object expression carrying the artifact reference
(`packages/houdini-react/package/vite/transform.ts:51-113`), importing from
`$houdini/artifacts/<Name>` via `artifact_import` (`packages/houdini/src/lib/imports.ts:92-107`).

`ensure_imports` (`packages/houdini/src/lib/imports.ts:24-90`) de-duplicates by walking existing
`ImportDeclaration` specifiers and `unshift`s a new one when needed. It returns the local
`Identifier` to use, including alias support. Note it does **not** add `import type` unless
`importKind` is passed.

`dependency: page.watch_file` is `this.addWatchFile.bind(this)` from the Vite plugin
(`packages/houdini-svelte/package/vite/index.ts:36`):

```ts
				watch_file: this.addWatchFile.bind(this),
```

That is what makes each generated artifact a watched dependency of the module that referenced it.

### B.6 Naming, artifact paths, deletes and renames

`packages/houdini/src/lib/config.ts:516-520`:

```ts
	// the location of the artifact generated corresponding to the provided documents
	artifactPath(document: graphql.DocumentNode): string {
		// use the operation name for the artifact
		return path.join(this.artifact_dir, `${documentName(document)}.js`)
	}
```

with `artifact_dir` = `<root>/.houdini/artifacts` (`config.ts:509-511`) and `documentName`
(`config.ts:527-556`) returning the operation name, or all fragment names joined with `_`, and
throwing otherwise:

```ts
function documentName(document: graphql.DocumentNode) {
	// if there is an operation in the document
	const operation = document.definitions.find(
		({ kind: _kind }) => graphql.Kind.OPERATION_DEFINITION
	) as graphql.OperationDefinitionNode | null
	if (operation) {
		// if the operation does not have a name
		if (!operation.name) {
			// we can't give them a file
			throw new Error(`encountered operation with no name: ${graphql.print(document)}`)
		}

		// use the operation name for the artifact
		return operation.name.value
	}
```

The Go generator turns absolute output paths back into import specifiers by string-replacing the
runtime dir with `$houdini` (`packages/houdini-core/plugin/documents/artifacts/artifacts.go:132-147`):

```go
	// if we got this far then we didn't have any errors
	// before we return the thread safe slice, we need to convert the filepaths to import paths
	importPaths := []string{}
	for _, fp := range filepaths.GetItems() {
		importPaths = append(
			importPaths,
			// to generate the import path, we can assume that the runtime directory is available
			// as the $houdini alias
			strings.Replace(
				fp,
				filepath.Join(projectConfig.ProjectRoot, projectConfig.RuntimeDir),
				"$houdini",
				1,
			),
		)
	}
```

That returned list is exactly what HMR uses to invalidate modules.

**Deletes.** `raw_documents` rows are keyed by `filepath`. On a delete event the plugin removes
the rows first, then repairs two kinds of dangling state in SQL before re-running the pipeline
(`packages/houdini/src/vite/hmr.ts:279-284` and `337-354`):

```ts
					if (deletedFiles.length > 0) {
						const delClause = deletedFiles.map(() => 'filepath = ?').join(' OR ')
						ctx.db.run(`DELETE FROM raw_documents WHERE ${delClause}`, deletedFiles)
					}
```

```sql
UPDATE selections AS s
SET field_name = s.fragment_ref
WHERE s.fragment_ref IS NOT NULL
  AND s.kind = 'fragment'
  AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.name = s.field_name)
```

```sql
WITH orphan_selections AS (
  SELECT s.id FROM selections s
  LEFT JOIN selection_refs rp ON rp.parent_id = s.id
  LEFT JOIN selection_refs rc ON rc.child_id = s.id
  WHERE rp.id IS NULL AND rc.id IS NULL
)
DELETE FROM selections WHERE id IN (SELECT id FROM orphan_selections)
```

For updates, the changed files' rows are snapshotted first so that a failed extraction can be
restored and retried on the next save (`hmr.ts:382-397`, insert-back at `hmr.ts:431-440`). A
rename is a delete plus a create arriving in the same debounce batch.

### B.7 HMR: `hotUpdate`, not `handleHotUpdate`

`packages/houdini/src/vite/hmr.ts:178-181`:

```ts
		// hotUpdate is called for 'create', 'update', and 'delete' events in Vite 8+.
		// The legacy handleHotUpdate hook is only called for 'update', so new .gql files
		// (type === 'create') would be silently ignored without this hook.
		// Async so we can read file content eagerly to determine ownership before debouncing.
		async hotUpdate(opts) {
```

That matches Vite source. `handleHMRUpdate` is called with a type
(`packages/vite/src/node/server/hmr.ts:411-415`):

```ts
export async function handleHMRUpdate(
  type: 'create' | 'delete' | 'update',
  file: string,
  server: ViteDevServer,
): Promise<void> {
```

and the new hook is preferred over the legacy one
(`packages/vite/src/node/server/hmr.ts:382`):

```ts
    const hook = plugin.hotUpdate ?? plugin.handleHotUpdate
```

`HotUpdateOptions` carries the type and a reader (`hmr.ts:90-97`):

```ts
export interface HotUpdateOptions {
  type: 'create' | 'update' | 'delete'
  file: string
  timestamp: number
  modules: Array<EnvironmentModuleNode>
  read: () => string | Promise<string>
  server: ViteDevServer
}
```

Other real behaviors in `document_hmr`:

* Suppress the default cascade for generated output (`hmr.ts:193-199`):

```ts
			// Suppress Vite's default HMR cascade for generated runtime files.
			// Houdini explicitly invalidates and reloads these after the full
			// pipeline completes — watcher-driven events fire mid-pipeline and
			// can trigger ssrLoadModule on a partially-written manifest.ts.
			if (opts.file.startsWith(`${generatedDir}/`) || opts.file === generatedDir) {
				return []
			}
```

* Ownership test for non-`.gql` files: read content, check for the marker string
  (`hmr.ts:224-249`), falling back to "does the DB have rows for this path" so that a file which
  *lost* its last document still triggers cleanup:

```ts
			// .gql files are always Houdini's domain.
			// For other files, read content now to check for $houdini — this also
			// avoids a redundant read inside the debounce callback.
			let preReadContent: string | null = null
			if (!opts.file.endsWith('.gql')) {
				try {
					preReadContent = await opts.read()
				} catch {
					return
				}
				if (!preReadContent.includes('$houdini')) {
```

* 50 ms debounce batching plus a pipeline lock (`hmr.ts:24`, `hmr.ts:278`):
  `const debounceHmr = createDebounceHmr(50) // 50ms debounce window` and
  `await batchCompiler.pipeline_lock(async () => {`.
* Self-write suppression, because Vite 8 fires the hook twice per change
  (`hmr.ts:31-36`):

```ts
	// Tracks files we re-wrote via writeFileSync so we can skip the resulting
	// hotUpdate events. Uses timestamps instead of a Set because Vite 8 fires
	// hotUpdate twice per change (once per environment: client + ssr), so a
	// one-shot Set entry would be consumed by the first call and the second
	// would slip through causing an infinite loop.
	const ownWrites = new Map<string, number>() // filepath → Date.now() of write
```

* After the pipeline, targeted invalidation and client push (`hmr.ts:58-108`):

```ts
	function flushClientUpdates(server: HmrContext['server'], updated_modules: string[]) {
		const seenUrls = new Set<string>()
		const artifactDir = `${generatedDir}/artifacts/`
		// document name -> module url; keyed so multiple module-graph nodes for the same
		// artifact don't produce duplicate refreshes
		const changed_artifacts = new Map<string, string>()
		const updates = updated_modules.flatMap((module_path) => {
			// GenerateDocuments returns '$houdini/...' import aliases; resolve them
			// to absolute paths so Vite's module graph lookups work.
			const resolvedPath = module_path.startsWith('$houdini/')
				? module_path.replace('$houdini', generatedDir)
				: module_path
			const mods = [...(server.moduleGraph.getModulesByFile(resolvedPath) ?? [])]
			return mods.flatMap((mod) => {
				if (seenUrls.has(mod.url)) return []
				seenUrls.add(mod.url)
				server.moduleGraph.invalidateModule(mod)
```

* A custom websocket event for artifacts that live in client-side caches and cannot be reached by
  a module swap (`hmr.ts:96-107`):

```ts
		if (changed_artifacts.size > 0) {
			server.ws.send({
				type: 'custom',
				event: 'houdini:artifact-update',
```

* `.gql` changes are removed from the module list so Tailwind-style content scanners do not
  trigger a full reload that races the pipeline (`hmr.ts:256-266`).
* Full codegen runs in `configureServer` for dev (`hmr.ts:162-175`) and in `buildStart` when not
  in dev mode (`packages/houdini/src/vite/houdini.ts:98-138`), with an `HOUDINI_SKIP_GENERATE`
  escape hatch and an `alreadyBuilt` guard. Worker builds skip the DB and codegen entirely
  (`houdini.ts:30-36`).

---

## C. Vite plugin structure and HMR

### C.1 Recommended shape: two plugins from one factory

```
vite.config.ts
  plugins: [ graphqlVue(), vue() ]
                │
                ├── plugin 1 "vite:graphql-vue:transform"  enforce: 'pre'
                │     transform(code, id)  →  rewrite tags in .vue / .ts / .tsx
                │     this.addWatchFile(artifactPath) for each document
                │
                └── plugin 2 "vite:graphql-vue"            (normal order)
                      config()          → inject aliases, write generated tsconfig
                      buildStart()      → full codegen (build mode)
                      configureServer() → full codegen (dev), own watcher wiring
                      hotUpdate()       → incremental re-extract + invalidate + ws push
                      resolveId/load    → optional virtual modules
```

Houdini ships exactly this split (`houdini/src/vite/index.ts:33-60` returning `houdini`,
`watch_local_schema`, `document_hmr`, plus the framework's separate `enforce: 'pre'` transform
plugin). `vite-plugin-graphql-codegen` ships the codegen half as an independent plugin and is the
best model for the "run codegen inside the Vite watcher" half. It deliberately disables codegen's
own watcher (`src/index.ts:150-157`):

```ts
    const currentConfig = codegenContext.getConfig();
    await generate({
      ...currentConfig,
      ...configOverride,
      ...overrideConfig,
      // Vite handles file watching
      watch: false,
    });
```

and listens to the Vite watcher directly (`src/index.ts:214-288`), skipping its own outputs to
avoid a feedback loop (`src/index.ts:264-271`):

```ts
        server.watcher.on("add", async (filePath) => {
          log(`File added: ${filePath}`);

          if (isGeneratedFile(filePath, codegenContext)) {
            log("File is a generated output file, skipping");
            return;
          }
```

with (`src/utils/fileMatchers.ts:11-18`):

```ts
export function isGeneratedFile(filePath: string, context: CodegenContext) {
  const generatesPaths = getGeneratesPaths(context);

  const normalizedFilePath = normalizePath(filePath);

  return generatesPaths.some((path) => normalizedFilePath.includes(path));
}
```

`vite-plugin-graphql-codegen` does **not** use `hotUpdate` at all; it hooks `server.watcher` and
runs whole-program codegen. That is simpler but has no incremental path and no way to suppress
Vite's default cascade. Houdini's `hotUpdate` approach is the better model for us.

### C.2 A single plugin vs plugin + CLI

Recommendation: **one runtime package exporting one Vite plugin factory, plus one CLI binary
sharing the same core.** The Vite plugin must be able to generate on its own (dev server start and
build), but CI typecheck needs to produce the same artifacts without booting Vite. gql.tada reaches
the same conclusion: the editor plugin and the CLI share `packages/cli-utils` and the same
`outputIntrospectionFile` renderer, and CI runs `gql-tada generate output` with no editor and no
Vite (docs `website/get-started/workflows.md:310-311`).

### C.3 Virtual modules: the `\0` convention

Vite's own documented recipe (`docs/guide/api-plugin.md:109-134`) `[DOCS]`:

```js
export default function myPlugin() {
  const virtualModuleId = 'virtual:my-module'
  const resolvedVirtualModuleId = '\0' + virtualModuleId

  return {
    name: 'my-plugin', // required, will show up in warnings and errors
    resolveId: {
      filter: { id: exactRegex(virtualModuleId) },
      handler() {
        return resolvedVirtualModuleId
      },
    },
    load: {
      filter: { id: exactRegex(resolvedVirtualModuleId) },
      handler() {
        return `export const msg = "from virtual module"`
      },
    },
  }
}
```

`unplugin-vue-router` uses the same prefix, with a historical note
(`src/core/moduleConstants.ts:12-16`):

```ts
// we used to have `/__` because HMR didn't work with `\0` virtual modules
// but it seems to work now, so switching to the official Vite virtual module prefix
export const VIRTUAL_PREFIX = '\0'
```

and maps a user-facing specifier to the virtual id in `resolveId`, then serves it in `load`
(`src/index.ts:71-84` and `95-131`).

**However: `this.emitFile` does not work in the dev server.** In Vite's dev `pluginContainer`,
`emitFile` is a warned no-op (`packages/vite/src/node/server/pluginContainer.ts:881-884`):

```ts
  emitFile(_assetOrFile: EmittedFile): string {
    this._warnIncompatibleMethod(`emitFile`)
    return ''
  }
```

So artifact modules must be **real files on disk** (Houdini writes `.houdini/artifacts/*.js`;
gql.tada writes `graphql-env.d.ts`) or served through `resolveId`/`load` with `\0` ids. Writing to
disk is what makes the TypeScript story (section D) work at all, since `tsc` cannot see virtual
modules. Use virtual modules only for things that never need types on disk, e.g. a dev-only
manifest.

Also note the naming constraint for the `\0` + query string combination: ids like
`/abs/Foo.vue?vue&type=script` are plugin-vue's; do not collide. Use a distinct namespace, and
remember `.vue` sub-requests are separate module graph nodes.

### C.4 `this.addWatchFile` semantics

`addWatchFile` during a transform records the file as an "added import" of that module
(`pluginContainer.ts:867-868`, `1059-1066`):

```ts
  addWatchFile(id: string): void {
    this._container.watchFiles.add(id)
  }
```

```ts
  override addWatchFile(id: string): void {
    if (!this._addedImports) {
      this._addedImports = new Set()
    }
    this._addedImports.add(id)
    super.addWatchFile(id)
  }
```

which is stored per module node (`pluginContainer.ts:211-219`) and read by import analysis. Houdini
wires this through `find_graphql`'s `dependency` callback so each generated artifact becomes a
watched dependency of the source module (section B.5). Use this for the schema file and for the
generated artifact files.

Caveat: in the build (`rollup`/`rolldown`) pipeline `addWatchFile` files become watched inputs, so
generated artifacts under a gitignored dir can cause a rebuild loop if they are regenerated with
different content each run. Houdini's `ownWrites` map and `isGeneratedFile` guard exist for exactly
this. Also configure `server.watch.ignored` for temp files
(`houdini/src/vite/houdini.ts:88-93`):

```ts
					watch: {
						...userConfig.server?.watch,
						ignored: ['**/*.houdini_tmp'].concat(
							(userConfig.server?.watch?.ignored as string[]) || []
						),
					},
```

### C.5 `hotUpdate` contract

From Vite's plugin type (`packages/vite/src/node/plugin.ts:106-122`):

```ts
  /**
   * - The hook can return a filtered list of modules to narrow down the update.
   *   e.g. for a Vue SFC, we can narrow down the part to update by comparing
   *   the descriptors.
   *
   * - The hook can also return an empty array and then perform custom updates
   *   by sending a custom hmr payload via environment.hot.send().
   *
   * - If the hook doesn't return a value, the hmr update will be performed as
   *   normal.
   */
  hotUpdate?: ObjectHook<
    (
      this: MinimalPluginContext & { environment: DevEnvironment },
      options: HotUpdateOptions,
    ) => ...
```

The hook runs once per environment, client first then the rest
(`server/hmr.ts:517-540`, `607-615`). This is why Houdini keeps two calls in mind and uses
timestamps rather than a consumed-once Set (`hmr.ts:31-36`, quoted in B.7).

Recommended `hotUpdate` behavior for our plugin:

1. `if (!isOwnedByUs(file)) return` — never touch files we do not own.
2. If the file is inside the generated dir, `return []` to suppress Vite's default cascade and
   drive invalidation ourselves after codegen completes.
3. Debounce (~50 ms) and batch, with a lock so two batches cannot interleave.
4. On `type === 'delete'`, remove that file's documents from the document store before re-running
   extraction, then run the same "prune dangling references" pass you would run for an update.
5. Re-extract only the changed files, then re-run artifact generation for every document that
   transitively depends on the changed ones (fragments spread by other documents are the reason
   this is a graph walk, not a per-file operation).
6. `server.moduleGraph.invalidateModule(mod)` for every changed artifact module, then
   `server.ws.send({ type: 'update', updates: [{ type: 'js-update', path, acceptedPath, timestamp }] })`.
7. If any client-side cache holds the artifact objects, send a `custom` event too. Houdini has to
   (`houdini/src/vite/hmr.ts:50-57`):

```ts
	// Push regenerated modules to the connected client. The js-update messages let vite
	// swap any module that something accepts (e.g. a component importing a fragment
	// artifact). Query artifacts need more: the router loads them via dynamic import and
	// holds them (and the DocumentStores built from them) in caches keyed by document
	// name, so no module update can reach them — without the custom event the client
	// keeps rendering the old document from its cache.
```

8. Guard against your own writes so a codegen-then-write step does not retrigger the pipeline.
9. Read the file inside the hook via `opts.read()` for the ownership check, but be aware that
   content read at debounce time can be stale if the user saved twice; Houdini re-reads from disk
   inside the batch callback for this reason (`houdini/src/vite/hmr.ts:307-317`).

For the transform plugin, the HMR story is mostly free: because we rewrite source text during
`transform`, Vite's normal module invalidation for the `.vue` file re-runs our transform. The
codegen plugin only needs to guarantee that the artifact file a rewritten import points at exists
before the reload happens. Houdini's answer to that is the pipeline lock plus pushing updates only
*after* codegen finishes.

---

## D. Zero-config TypeScript: four options

### D.1 The four mechanisms, exactly

**(a) Generated files on disk + `tsc --watch` / `vue-tsc --noEmit`.**

Houdini's variant is fully self-configuring. The Vite plugin writes a tsconfig **into the generated
directory** (`packages/houdini-react/package/vite/index.ts:20-60`):

```ts
// Matches GenerateTsConfig in packages/houdini-react/plugin/runtime.go — keep in sync.
const REACT_TSCONFIG_STUB = `{
    "compilerOptions": {
        "baseUrl": ".",
        "paths": {
            "$houdini": ["."],
            "$houdini/*": ["./*"],
            "~": ["../src"],
            "~/*": ["../src/*"]
        },
        "rootDirs": ["..", "./types"],
        ...
    "include": [
        "ambient.d.ts",
        "./types/**/$types.d.ts",
        "../vite.config.ts",
        "../src/**/*.ts",
        "../src/**/*.tsx",
```

written on `config()` (`index.ts:95-101`):

```ts
			try {
				mkdirSync(runtimeDir, { recursive: true })
				const tsconfigPath = path.join(runtimeDir, 'tsconfig.json')
				if (!existsSync(tsconfigPath)) {
					writeFileSync(tsconfigPath, REACT_TSCONFIG_STUB)
				}
			} catch {}
```

and the user's tsconfig is a one-liner that extends it (`e2e/react/tsconfig.json`):

```json
{
    "extends": "./.houdini/tsconfig.json",
    "compilerOptions": {
        "ignoreDeprecations": "6.0"
    }
}
```

Types are routed into the source tree with `rootDirs`, so a `./$types` import next to a route file
resolves to the generated declaration
(`packages/houdini-react/plugin/generate.go:875-878`):

```go
// GenerateTypeRoots generates a $types.d.ts file per route directory into the
// .houdini/types/ tree. TypeScript's rootDirs setting (configured in GenerateTsConfig)
// merges .houdini/types/ with the project root, so imports like `./$types` in route
// files resolve to the generated declarations without polluting src/.
```

The Svelte side uses the same `rootDirs` idea in the app tsconfig
(`e2e/kit/tsconfig.json:12`): `"rootDirs": [".", "./.svelte-kit/types", "./.houdini/types"]`.

graphql-codegen's client preset is the plain version of (a): it emits ordinary `.ts` under
`src/gql/` and typing is literal-string overload resolution against generated types
(`packages/plugins/typescript/gql-tag-operations/src/index.ts:212-237`):

```ts
const returnType = mode === 'lookup' ? `(typeof documents)[${JSON.stringify(originalString)}]` : `typeof import('./graphql${importExtension}').${operations[0].initialName}`;
lines.add(`export function ${gqlTagName}(source: ${JSON.stringify(originalString)}): ${returnType};\n`);
```

with the deliberate comment at lines 220-221:

```ts
// We intentionally don't use a <T extends keyof typeof documents> generic, because TS would print very long gql function signatures (duplicating the source).
```

Overload tables do not scale to thousands of documents (each overload is a signature TS must
enumerate), which is a reason to prefer a mapped-type/keyed lookup or a per-document module import
over the codegen preset's approach in a new client.

**(b) TS language service plugin + virtual files.**

This is **not** what gql.tada does. Verified from source: gql.tada's plugin entry is a one-line
re-export (`gql-tada/src/ts-plugin/index.ts:1`):

```ts
export { default } from '@0no-co/graphqlsp';
```

and the real implementation never patches `createProgram`, `getExternalFiles`, `resolveModuleName`
or `getScriptSnapshot`. Grepping `graphqlsp/packages/graphqlsp/src` and `vscode-graphqlsp/src` for
those names returns nothing. It stores the ts module in a module-scoped binding
(`graphqlsp/src/ts/index.js:1-4`):

```js
export var ts; export function init(modules) { ts = modules.typescript; }
```

and wraps the `LanguageService` with a proxy (`graphqlsp/src/index.ts:33-50`) that overrides only
diagnostics, completions, code fixes, definitions, references, rename and quick info. There are no
virtual files. Schema types arrive by **declaration merging from an on-disk file**
(`gql-tada/packages/internal/src/introspection/output.ts:55-100`):

```ts
export type introspection = {...}
declare module 'gql.tada' { interface setupSchema { introspection: introspection } }
```

written by `saveTadaIntrospection` (`graphqlsp/src/graphql/getSchema.ts:90-132`) with a
skip-if-identical swap write (`getSchema.ts:56-85`):

```ts
    if (existing?.equals(Buffer.from(contents))) return;
```

So gql.tada is really "(a) + an editor plugin", not "(b)". A genuine virtual-file TS plugin
(`getExternalFiles` / `resolveModuleNames` patching) is what `@vue/language-core` does for `.vue`
files, and `@0no-co/gql.tada`'s own CLI uses an in-memory host for the same purpose
(`cli-utils/src/ts/factory.ts:171-188` `addVirtualFiles()`, plus
`packages/vue-support/src/index.ts:104-130` building `VueVirtualCode`). The editor plugin has no
Vue handling at all, which is a direct warning for a Vue port: **the CLI path must re-implement
`.vue` script extraction itself.**

**(c) Type-level parsing with no generation at all.**

gql.tada's no-plugin mode is not a separate mode, it is an unmerged interface
(`gql-tada/src/api.ts:640`, `251-256`): with no `declare module 'gql.tada' { interface setupSchema }`,
`Setup['introspection']` resolves to `never` via `matchOr` (`src/utils.ts:4-8`). The type-level
parser still tokenizes (`src/parser.ts:405-410`) but every selection, result and variable type
collapses. Runtime is unaffected. So (c) buys zero schema awareness, and is not viable for a client
whose whole value proposition is typed results.

**(d) Vite plugin only + `vite-plugin-checker` / `vue-tsc` integration.**

`vite-plugin-checker` 0.14.5 is a "Vite plugin that runs TypeScript type checker on a separate
process" with an optional peer on `vue-tsc ~2.2.10 || ^3.0.0` (npm registry metadata). This gives
in-editor overlay errors from the running dev server, but it is a developer convenience, not a
type-visibility mechanism: the checker still reads whatever `tsconfig.json` and whatever `.d.ts`
files exist on disk. It does not make types resolve and cannot replace codegen-before-typecheck.

### D.2 The decisive constraint: WHAT `vue-tsc` actually loads

`vue-tsc` is a `tsc` wrapper (`language-tools/packages/tsc/index.ts`):

```ts
import { runTsc } from '@volar/typescript/lib/quickstart/runTsc';
...
runTsc(resolveTscPath(tscPath), [...runExtensions], (ts, options) => { ... })
```

Its only project-config read is `vueCompilerOptions` (index.ts L16-21). It does **not** read
`compilerOptions.plugins`. TypeScript's own reference defines `plugins` as "List of language
service plugins to run inside the editor", and `@vue/typescript-plugin`'s README describes itself
as "A TypeScript language service plugin that enables `tsserver` to understand `.vue` files".
(`vueCompilerOptions.plugins` is a different, `@vue/language-core`-level list.)

Therefore: **any editor-plugin-only mechanism is invisible to `vue-tsc --noEmit` and to `pnpm
typecheck` in CI.** That eliminates (b) and (d) as the primary answer regardless of how elegant
they are.

Second constraint: generated `.d.ts` files are only visible to `tsc` if they are reachable from
`include` or imported. That is why Houdini generates the tsconfig *including* the generated paths
and has the user project `extends` it, rather than asking the user to add globs.

### D.3 Comparison

| | Mechanism | Editor DX | `vue-tsc` / CI | User config | Cost | Failure mode |
|---|---|---|---|---|---|---|
| (a) on-disk + `tsc --watch` | Emit `.js` + `.d.ts` into `.graphql/`; plugin writes `tsconfig.json` there; app tsconfig `extends` it; `paths` + `rootDirs` wire aliases | Yes, via TS server reading real files | Works, no extra tooling | One `extends` line (or fully generated) | Requires codegen to have run; watch process or Vite dev must be up | Stale artifacts if codegen did not run before typecheck (section E) |
| (b) TS LS plugin + virtual files | Patch `getExternalFiles`/`resolveModuleNames` in a tsserver plugin; serve documents and schema from memory | Best (no disk, instant on edit) | **Does not work** — `vue-tsc` ignores `compilerOptions.plugins` | `plugins` entry + a separate CLI for CI anyway | High: tsserver API surface, version drift, must be re-implemented for the CLI path, `.vue` extraction duplicated | Silent divergence between editor view and CI view |
| (c) type-level parsing, no generation | `graphql` is a type-level parser; schema injected by declaration merging of a generated introspection type | Only if schema types exist | Works only with a committed/generated introspection type | Must ship the schema type somehow | Extreme TS compute; no persisted artifacts, no validation, no persisted queries | Every consumer pays parse cost; no schema at all without (a)'s file |
| (d) Vite plugin + checker | `vite-plugin-checker` runs `vue-tsc` in a worker and shows an overlay | Good overlay in dev | Does not apply (CI still needs codegen first) | Plugin entry + tsconfig | Extra process, duplicate typecheck work | Gives false confidence: types resolve or not independently of the checker |

### D.4 Recommendation

**Take (a), with the generator being the Vite plugin itself, plus the generated-tsconfig trick, and
optionally add a language-service plugin later purely for editor latency.**

Concretely:

1. Codegen writes real files under `<generatedDir>` (default `.graphql/`): one artifact module per
   document (`artifacts/<Name>.js` + `<Name>.d.ts`), a runtime entry, and a `tsconfig.json`.
2. The generated `tsconfig.json` carries `paths` for the runtime alias plus `rootDirs`, and its
   `include` lists the generated declarations and the app sources. The app's tsconfig is
   `{"extends": "./.graphql/tsconfig.json"}`. Nothing else is required from the user.
3. The Vite plugin writes those files during `configureServer` and `buildStart`, so `vite dev` and
   `vite build` need no separate codegen step.
4. The same core is exposed as a CLI (`graphql-vue generate`) for CI and for `moon run
   app:typecheck` to depend on (section E).
5. Do not build a tsserver plugin in v1. It cannot help `vue-tsc`, and it forces a second
   extraction implementation for `.vue` (which is exactly the trap `@gql.tada/vue-support` exists
   to work around).

If editor latency later becomes a problem, add a language service plugin as a *supplement* that
merges schema types and reports diagnostics, while keeping the on-disk artifacts authoritative.
That is gql.tada's actual architecture and it avoids the divergence problem.

---

## E. pnpm workspace / `vue-tsc` / moon / CI integration

### E.1 The three alias surfaces

A bare specifier such as `$graphql` (or `$houdini` by convention) must resolve in three places:

1. **Vite build and dev.** The plugin injects it in `config()`, exactly as Houdini does
   (`packages/houdini/src/vite/houdini.ts:58-80`):

```ts
			// add the necessary values for the houdini imports to resolve
			// In vite 8 the aliases can be an object or an array of objects,
			// so we'll have to add our own aliases accordingly
			const houdiniAliases = {
				$houdini: runtimeDir,
				'$houdini/*': path.join(runtimeDir, '*'),
				'~': path.join(ctx.config.root_dir, 'src'),
				'~/*': path.join(ctx.config.root_dir, 'src', '*'),
			}

			return {
				resolve: {
					...userConfig.resolve,
					alias: Array.isArray(userConfig.resolve?.alias)
						? [
								...userConfig.resolve.alias,
								...Object.entries(houdiniAliases).map(([find, replacement]) => ({
									find,
									replacement,
								})),
							]
						: { ...userConfig.resolve?.alias, ...houdiniAliases },
				},
```

Note the explicit handling of both object-form and array-form `resolve.alias`; support both or you
will break consumers who use the array form.

2. **TypeScript resolution.** Declared as `paths` in the **generated** tsconfig, so the user never
   edits it. Houdini puts `"$houdini": ["."]` and `"$houdini/*": ["./*"]` in
   `.houdini/tsconfig.json` (see D.1) and the app extends it.

3. **Generated-code-internal imports.** Generated modules import each other and the runtime. Use
   the same alias so that `tsc` and Vite agree. Houdini's Go generator literally rewrites output
   paths to `$houdini/...` (section B.6).

Do not use `vite-tsconfig-paths` as the only mechanism: its README requires `allowJs: true` for
`.vue` importers (or `loose: true`), and v7 does not support dot-prefixed aliases. Letting the
plugin inject `resolve.alias` is less error-prone and is what Houdini, unplugin-vue-router and
gql.tada all do.

### E.2 `vue-tsc` specifics for this setup

* `vue-tsc` will resolve `.vue` imports without any `declare module '*.vue'` shim; no shim exists
  anywhere in `vuejs/language-tools`. A wildcard shim is only needed by plain `tsc`. Since we
  cannot rely on `vue-tsc` being the only checker, mark `.vue` imports as handled by
  `vue-tsc` and do not add a wildcard shim, because a wildcard shim would make `.vue` imports
  resolve to `any` under plain `tsc` and mask real errors. `[UNVERIFIED: whether a wildcard shim
  loses to vue-tsc's own resolution in a mixed setup; not stated in the repo.]`
* Generated `.d.ts` must be reachable from `include`. For artifacts imported by alias
  (`$graphql/artifacts/X`), declare the module in a generated ambient file and list it in the
  generated tsconfig's `include`, which Houdini does with `"ambient.d.ts"` and
  `"./types/**/$types.d.ts"`.
* Run `vue-tsc --noEmit`, not `tsc --noEmit`, as the workspace typecheck command.

### E.3 gitignore

Houdini ignores the generated dir: root `.gitignore` contains `$houdini`, `e2e/kit/.gitignore` and
`e2e/react/.gitignore` contain `.houdini`, and the docs state the recommendation explicitly
(`docs/svelte/02-setup/01-project-setup.mdx:77-79`): *"we recommend adding the `.houdini` directory
to the list of ignored files, as it will only contain generated content"*.

gql.tada goes the other way: `examples/*/src/graphql-env.d.ts` are tracked in git, and the docs say
(`website/get-started/workflows.md`): *"Without the typings file, GraphQL types can't be inferred
and you'll get errors when running type checks, for example with the `tsc` command. Committing the
output file to your repository has the advantage that you'll always be in a state to run type
checks."*

Recommendation: **gitignore `.graphql/` but do not rely on it being absent for typecheck.** The
moon ordering below plus a committed schema makes CI correct without committing artifacts. If you
want the gql.tada property that a fresh clone can typecheck immediately, commit only the
introspection-derived `.d.ts` (schema types), not per-document artifacts.

### E.4 moon task ordering

Verified from `moonrepo/moon` v2 docs and Rust source at
`4185f8f2b3ac6523bfc36325a8993f8340fff1fc`.

Same-project dependency syntax (`website/docs/config/project.mdx` L743-756):

```yaml
tasks:
  build:
    command: 'webpack'
    deps:
      - 'apiClients:build'
      - 'designSystem:build'
      # A task within the current project
      - 'codegen'
```

`website/docs/concepts/target.mdx` L131-146: the `~` scope, or omitting `~:`, expands to the
current project, so `deps: ['~:codegen']` is the explicit form. Workspace-wide injection uses
`implicitDeps` (`website/docs/config/tasks.mdx` L84-95), e.g. moon's own
`.moon/tasks/node.yml` has `implicitDeps: - '^:build'`. The object form
`{target, args, env, optional, cacheStrategy}` is in `website/static/schemas/v2/tasks.json`; use
`optional: true` where a project has no `codegen` task, because *"By default, all dependencies are
required to exist"*.

Caching (`website/docs/config/project.mdx` L1072, `website/docs/concepts/cache.mdx`): moon tars a
task's `outputs` into `.moon/cache/outputs` and, on a cache hit, *"trigger[s] a mechanism known as
hydration, where we efficiently unpack an existing tarball archive into a task's outputs."*
`cacheStrategy` defaults to `hash` when the dependency declares outputs, and `outputs` means *"the
current task is only invalidated when the dependency's outputs change"*. Warning at L1132: on
hydration *"all files not matching the glob will be **deleted**."*

Failure semantics (`website/docs/commands/run.mdx` L37): *"The default behavior for `moon run` is
to 'fail fast', meaning that any failed task will immediately abort execution of the entire action
graph. Use `moon exec --on-failure continue` for alternative behavior."* `moon run` pre-fills
`--on-failure=bail --upstream=deep`, which is what we want: a failed codegen must stop typecheck.

moon has **no first-class codegen concept**; `docs/guides/codegen.mdx` is the `moon generate`
template scaffolder. GraphQL codegen is an ordinary task.

**The critical hashing gotcha.** moon does not auto-wire a dependency's outputs into a dependent's
`inputs`; downstream inputs come from project-relative globs. With the default
`hasher.walkStrategy: 'vcs'`, moon lists project files with
`git ls-files --full-name --cached --modified --others --exclude-standard`
(`crates/vcs/src/git/tree.rs` L234-249), so **a gitignored generated directory is invisible to glob
inputs**. Literal paths in `inputs` are inserted unconditionally and hashed even when ignored
(`crates/task-hasher/src/task_hasher.rs` L98-102, `crates/app-context/src/app_context.rs` L52).
Moon also excludes a task's own outputs from its own inputs (`task_hasher.rs` L181-190). The escape
hatch is `hasher.walkStrategy: 'glob'` (`website/docs/config/workspace.mdx` L573-583).
`[UNVERIFIED: whether the glob walk strategy honors .gitignore; the glob walker source showed no
ignore handling.]`

### E.5 Concrete recommendation for this workspace

The workspace at `/home/heb/GitHub/houdini-vue` already has the pieces this needs, so the change is
small. Current state (read from disk):

* `.moon/workspace.yml` already sets `hasher.walkStrategy: 'glob'`, which sidesteps the
  VCS/gitignore blindspot above. Keep it; the default `'vcs'` would have made a gitignored
  generated dir invisible to glob inputs.
* `.moon/tasks/all.yml` defines `fileGroups` (`sources`, `tests`, `configs`), `implicitInputs:
  ['package.json']`, and the `build` / `typecheck` / `test` / `lint` / `format` tasks. Projects are
  `packages/*` and `apps/*`.
* `.moon/tasks/application.yml` is inherited by `layer: 'application'` and already overrides
  `typecheck` to `command: 'vue-tsc'` with the comment *"Applications contain `.vue` single file
  components, so type checking must go through vue-tsc instead of plain tsc."* `apps/pokedex` is the
  only application today and declares `layer: 'application'`.
* `.gitignore` has no entry for a generated GraphQL directory yet.

**Codegen belongs per application**, not in a shared package. Documents and the schema are
app-scoped (each app has its own documents and endpoint), and a workspace-global codegen task would
have to know which app to run for. Model it as an ordinary project task in the app and wire the
dependency through the existing `application.yml` layer so every future app inherits it.

`apps/pokedex/moon.yml`:

```yaml
$schema: 'https://moonrepo.dev/schemas/project.json'

layer: 'application'
language: 'typescript'
stack: 'frontend'
tags: ['typescript', 'application', 'vue']

tasks:
  codegen:
    # `@houdini-vue/cli` declares no `bin` yet; add one (e.g. `"bin": {"houdini-vue": "./bin.js"}`)
    # so moon can invoke it by name, or use `pnpm --filter @houdini-vue/cli exec` as the command.
    command: 'houdini-vue'
    args: ['generate']
    inputs:
      - '@group(sources)'
      - 'vite.config.ts'
      - 'schema.graphql'
      # literal path: hashed even if the generated dir is gitignored
      - '.graphql/**/*'
    outputs:
      # must cover the WHOLE generated tree, including tsconfig.json
      - '.graphql/**'

  test:
    args: ['--project', 'pokedex', '--coverage.reportsDirectory=coverage/pokedex']
```

`.moon/tasks/application.yml`, adding the ordering to the tasks the layer already configures:

```yaml
inheritedBy:
  layers:
    - 'application'

tasks:
  typecheck:
    command: 'vue-tsc'
    # codegen must complete before vue-tsc reads the generated .d.ts
    deps:
      - '~:codegen'
    inputs:
      - '@group(sources)'
      - '@group(configs)'
      - '/tsconfig.base.json'
      - '.graphql/**/*'

  build:
    command: 'vite'
    args:
      - 'build'
    deps:
      - '^:build'
      - '~:codegen'
    inputs:
      - 'index.html'
      - 'vite.config.ts'
      - '.graphql/**/*'
    outputs:
      - 'dist'
    options:
      mergeArgs: 'replace'
```

Notes on why this shape:

* `deps: ['~:codegen']` is the same-project form (`~` expands to the owning project, per
  `website/docs/concepts/target.mdx` L131-146). Since `codegen` is defined on the app itself, the
  `~:` scope is correct and `optional: true` is unnecessary: every application project must have a
  `codegen` task, and it is better for moon to fail loudly if one does not.
* `mergeArgs: 'replace'` is already the established idiom in this repo (`build` inherits `tsc
  --build` from `all.yml` and replaces it with `vite build`). The `typecheck` command is likewise
  replaced inline. Watch `deps` and `inputs` merging: moon merges inherited arrays by default, so
  the `deps` above combine with anything inherited rather than replacing it.
* `implicitDeps` would be the alternative to the explicit `deps`, and it is what moon's own
  `.moon/tasks/node.yml` uses (`implicitDeps: - '^:build'`, `website/docs/config/tasks.mdx`
  L84-95). It is less obvious to a reader of the app's `moon.yml`, so prefer explicit `deps` for a
  two-task edge.
* The `codegen` task's `outputs` must be the whole generated tree. moon's hydration *"deletes files
  not matching the glob"* (`website/docs/config/project.mdx` L1132), so `outputs: ['.graphql/artifacts']`
  would delete the generated `tsconfig.json` and any ambient `.d.ts` on every cache hit.
* `codegen` declares `.graphql/**/*` as an **input** as well as an output. moon excludes a task's own
  outputs from its own inputs (`crates/task-hasher/src/task_hasher.rs` L181-190), so this is a no-op
  for `codegen` itself but is required on `typecheck` and `build` so that a codegen change
  invalidates them.
* With `cacheStrategy` left at its default (`hash` when the dependency declares outputs), `typecheck`
  and `build` are invalidated by codegen output changes, which is the behavior we want.

CI ordering is then a single command, and moon's fail-fast default (`website/docs/commands/run.mdx`
L37: *"any failed task will immediately abort execution of the entire action graph"*) guarantees a
broken schema or an invalid document stops before `vue-tsc` runs:

```
moon run pokedex:typecheck
moon run pokedex:build

# equivalent, and useful when debugging the codegen step alone:
moon run pokedex:codegen pokedex:typecheck
```

Add to `.gitignore`:

```
# generated GraphQL artifacts
.graphql/
```

If a fresh clone must be able to typecheck without running codegen, commit only the schema-derived
ambient `.d.ts` (not the per-document artifacts) and list that one file rather than the whole
directory. The moon `inputs` above already tolerate either choice because the literal
`.graphql/**/*` path is hashed regardless of ignore status.

**Also keep `vue-tsc` running from the app's own tsconfig.** The generated `.graphql/tsconfig.json`
is `extends`-ed by `apps/pokedex/tsconfig.json` (section D.1), so `vue-tsc` invoked by the
`typecheck` task picks up the generated `paths` and `include` without any extra arguments. If the
app tsconfig is generated by a scaffold instead of hand-written, generate the `extends` clause too.

---

## F. Risks

1. **Public API shape: tagged template vs call.** Modern Houdini extracts `graphql(\`...\`)` **calls**
   with a regex (`processFile.go:180`) and only handles the tagged form on the rewrite side via
   Babel (`walk.ts:71-75`). The regex extractor is provably offset-exact and cheap, but it matches
   inside plain string literals, which Houdini's own corpus asserts as intended
   (`testdata/extract-parity/corpus.txt`). For a new client, decide the surface syntax first. If
   you accept `graphql\`...\``, use Babel for extraction and treat the regex path as a `.gql`-file
   special case. Do not ship both extractors with different semantics; Houdini needs a golden-file
   parity test (`extract_parity_test.go`) to keep its Go and TS extractors aligned, which is
   evidence that divergence is a real recurring bug.

2. **plugin-vue HMR compares RAW source, our transform sees rewritten source.** `hmrCache` is built
   from disk (`descriptorCache.ts:19-23`, `main.ts:47-62`) while the main `cache` is built from
   post-transform code. `handleHotUpdate` even calls `resolveScript(descriptor, ...)` on the raw
   descriptor (`handleHotUpdate.ts:52`). Never feed our transformed descriptor into plugin-vue's
   cache; never assume `descriptor` in plugin-vue equals what our transform emitted.

3. **Vite 8 fires `hotUpdate` twice per change** (client and SSR environments), which Houdini
   documents at `hmr.ts:31-36`. Any "already handled this file" Set is consumed by the first call
   and the second slips through into an infinite loop. Use timestamps, or check
   `this.environment.name`.

4. **Ordering fragility.** `enforce: 'pre'` beats plugin-vue only because plugin-vue has no
   `enforce`. Within the `pre` group, order is plugin array order, so the user must write
   `plugins: [graphqlVue(), vue()]`. If plugin-vue ever adds `enforce: 'pre'`, a user who writes
   the natural-looking `plugins: [vue(), graphqlVue()]` breaks. Mitigation: detect the conflict in
   `configResolved` and warn, or expose a `vue()` wrapper.

5. **Sourcemap correctness is load-bearing.** Houdini's `offset_script_sourcemap` comment records a
   real bug where only one side of the map was shifted (`transform/index.ts:70-74`). Getting this
   wrong does not fail the build; it silently misroutes template errors and stack traces. Add a
   test that maps a generated position back to a known line inside `<script setup>` of a fixture
   with leading template content.

6. **`<script src="...">` and `<script>`-only components.** `SFCBlock.src` means the block content
   was not read from this file (`parse.ts:42`), and `descriptor.scriptSetup` is `null` for
   components using only `<script>`. Both must be handled explicitly or skipped; silently
   processing an empty content string produces an empty artifact set with no error.

7. **The `pad` option mutates `block.content`** without adjusting `loc` (`parse.ts:326-328`,
   `392-405`). Never pass it.

8. **Do not use `this.emitFile` for artifacts.** It is a warned no-op in the dev server
   (`pluginContainer.ts:881-884`). Artifacts must be written to disk (which is also what makes TS
   work) or served from `load` with `\0` ids.

9. **Watch loops from generated files.** Generated output that is both written by the plugin and
   watched by Vite causes infinite rebuilds. Houdini needs `ownWrites` (`hmr.ts:31-36`),
   `server.watch.ignored` for temp files (`houdini.ts:88-93`), and
   `vite-plugin-graphql-codegen` needs `isGeneratedFile` (`src/utils/fileMatchers.ts:11-18`). Build
   this guard in from the start and add `server.watch.ignored: ['**/.graphql/**']` unless you
   deliberately want artifact edits to trigger HMR.

10. **moon + gitignored generated dir.** Default VCS-based hashing cannot see a gitignored
    directory, so glob `inputs` will not include artifacts. Use literal paths or
    `walkStrategy: 'glob'`. Also remember hydration deletes files not matched by `outputs`.

11. **Overload-table typing does not scale.** graphql-codegen's client preset emits one `gql`
    overload per document (`gql-tag-operations/src/index.ts:212-237`) and its own comment warns
    about signature length. With a normalized cache and fragment masking you will have far more
    documents than a typical codegen setup. Prefer a keyed lookup type over a linear overload set.

12. **`.vue` extraction must exist in the CLI path.** gql.tada's editor plugin has no Vue handling;
    its CLI needs `@gql.tada/vue-support` plus an in-memory host with `<file>.vue.ts` virtual files
    (`cli-utils/src/ts/factory.ts:171-188`, `vue-support/src/index.ts:104-130`). If we ever add a
    language service plugin, plan for two `.vue` extractors or factor the extraction so both use
    the same `parseSFC` + offset code.

13. **Windows paths.** Houdini normalizes to posix and guards a leading `/src/` prefix
    (`houdini-svelte/package/vite/index.ts:12-29`), and its HMR resolves `$houdini/...` aliases to
    absolute paths before module graph lookups (`hmr.ts:64-70`). Normalize in one place and use
    posix separators in generated import specifiers.

14. **`graphql` name collision.** Both Houdini walkers match tag/callee identifier name exactly
    `graphql` (`walk.ts:71`, `processFile.go:180`). Any local variable named `graphql` in user code
    (a common import name) will be picked up. This is why Houdini's plugin recognises its own
    `$houdini` import marker for HMR ownership, and why `find_graphql` has no import-resolution
    check. If we want to only match our own `graphql` export, resolve the import binding rather
    than the identifier text.

15. **`vue-tsc` cost and scope.** Generated per-document `.d.ts` inflate the program. Consider
    emitting one ambient file that re-exports artifacts rather than hundreds of declaration files,
    and verify `skipLibCheck` behavior on the generated tree.

---

## Appendix: the six-step extraction algorithm

1. **Walk.** Glob `include`/`exclude` from config over the project (default `src/**/*`), covering
   `.vue`, `.ts`, `.tsx` and standalone `.graphql`/`.gql` files.
2. **Extract offsets.** Standalone `.graphql`/`.gql` files are one document at offset 0:0. For
   `.vue`, `parse()` the SFC and take `descriptor.scriptSetup.content` with
   `descriptor.scriptSetup.loc.start.offset` as the delta into the file. For `.ts`/`.tsx`, the
   whole file is the script with offset 0.
3. **Scan.** Babel-parse the script and walk for `TaggedTemplateExpression` whose tag is the
   `graphql` identifier, `graphql(...)` calls, and `GraphQL<\`...\`>` TS property signatures. Parse
   each string with `graphql.parse` and require exactly one operation or fragment definition.
4. **Name and generate.** Name the artifact from the operation name (fragment names joined by `_`)
   and write `<generatedDir>/artifacts/<Name>.js` plus `<Name>.d.ts`, converting output paths to
   the public alias (`$graphql/...`) in the emitted imports.
5. **Rewrite.** Replace the tag node with an artifact reference (`new XStore()` / `{ artifact: X }`)
   and `ensure_imports` the artifact module. In a `.vue` this means re-emitting the whole SFC with
   the rewritten `<script setup>` spliced back at `loc.start.offset`, returning `{ code, map }`
   with the map shifted by the number of lines before the script block on **both** sides. Register
   each artifact via `this.addWatchFile`.
6. **HMR and incremental rebuild.** In `hotUpdate`, claim only owned files, return `[]` for
   generated paths, debounce ~50 ms, snapshot and delete the changed files' document rows, re-extract
   only the changed paths, prune dangling fragment references, re-run artifact generation for the
   transitive dependents, then `server.moduleGraph.invalidateModule` + `ws.send({type:'update'})`
   (plus a custom event for anything held in a client-side cache). Guard against your own writes.
