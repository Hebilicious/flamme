# Vize — Research Report

**Research date:** 2026-09-12
**Vize version examined:** 0.419.0 (all `@vizejs/*` packages are versioned in lockstep)
**Primary sources:** https://vizejs.dev, https://github.com/ubugeeei-prod/vize (cloned at `/tmp/hv-research/vize`, shallow clone, `main` @ `chore: release v0.419.0`, 2026-09-12T04:51:18Z), npm registry, and a live Vite build/dev probe at `/tmp/hv-research/probe`.

**Evidence markers used throughout:**

- **[DOC]** — documented on vizejs.dev or in repo markdown.
- **[SRC]** — observed directly in the cloned source, with `file:line`.
- **[RUN]** — verified empirically by running Vize 0.419.0 in a real Vite 7.3.6 project on Node 25.9.0.
- **[UNVERIFIED]** — could not confirm.

A note on naming, because it will bite an installer: the real project publishes as **`vize`** and **`@vizejs/*`**. There is an unrelated, much older project occupying **`@vize/*`** (`@vize/richtext-editor`, `@vize/boilerplate-*`, `@vize/cli` 0.1.12 — a React materials/boilerplate tool). `@vize/types@0.1.15` and `@vize/cgi` are part of that other project or otherwise unrelated. **[RUN]** npm registry search.

---

## A. What Is Vize

**Precise definition.** Vize (`/viːz/`, "Named after Vizier + Visor + Advisor") is a Rust-native Vue.js toolchain that replaces the JavaScript Vue compiler and a patchwork of Vue tooling with one shared Rust core: one parser and semantic model feeding SFC compilation (VDOM, Vapor, and SSR backends), linting, type checking, formatting, an LSP, and a component gallery, exposed to JavaScript through napi (Node) and wasm-bindgen (browser) bindings. **[DOC]** https://vizejs.dev/getting-started, https://vizejs.dev/architecture/overview

**Problem it solves.** Vue's toolchain is a set of independently-maintained JS tools (`@vue/compiler-sfc`, `eslint-plugin-vue`, Prettier, `vue-tsc`, Volar) that each parse the same SFC separately and disagree at the edges; Vize makes them share one parser/AST/analysis so compilation, lint rules, and type checking cannot drift, and makes the hot paths Rust-fast. **[DOC]** `README.md:30-33`, `docs/content/architecture/overview.md:78-87`. Published benchmark claims: SFC compile 52.1x vs `@vue/compiler-sfc`, lint 173.0x vs `eslint-plugin-vue`, format 50.6x vs Prettier, Vite build 2.7x vs `@vitejs/plugin-vue` **[DOC]** `README.md:130-145`.

**Target users.** Vue 3 + Vite/Nuxt app teams wanting a drop-in compiler swap and native-speed lint/format/type-check; early adopters willing to run a pre-v1 toolchain; Rust tool authors who want a Vue parser/AST as a library; framework authors (the Elixir "Volt" toolchain already builds on Vize). **[DOC]** `README.md:165-175`.

**License.** MIT. **[DOC]** `LICENSE`, `package.json` of every package.

**Maturity: experimental / "Real World Testing" phase, moving toward a v1 alpha.** The README's first content block is a warning: *"Vize is experimental and in its **Real World Testing** phase — not a completely production-ready toolchain yet. Breaking changes and behavior that diverges from Vue are expected."* **[DOC]** `README.md:22-27`. The stability page says *"Before v1 stable, any prerelease can include breaking changes"* and lists tiers. **[DOC]** https://vizejs.dev/stability

Package support tiers **[DOC]** `docs/content/stability.md:82-88`:

| Tier | Packages |
| --- | --- |
| Alpha-supported | `vize`, `@vizejs/native`, `@vizejs/vite-plugin` |
| Compatibility preview | `@vizejs/unplugin`, `@vizejs/rspack-plugin`, `@vizejs/nuxt`, `@vizejs/nuxt-lint-config`, `@vizejs/musea-nuxt` |
| Experimental | `oxlint-plugin-vize`, `@vizejs/vite-plugin-musea`, `@vizejs/musea-mcp-server`, `@vizejs/wasm` |
| Incubating | `@vizejs/fresco`, `@vizejs/fresco-native`, editor extensions |

**Version and release cadence.** `0.419.0`, published 2026-09-12T05:26Z. Cadence is extreme: GitHub Releases shows v0.415.0 → v0.419.0 all published between 2026-09-11T22:55Z and 2026-09-12T05:36Z — **five releases in under 7 hours** **[RUN]** GitHub API. Local `git log` shows release commits at 12:22, 13:51 (JST) on the same day. Note the in-repo `CHANGELOG.md` lags badly (newest entry `0.362.0`, 2026-08-22), so the changelog is not a reliable source for current versions. **[SRC]** `CHANGELOG.md:13`.

**Repo activity.** **[RUN]** GitHub API, 2026-09-12: 894 stars, 47 forks, 32 open issues, 0 open PRs, 5 watchers, repo created 2025-12-27, last push 2026-09-12T04:51:22Z, default branch `main`, not archived. 148 `##` sections in `CHANGELOG.md`. Contributor count **[UNVERIFIED]** (GitHub API rate limit hit; the project self-describes as *"a personal project by ubugeeei … maintained as a non-commercial OSS effort"* **[DOC]** `README.md:196-198`, which implies a very small maintainer set — bus factor is effectively 1).

**Maintainer.** `ubugeeei` (npm maintainer `ubuge1122@gmail.com`, username `ubugeeei`); npm profile describes him as a Vue.js team member and author of `chibivue` and `vize`. Repo lives under the `ubugeeei-prod` GitHub org (a move from `ubugeeei/vize`, which 301-redirects). **[RUN]** npm registry + GitHub API.

**Adoption signal.** **[RUN]** npm downloads, last 30 days (2026-08-12 → 2026-09-10): `@vizejs/native` 36,541; `vize` 34,739; `@vizejs/vite-plugin` 13,320. Note `@vizejs/native` and `vize` are mostly transitive pulls from the Vite plugin, so ~13k/month is the realistic direct-adoption number.

---

## B. Install + Basic Usage

**Requirements.** Node >= 22 (`engines` on every runtime package); Vite `^7.3.0 || ^8.0.0` (peer). **[SRC]** `npm/builder/vite/package.json`, `npm/native/package.json`.

**Install (README path)** **[DOC]** `README.md:51-63`:

```bash
npm i -D @vizejs/vite-plugin
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import vize from "@vizejs/vite-plugin";

export default defineConfig({
  plugins: [vize()],
});
```

That is the whole drop-in swap for `@vitejs/plugin-vue`. The docs also give a Vite+-flavoured path (`vp install -D @vizejs/vite-plugin`) and, for the CLI/shared config, `vp install -D vize`. **[DOC]** https://vizejs.dev/guide/vite-plugin

**Minimal working example, verbatim from the docs** (`docs/content/guide/vite-plugin.md`, TypeScript import resolution):

```json
{
  "compilerOptions": {
    "types": ["vite/client", "@vizejs/vite-plugin"]
  }
}
```

**Shared config** (`vize.config.ts`, read by both the CLI and the Vite plugin) **[DOC]** `docs/content/guide/vite-plugin.md`, `docs/content/guide/configuration.md`. Supported names, in priority order: `vize.config.pkl`, `.ts`, `.js`, `.mjs`, `.json`.

```ts
// vize.config.ts
import { defineConfig } from "vize";

export default defineConfig({
  compiler: {
    sourceMap: true,
    vapor: false,
    customRenderer: false,
    templateSyntax: "standard",
  },
  vite: {
    scanPatterns: ["src/**/*.vue"],
  },
});
```

**Scaffolding.** `npx vize init` (or `vpx vize init` under Vite+) is an idempotent, `--dry-run`-able initializer that wires the Vite plugin or Nuxt module, Oxlint, `vize fmt` / `vize check` scripts, and an editor recommendation. **[DOC]** `docs/content/getting-started.md`, `README.md:79-118`.

**Verified working set** **[RUN]**: Vue 3.5 + Vite 7.3.6 + `vize()` + Node 25.9.0 — `vite build` and `vite dev` both compile a `.vue` SFC successfully; the plugin logs `[vize] Pre-compiling 1 Vue files...` at `buildStart` and serves the compiled module in dev.

---

## C. Public API Surface

### C.1 `@vizejs/vite-plugin` (alpha-supported)

Default export: `vize(options?: VizeOptions): Plugin[]` — note it returns an **array of four plugins**, not one. **[SRC]** `npm/builder/vite/src/plugin/index.ts:56, 313-318`:

```ts
return [
  createVueCompatPlugin(state, options),   // @vitejs/plugin-vue API shim
  mainPlugin,                              // name: "vite-plugin-vize", enforce: "pre"
  createStylePostTransformPlugin(),        // name: "vize:style-post-transform"
  createPostTransformPlugin(state),        // name: "vize:post-transform", enforce: "post"
];
```

Named exports **[SRC]** `npm/builder/vite/src/index.ts:1-26`: `vize`, `defineConfig`, `loadConfig`, `resolveConfigExport`, `vizeConfigStore`, `VIZE_CONFIG_FILE_ENV`, `__internal_rewriteStaticAssetUrls`, `__internal`. Package exports map also publishes `./internal/config-bridge`. **[SRC]** `npm/builder/vite/package.json:29-38`.

Documented options **[DOC]** `docs/content/guide/vite-plugin.md` (table), with precedence *direct plugin options > inline `config` > `vize.config.*` > defaults*:

| Option | Where | Meaning |
| --- | --- | --- |
| `vueVersion` | plugin | `0.11`, `1`, `2`, `"legacy"` → non-invasive mode, Vize does not compile `.vue` |
| `sourceMap` | `compiler.sourceMap` / plugin | source maps naming the authored `.vue` |
| `ssr` | `compiler.ssr` / plugin | force SSR compilation |
| `vapor` | `compiler.vapor` / plugin | compile templates through the Vapor backend |
| `jsxMode` | `compiler.jsxMode` / plugin | `"vdom"` / `"vapor"` default for `.jsx`/`.tsx` |
| `customRenderer` | `compiler.customRenderer` / plugin | lowercase non-HTML tags are renderer elements |
| `customElements` | `compiler.customElements` / plugin | tag patterns compiled as custom elements (`["Tres*"]`) |
| `templateSyntax` | `compiler.templateSyntax` / plugin | `"standard"` / `"strict"` / `"quirks"` |
| `include` / `exclude` | `vite.*` / plugin | file filters (default `/\.vue$/`, `/node_modules/`) |
| `scanPatterns` / `ignorePatterns` | `vite.*` / plugin | startup pre-compilation globs |
| `configMode` / `configFile` / `config` | plugin | shared-config loading / inline config |
| `handleNodeModulesVue` | plugin | compile `node_modules` `.vue` on demand |
| `debug` | plugin | debug logs |

Additional options present in the type but not in the docs table **[SRC]** `npm/builder/vite/src/types.ts:53-248`: `inspector` (`VizeInspectorOptions`, with a real `lintPlan` callback), `features` (`VizeVueFeatures`), `script` / `template` / `style` / `compiler` (accepted for `@vitejs/plugin-vue` config parity), `customElement` (top-level matcher, `@default /\.ce\.vue$/`), `compatibility`, `mode` (`"module" | "function"`), `runtimeModuleName`, `runtimeGlobalName`, `devUrlBase`, `isProduction`, `jsxCompat` (`"native" | "babel"`), `root`, `precompileBatchSize` (`@default 128`), plus inherited `experimentals` and `experimentalInTagComments` / `experimentalPatternedTemplate` / `experimentalServerScript` **[SRC]** `npm/builder/vite/src/experimental-options.ts:14-23`.

Several typed sub-options are **inert** (declared, zero consumers in the Vite package): the whole `compiler` bag, `script.propsDestructure|hoistStatic|globalTypeFiles`, `template.transformAssetUrls|preprocessCustomRequire|preprocessOptions`, `style.inMap`, `features.propsDestructure`, and `features.componentIdGenerator`. Only `style.trim` and `template.compilerOptions.{cacheHandlers,comments,hoistStatic,prefixIdentifiers}` actually reach the compiler. **[SRC]** `npm/builder/vite/src/plugin/plugin-vue-options.ts:20-44`. Anything we rely on from the plugin-vue option surface must be verified as reaching the compiler, not merely accepted by the type.

Plugin hooks implemented **[SRC]** `npm/builder/vite/src/plugin/index.ts:159-286`: `config`, `configResolved`, `configureServer`, `buildStart`, `resolveId`, `load`, `transform`, `hotUpdate`, `shouldTransformCachedModule`, `handleHotUpdate` (deprecated shim), `generateBundle`, `closeBundle`.

**Drop-in scope limits [DOC]** `docs/content/guide/vite-plugin.md:24-32`: in scope = Vue 3 SFCs through Vite (script setup + Options API, scoped styles, CSS Modules, SSR, HMR); incubating = Vue 2/2.7; out of scope = webpack/rollup/esbuild/Rspack (use the experimental packages); **not complete = plugin-option parity with `@vitejs/plugin-vue`** — only `include`, `exclude`, `isProduction` are honoured today, tracked in issue [#3227](https://github.com/ubugeeei-prod/vize/issues/3227).

### C.2 `@vizejs/native` (alpha-supported) — the main JS API

NAPI bindings, `napi.binaryName = "vize-vitrine"`, platform binaries as optional deps, Node >= 22. **[SRC]** `npm/native/package.json`. **[RUN]** `Object.keys()` at runtime returns **84 exports**; the interface file is `npm/native/index.d.ts` (~1150 lines).

Notable exports **[RUN]** (full runtime list captured):

- **SFC / template compilation:** `compileSfc`, `compileSfcBatch`, `compileSfcBatchWithResults`, `compile`, `compileVapor`, `parseSfc`, `parseTemplate`, `compileJsx`, `compileCss`, `parseCssAst`, `printCssAst`.
- **SFC block extraction (the integration-relevant ones):** `extractSfcCustomBlocks`, `extractSfcStyleBlocks`, `extractSfcSrcInfo`, `collectSfcTemplateAssetUrls`, `hasSfcScopedStyle`, `generateSfcScopeId`, `stripSfcScopedCssComments`, `wrapSfcScopedPreprocessorStyle`, `rewriteSfcTemplateAssetReferences`.
- **Diagnostics:** `lint`, `lintPatinaSfc`, `getPatinaRules`, `typeCheck`, `typeCheckBatch`, `getTypeCheckCapabilities`, `formatSfc`, `generateDeclaration`.
- **Vite-internals (used by the plugin, effectively public):** `classifyVitePluginRequest`, `createViteVirtualId`, `fromViteVirtualId`, `normalizeViteVirtualVueModuleId`, `normalizeViteFsIdForBuild`, `splitViteIdQuery`, `resolveViteVuePath`, `resolveViteRelativeImport`, `resolveViteAliasRequest`, `isViteBareSpecifier`, `createViteBareImportBases`, `createViteBareImportCandidates`, `toViteBrowserImportPrefix`, `rewriteViteStaticAssetUrls`, `rewriteViteDynamicTemplateImports`, `rewriteViteImportMetaGlobBase`, `applyViteDefineReplacements`, `shouldApplyViteDefineInVirtualModule`, `isBuiltinViteDefine`, `detectViteHmrUpdateType`, `hasViteHmrChanges`, `generateViteHmrCode`, `chunkVitePrecompileFiles`, `diffVitePrecompileFiles`, `hasVitePrecompileFileMetadataChanged`, `normalizeVitePrecompileBatchSize`, `normalizeViteCssModuleFilename`, `normalizeViteDevMiddlewareUrl`, `resolveViteCssImports`, `scopeViteCssForPipeline`, `transformViteCssVarsForPipeline`.
- **Musea / design tokens / inspector / CLI:** `parseArt`, `artToCsf`, `generateArtCatalog`, `generateArtDoc`, `generateArtDocsBatch`, `generateArtPalette`, `generateVariants`, `buildDesignTokenMap`, `parseDesignTokensFromJson`, `parseDesignTokensFromPath`, `resolveDesignTokenReferences`, `validateDesignTokenReference`, `findDependentDesignTokens`, `flattenDesignTokenCategories`, `generateDesignTokensMarkdown`, `buildInspectorGraph`, `inspectLintPlan`, `normalizeVizeConfig`, `runCli`.

Key TypeScript types (verbatim) **[SRC]** `npm/native/index.d.ts`:

```ts
export interface CustomBlockNapi {
  blockType: string;
  content: string;
  src?: string;
  attrs: Array<SfcBlockAttributeNapi>;
  index: number;
}

export interface SfcCompileResultNapi {
  code: string;
  map?: string;
  css?: string;
  errors: Array<string>;
  warnings: Array<string>;
  templateHash?: string;
  styleHash?: string;
  scriptHash?: string;
  hasScoped: boolean;
  styles: Array<StyleBlockNapi>;
  customBlocks: Array<CustomBlockNapi>;
  macroArtifacts: Array<MacroArtifactNapi>;
}

export declare function extractSfcCustomBlocks(
  source: string,
  filename?: string | undefined | null,
): Array<CustomBlockNapi>;

export declare function compileSfc(
  source: string,
  options?: SfcCompileOptionsNapi | undefined | null,
): SfcCompileResultNapi;
```

`CompilerOptions` (`npm/native/index.d.ts:233-276`): `mode`, `prefixIdentifiers`, `hoistStatic`, `cacheHandlers`, `scopeId`, `ssr`, `sourceMap`, `filename`, `outputMode` (`"vdom" | "vapor"`), `isTs`, `customRenderer`, `customElements`, `templateSyntax`, `experimentalInTagComments`, `experimentalPatternedTemplate`, `experimentalServerScript`, `runtimeModuleName`, `runtimeGlobalName`, `scriptExt`.

`VitePluginRequestNapi` **[SRC]** `npm/native/index.d.ts:1128-1160` is the request classifier a third party can call to interpret Vite ids: `path`, `querySuffix`, `normalizedVuePath`, `strippedVirtualPath`, `isVizeVirtual`, `isVizeSsrVirtual`, `vizeVirtualPath`, `normalizedFsId`, `hasMacroQuery`, `hasDefinePageQuery`, `isMacroVirtualId`, `isVueSfcPath`, `isVueStyleQuery`, `styleLang`, `styleIndex`, `styleScoped`, `hasStyleModule`, `styleVirtualSuffix`, `boundaryKind`.

**[RUN]** direct call verification:

```
extractSfcCustomBlocks(source, "App.vue")
  → [{ blockType: "gql", content: "\nquery GetThing { thing { id name } }\n", attrs: [], index: 0 }]

compileSfc(source, { filename: "App.vue" })
  → keys: code, errors, warnings, hasScoped, styles, customBlocks, macroArtifacts,
          templateHash, scriptHash, moduleShape
  → customBlocks: [{ blockType: "gql", content: "...", index: 0 }]
  → code: render fn + setup only. NO import of the block.
```

So the block **data** is fully exposed, and the block is **not** turned into code.

One documentation/behaviour discrepancy worth knowing: the Rust source documents the NAPI option `include_custom_blocks` as *"Include parsed custom blocks. Default OFF."* (`crates/vize_vitrine/src/napi/sfc/types.rs:178-179`), but the published 0.419.0 binary returns `customBlocks` populated with the option omitted, set to `true`, **and** set to `false` alike. **[RUN]** Do not rely on the flag to suppress or enable block data.

Which extractor to use matters: **`extractSfcCustomBlocks` is the right one** for a compiler — it returns `{blockType, content, src?, attrs, index}`. The NAPI `parseSfc` returns custom blocks as `{type, content}` only, with **no `src` and no `attrs`** **[SRC]** `crates/vize_vitrine/src/napi/sfc/parse.rs:52-57`, and is typed `any` in `index.d.ts:802-805`. (The *WASM* `parseSfc` descriptor does include `attrs` **[SRC]** `npm/wasm/index.d.ts:176-180`, so the two `parseSfc` surfaces differ.) A block declared as `<gql src="./query.graphql" />` has `content: ""` and the path in `attrs`.**[SRC]** `crates/vize_atelier_sfc/src/bundler/blocks.rs:24-31, 50`.

### C.3 `@vizejs/wasm` (experimental)

Browser build of the same Rust core. **[DOC]** https://vizejs.dev/guide/wasm. Exports **[SRC]** `npm/wasm/index.d.ts:316-348`: `init(module_or_path?)`, `isInitialized()`, `compileSfc`, `parseSfc`, `compile`, `compileVapor`, `parseTemplate`, `compileJsx`, `compileCss`, `lintSfc`, `formatSfc`. `SfcDescriptor.customBlocks: Array<{ type: string; content: string; attrs: Record<string, string | true> }>` **[SRC]** `npm/wasm/index.d.ts:176-180`.

### C.4 `vize` (CLI + config, alpha-supported)

`bin: { vize, vz }`; exports `.` (the CLI/config entry), `./config`, `./schemas/vize.config.schema.json`, `./pkl/vize.pkl`. **[SRC]** `npm/cli/package.json:29-46`. Commands **[DOC]** `docs/content/guide/cli.md` and `docs/content/architecture/crates.md:66-74`: `vize build`, `fmt`, `lint`, `check`, `ready`, `init`, `inspector`, `doctor`, `lsp`. Verified: `npx vize lint src/App.vue` works standalone. **[RUN]**

Public config type: `defineConfig` from `vize`, plus JSON schema at `vize/schemas/vize.config.schema.json`. Top-level config keys **[SRC]** `npm/cli/schemas/vize.config.schema.json`: `$schema`, `name`, `basePath`, `files`, `ignores`, `extends`, `dialect`, `compiler`, `experimentals`, `vite`, `linter`, `typeChecker`, `formatter`, `languageServer`, `lsp`, `musea`, `globalTypes`, `entries`.

### C.5 Published packages (all 0.419.0 unless noted) **[RUN]** npm registry

`vize`, `@vizejs/native` (+ `@vizejs/native-{darwin-arm64,darwin-x64,linux-x64-gnu,linux-x64-musl,linux-arm64-gnu,linux-arm64-musl,win32-x64-msvc,win32-arm64-msvc}`), `@vizejs/vite-plugin`, `@vizejs/unplugin`, `@vizejs/rspack-plugin`, `@vizejs/wasm`, `@vizejs/nuxt`, `@vizejs/nuxt-lint-config`, `@vizejs/musea-nuxt`, `@vizejs/vite-plugin-musea`, `@vizejs/composable`, `@vizejs/marquette`, `@vizejs/ui`, `@vizejs/fresco`, `@vizejs/fresco-native`, `oxlint-plugin-vize`, plus `@vizejs/cli-{darwin,linux,win32}-*` at `0.0.1-alpha.108` (stale binary packages).

---

## D. Architecture

**Lanes [DOC]** https://vizejs.dev/architecture/overview, `docs/content/architecture/overview.md:44-77`:

```
.vue → Armature (parser) → Relief (AST) → Croquis (semantic analysis)
     → Atelier (compiler: DOM | Vapor | SSR | SFC) → generated JS + source maps

Croquis → Patina (lint) | Glyph (formatter) | Canon (type check) | Maestro (LSP) | Musea (gallery)
                    ↓ all surfaces funnel through
              Vitrine (napi + wasm bindings) → npm packages
```

**Crates (20+) [DOC]** `docs/content/architecture/crates.md`, `docs/content/architecture/overview.md:100-118`. Foundation: `vize_carton` (allocator/strings), `vize_relief` (AST), `vize_armature` (tokenizer/parser), `vize_croquis` (semantics/bindings/virtual TS), `vize_croquis_cf` (cross-file). Compilation: `vize_atelier_core` (shared transform lane + codegen), `_dom`, `_vapor`, `_ssr`, `_sfc` (SFC orchestration), `_jsx`. Tooling: `vize_patina` (lint), `vize_glyph` (format), `vize_canon` (type check), `vize_maestro` (LSP), `vize_musea` (gallery core), `vize_curator` (inspector, unpublished **[DOC]** `crates.md:48`), `vize_fresco` (TUI). Distribution: `vize_vitrine` (napi + wasm bridge), `vize` (CLI).

**Data flow for the Vite path [DOC]** `docs/content/guide/vite-plugin.md:200-230`: the plugin intercepts `.vue` requests and compiles via NAPI. `buildStart` discovers all `.vue` files and batch-compiles through `compileSfcBatch` (Rayon, all cores); on-demand `compileFile` for anything not cached; per-file HMR with style-only fast path; production CSS merged into `assets/vize-components.css`. **[SRC]** `npm/builder/vite/src/plugin/index.ts:225-236` (buildStart → `compileAll`), `npm/builder/vite/src/plugin/precompile-cache-store.ts` (disk-persisted precompile cache; **[RUN]** a second build logged `0 recompiled, 1 restored from disk`).

**Important internal detail for integrators [SRC] + [RUN]:** the Vite plugin serves a compiled SFC under a *plugin-visible virtual id* of the form **`<absolute path>/App.vue.ts?vue&vize`** (SSR variant prefixed differently; `npm/builder/vite/src/virtual.ts:29-43`), not under `App.vue`. In SSR/rollup contexts the internal `\0`-prefixed form is `<abs>/App.vue.ts`. **[RUN]** dev server served `import App from "/src/App.vue.ts?vue&vize"`.

**Framework/vendor-agnostic parts.** The entire Rust core (Armature → Relief → Croquis → Atelier → Patina/Glyph/Canon) is bundler- and framework-agnostic; it knows Vue SFCs, not Vite, Nuxt, or webpack. Bundler coupling is confined to thin surfaces: `npm/builder/vite`, `npm/builder/rspack`, `npm/builder/unplugin`, `npm/builder/vite-musea`, `npm/framework/nuxt`. `vize_vitrine` is the single Rust→JS bridge shared by all of them. **[DOC]** `docs/content/architecture/overview.md:96-98`; **[SRC]** `crates/vize_atelier_sfc/src/vite_plugin.rs:1-8` states it explicitly: *"Vite hook orchestration stays in TypeScript because it depends on Vite's async resolver and plugin context. This module owns the deterministic pieces."* The ecosystem roadmap commits to "Vendor-free — no lock-in to a single host or paid backend." **[DOC]** `docs/release/ecosystem-roadmap.md:20-27`.

**External dependencies [DOC]** `docs/content/architecture/overview.md:180-195` + **[SRC]** root `package.json`: OXC (JS/TS AST in Croquis and Atelier), LightningCSS (SFC styles), `corsa-bind` (native TypeScript sessions for `vize_canon`/`vize_maestro`/`vize_patina`), rayon, bumpalo, tower-lsp, clap, napi-rs, wasm-bindgen. The root `package.json` `optionalDependencies` pin `@typescript/typescript-{platform}` binaries — the type checker runs **native tsgo (TypeScript's Go port, "Corsa")**, not the JS `typescript` package **[DOC]** `README.md:147-152`.

---

## E. Extension Points

Start with the negative result, because it determines the whole integration strategy.

### E.1 There is no general plugin/transform registry

- **Config has no plugin hook.** The JSON schema sets `additionalProperties: false` on `linter` and `vite`, and no top-level `plugins` key exists. **[SRC]** `npm/cli/schemas/vize.config.schema.json` (`VitePluginConfig`, `LinterConfig`), `npm/cli/src/types/generated.ts:28-77` (`VizeConfig`). `linter.rules` can only toggle Vize's own Patina rules (`"off" | "warn" | "error"`), not register new ones.
- **The compiler has no transform registry.** Unlike `@vue/compiler-core`, Vize exposes no `nodeTransforms` / `directiveTransforms` array. A workspace-wide grep for `nodeTransforms`/`node_transforms`/`directiveTransforms` in `vize_atelier_core` and `vize_relief` returns nothing. `NodeTransform`, `DirectiveTransform`, and `StructuralDirectiveTransform` *do* exist as public **`fn`-pointer type aliases** (`crates/vize_atelier_core/src/lane.rs:37-62`, re-exported at `lib.rs:67-72` and `vize_atelier_dom/src/lib.rs:61-64`) — but they are **dead**: a repo-wide grep matches only the definitions and the two re-export sites, nothing constructs or calls them. The traversal driver hardcodes each transform per node kind (`crates/vize_atelier_core/src/lane/traverse.rs:91-341` calls `transform_v_if_with_directive`, `transform_v_for`, `transform_element`, `transform_interpolation` directly), the public entry takes no transform list (`lane.rs:182-187`), and `TransformOptions` / `DomCompilerOptions` / `CodegenOptions` contain no hook, callback, or `Box<dyn …>` field. There is no `pub trait` in `vize_atelier_core`, `vize_atelier_dom`, `vize_atelier_ssr`, or `vize_atelier_vapor`. **[SRC]** Purpose-built, not pluggable. The lane is a fixed sequence in `crates/vize_atelier_core/src/steps/` (`v_if.rs`, `v_for.rs`, `v_model.rs`, `v_slot/`, `hoist_static/`, …).
- **No codegen hook.** There is no "emit an extra module" API for third parties. The closest internal mechanism is `SfcMacroArtifact { kind, name, source, content, module_code: Option<String>, start, end }` (`crates/vize_atelier_sfc/src/types.rs:219-244`) which carries *"Ready-to-load virtual module code, when applicable"* — but it is driven by Vize's own Vue-macro detection (`?macro=true` for Nuxt, `?definePage` for Vue Router) and its `kind` is a Rust-side enum, not a registration point. **[SRC]** `crates/vize_atelier_sfc/src/types.rs`, `npm/builder/vite/src/plugin/load.ts:255-280`.
- **No third-party lint rules from config, and no JS rule API.** `linter.rules` can only set a severity for a *built-in* name (`rules.additionalProperties.enum = ["off","warn","error"]` **[SRC]** `npm/cli/schemas/vize.config.schema.json:206-213`); the registry is a hardcoded preset list built by ~207 `register(Box<dyn Rule>)` calls inside `with_happy_path`/`with_opinionated`/etc. **[SRC]** `crates/vize_patina/src/rule.rs:159, 246-430`. The docs confirm the policy: *"Project-local JavaScript rule modules are not a stable Vize runtime API yet. During migration, keep those rules in ESLint or Oxlint and run them beside `vize lint`."* **[DOC]** `docs/content/guide/static-analysis.md:135-138`. `oxlint-plugin-vize` bridges Vize's rules into Oxlint; it is one-way. **[DOC]** `docs/content/guide/oxlint.md:1-10`. **The one genuine Rust extension point** is `pub trait Rule: Send + Sync` (`crates/vize_patina/src/rule.rs:50`) plus `Linter::with_rule(Box<dyn Rule>)` (`crates/vize_patina/src/linter/config.rs:231`) and `with_registry(RuleRegistry)` (`:178`) — usable only by an in-process Rust embedder, unreachable from config, CLI, or LSP. `vize_patina` is published, tier "compatibility preview". **[SRC]**
- **TRAP: the `vite:vue` compat shim exposes `nodeTransforms`, and they are inert.** `createVueCompatPlugin` builds `api.options.template.compilerOptions.nodeTransforms: unknown[]` and `directiveTransforms: Record<string, unknown>` and exposes them read/write (`npm/builder/vite/src/plugin/compat.ts:38-43, 69-76`), and reports `api.version = "6.0.7"` (`npm/builder/vite/src/plugin/plugin-vue-options.ts:4`). This is precisely how ecosystem plugins extend `@vitejs/plugin-vue` — and it is the first thing a Houdini-style compiler plugin written for `@vitejs/plugin-vue` would reach for. **Appending to those arrays silently does nothing**: nothing in Vize ever reads them (the only occurrence in the repo is a compat test that pushes into them, `compat.test.ts:76-88`). Any port of an existing plugin-vue transform-based integration must not assume this path works.

### E.2 What *does* work: Vite plugin composition + SFC custom blocks

**(a) Plugin composition.** `vize()` returns `Plugin[]`, so a third-party plugin goes in the same `plugins` array and participates in Vite's normal `enforce` ordering. Vize's resolver is `enforce: "pre"`; a companion plugin listed **after** `vize()` in the array runs after Vize's `pre` plugin and before Vize's `vize:post-transform` if it uses `enforce: "post"`. **[SRC]** `npm/builder/vite/src/plugin/index.ts:56, 82-84, 313-318`. Vize itself proves the pattern twice: its `vize:post-transform` plugin compiles SFC-like source that *other* plugins `load()` (`.setup.ts`, `.md`, anything passing the filter) **[SRC]** `npm/builder/vite/src/plugin/compat.ts:152-173, 176-222`, and its UnoCSS/Quasar bridges re-inject original SFC source by matching de-`\0`-prefixed `.vue.ts` ids **[SRC]** `npm/builder/vite/src/plugin/unocss.ts:25-27`, `plugin/quasar.ts:31-33`.
   - **The one real companion-plugin contract** is the `@internal` subpath export `@vizejs/vite-plugin/internal/config-bridge` (`registerResolvedVizeConfig` / `getResolvedVizeConfigRegistration` / `unregisterResolvedVizeConfig`), which `@vizejs/vite-plugin-musea` awaits to read the exact `ResolvedConfig`-scoped Vize config. **[SRC]** `npm/builder/vite/package.json:38-42`, `npm/builder/vite/src/internal/config-bridge.ts:24-45`, `npm/builder/vite-musea/src/plugin/config.ts:3,11-21`. It shares *configuration*, not compilation, and it is explicitly internal (undocumented, `@internal`-marked).

**(b) The custom-block seam.** This is the only real content seam, and it is asymmetric between bundlers.

*SFC custom blocks are parsed and exposed, never compiled.*

- The parser produces `SfcCustomBlock` and `extract_custom_blocks` / `BundlerCustomBlock { block_type, content, src, attrs, index }` are **public Rust API** re-exported from `vize_atelier_sfc`. **[SRC]** `crates/vize_atelier_sfc/src/lib.rs:68-76`, `crates/vize_atelier_sfc/src/bundler/blocks.rs:24-58`.
- Every compile result carries them out: `SfcCompileResultNapi.customBlocks` **[SRC]** `npm/native/index.d.ts:1002`, and `@vizejs/native` exports `extractSfcCustomBlocks`. **[RUN]** verified returning the `<gql>` block.
- **The Rspack integration turns them into real modules.** Its loader detects sub-requests of the form `?vue&type=<block>&index=<i>`, parses the SFC with `extractCustomBlocks`, and serves either the inline content or the file at `src`; the Rspack output generator emits `import blockN from "<requestPath>?vue&type=…&index=…"` followed by `if (typeof blockN === 'function') blockN(_sfc_main);`. **[SRC]** `npm/builder/rspack/src/loader/index.ts:47-79`, `npm/builder/rspack/src/shared/output.ts:160-188`.
- **Vize's own Musea Vite plugin already does exactly this pattern, outside the compiler.** `@vizejs/vite-plugin-musea` handles inline `<art>` custom blocks written inside ordinary `.vue` files by parsing the SFC itself and emitting its own `\0musea:` virtual modules from its own `resolveId` / `load` / `transform` hooks — the Rust compiler is not involved at all. **[SRC]** `npm/builder/vite-musea/src/plugin/index.ts:49` (`inlineArt` option), `:242` (`scanArtFiles(..., inlineArt)`), `:259` (`resolveId`), `:262` (`load`), `:281` (`transform`), `src/plugin/virtual.ts:24` (the `\0musea:` prefix). This is the first-party precedent to copy, and the strongest evidence that "a third-party Vite plugin owns its custom block" is the intended architecture rather than a workaround. (The LSP mirrors this narrowness: it generates virtual documents only for template/script/style, and `crates/vize_maestro/src/virtual_code/generator/block.rs:91-105` skips every custom block whose type is not `art`.) **[SRC]**
- **The Vite plugin does none of it.** A grep for `customBlocks` across all of `npm/builder/vite/src` returns **zero hits**, and the resolver's `shouldCompileVueSfcRequest` explicitly returns `false` for any `.vue` request carrying a query that is not `nuxt_component`, style, or macro. **[SRC]** `npm/builder/vite/src/plugin/resolve.ts:702-727`, `:1193`.

For contrast, `@vitejs/plugin-vue` (v6.0.1, fetched from unpkg for verification) *does* emit custom block imports:

```js
// @vitejs/plugin-vue/dist/index.mjs:1537-1550 (genCustomBlockCode)
const query = `?vue&type=${block.type}&index=${index}${srcQuery}${attrsQuery}`;
code += `import block${index} from ${request}\n`;
code += `if (typeof block${index} === 'function') block${index}(_sfc_main)\n`;
// and :1750 — `else if (query.index != null) block = descriptor.customBlocks[query.index]`
```

**Empirical result [RUN]** — a minimal Vue 3.5 + Vite 7.3.6 app with `<gql>query GetThing { thing { id name } }</gql>`:

| Configuration | Result |
| --- | --- |
| `plugins: [vize()]` | Build succeeds. **No `?vue&type=gql` request is ever issued** (traced `resolveId`/`load` never fire). The string `GetThing` is **absent from the bundle**. The block is dropped silently — no warning — though `vize lint --preset opinionated` does report `⚠ [vize:vue/warn-custom-block] Custom block detected. Ensure proper plugin configuration.` (help text: *"Custom blocks require corresponding Vite/Webpack plugins to be processed"*). |
| `plugins: [vize(), companion]` where `companion` appends `import __gql0 from "<id>?vue&type=gql&index=0"` to Vize's compiled module and serves it from its own `resolveId`/`load` | **Works, in build and in dev.** `dist/assets/index-*.js` contains `GQL_BLOCK_MODULEquery GetThing { thing { id name } }`; the dev server serves `console.log("GQL_BLOCK_MODULE", __gql0)` inside `/src/App.vue.ts?vue&vize`. The companion's `resolveId` and `load` are both invoked with the block request. |

The companion's exact working shape (from the probe, `/tmp/hv-research/probe/vite.companion.config.ts`):

```ts
function graphqlCompanion() {
  return {
    name: "graphql-companion",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (id.includes("type=gql")) {
        const realFile = id.split("?")[0].replace(/\.vue\.ts$/, ".vue");
        return "\0gql:" + realFile + "&index=" + new URLSearchParams(id.split("?")[1]).get("index");
      }
      return null;                       // let Vize handle everything else
    },
    load(id: string) {
      if (id.startsWith("\0gql:")) {
        const file = id.slice("\0gql:".length).split("&")[0].replace(/\.ts$/, "");
        const src = fs.readFileSync(file, "utf8");
        const m = src.match(/<gql>([\s\S]*?)<\/gql>/);
        return `export default ${JSON.stringify("GQL_BLOCK_MODULE" + (m ? m[1].trim() : ""))};`;
      }
      return null;
    },
    transform(code: string, id: string) {
      // Vize's compiled SFC module arrives under `<path>.vue.ts?vue&vize`.
      if (id.endsWith(".vue.ts?vue&vize")) {
        return { code: code + `\nimport __gql0 from ${JSON.stringify(id.split("?")[0] + "?vue&type=gql&index=0")};\n` +
                              `console.log("GQL_BLOCK_MODULE", __gql0);\n`, map: null };
      }
      return null;
    },
  };
}
```

Note that the outgoing request in the probe used Vize's own id (`App.vue.ts?vue&type=gql&index=0`) and Vize returned `null` for it, letting the companion resolve it. In *build* mode this fallthrough is guaranteed because the early `if (isBuild && request.normalizedFsId) return request.normalizedFsId` branch only fires for `/@fs`-prefixed ids, and `normalized_fs_id` is `None` otherwise. **[SRC]** `crates/vize_atelier_sfc/src/vite_plugin/request.rs:170-176`, `npm/builder/vite/src/plugin/resolve.ts:906-908, 1193-1250`.

**(c) Rust-level seams** (for a Rust or NAPI-based consumer, per the crate support tiers **[DOC]** `docs/content/stability.md:96-140`):

| Crate (tier) | Public entry point |
| --- | --- |
| `vize_atelier_sfc` (alpha) | `{parse_sfc, compile_sfc}` + `extract_custom_blocks`, `BundlerCustomBlock`, `SfcCustomBlock` |
| `vize_atelier_core` (alpha) | `{transform, generate}` — *"Custom Vue compiler backend authors"* |
| `vize_atelier_dom` (alpha) | `compile_template` — *"VDOM compiler and bundler integrations"* |
| `vize_croquis` (compat preview) | `{Croquis, Drawer}` — semantic/type-aware tooling |
| `vize_atelier_ssr` (compat preview) | `compile_ssr` — *"SSR and framework integration authors"* |
| `vize_canon` (compat preview) | `{type_check_sfc, TypeChecker}` |

**crates.io status: published, but alpha.** **[RUN]** crates.io API: `vize_atelier_sfc` newest `0.419.0` (415 versions published, 20,747 downloads, MIT, trusted publishing from `github.com/ubugeeei-prod/vize`); `vize_atelier_core` newest `0.419.0` (423 versions, 29,713 downloads). Five crates are `publish = false` and therefore **not** part of any crates.io contract: `vize`, `vize_curator`, `vize_glyph`, `vize_maestro`, `vize_vitrine` **[SRC]** `Cargo.toml:9` in each. The tier contract for alpha-supported and compatibility-preview crates is "one minor with `#[deprecated]`" **[DOC]** `docs/content/stability.md:91-104`. The 415–423 published versions per crate are themselves a churn signal.

**(d) NAPI/WASM as the practical extension surface.** `@vizejs/native`'s 84 exports are the de-facto public API: a third-party Vite/Rollup plugin can call `extractSfcCustomBlocks` / `parseSfc` / `compileSfc` itself instead of re-implementing an SFC parser. **[SRC]** + **[RUN]**.

**(e) `globalTypes` / `typeChecker.globalsFile`.** Config declares names the type checker should treat as globals: `globalTypes: { [name]: string | { type: string; defaultValue?: string } }`. **[SRC]** `npm/cli/schemas/vize.config.schema.json` (`GlobalTypesConfig`), `crates/vize_canon/src/virtual_ts/types.rs:317-321` (*"Returns empty by default. Configure via `vize.config.pkl` `globalTypes` or `typeChecker.globalsFile`"*), `crates/vize_canon/src/virtual_ts/scope/globals.rs:108-112`. This is a declaration surface, not a codegen hook.

**(f) Musea** (`vize_musea::{parse_art, transform_to_csf}`, `@vizejs/vite-plugin-musea`) — a component gallery with `.art.vue` files. Plausible place for a GraphQL provider decorator, but it is a *consumer* surface, not a compiler seam. Experimental tier. **[DOC]** `docs/content/guide/musea.md`, `docs/content/stability.md:86`.

---

## F. Integration Opportunities for a GraphQL Client

Requirement recap: (i) a compiler turning GraphQL documents inside Vue SFCs into artifacts, (ii) a Vite plugin, (iii) runtime composables, (iv) generated types.

### F.1 (i)+(ii) Compiler and Vite plugin — one seam, and it must be built by us

**The headline finding: Vize provides no seam for step (i). It is the SFC analysis layer, and we own everything downstream.**

1. **Do not expect `<gql>` blocks to become modules under Vize.** They do under `@vitejs/plugin-vue`; under `@vizejs/vite-plugin` they are parsed, handed back in `customBlocks`, and then discarded. This is the single biggest drop-in-parity gap for a Houdini-style fragment-first client, and it is *not* listed in Vize's documented "Drop-in Scope" limits. **[RUN]** + **[SRC]** (vite plugin: zero `customBlocks` references; rspack: full support; plugin-vue: full support).
2. **Use `@vizejs/native` as our SFC analysis layer.** `extractSfcCustomBlocks(source, filename)` returns `[{ blockType, content, src?, attrs, index }]` — exactly the input our Houdini-style compiler needs, without writing a Vue SFC parser. Available identically in Node (`@vizejs/native`) and in the browser (`@vizejs/wasm` → `parseSfc(...).customBlocks`), which means the same analysis layer can power a playground or devtools. **[RUN]** + **[SRC]**. This is the concrete meaning of "integrate naturally with Vize": **we consume Vize's parser, and Vize consumes nothing from us.**
3. **Our Vite plugin must own the block→module step**: append `import` statements for generated artifacts onto Vize's compiled SFC module (id `<abs>.vue.ts?vue&vize`) from a `transform` hook, and serve those requests from our own `resolveId`/`load`. Vize's resolver deliberately returns `null` for `?vue&type=<non-style>` queries, so our resolver gets them. **Verified working end-to-end in build and dev** (Section E.2b). Alternatively, generate a side-effect module and have `vize()` excluded entirely — but composing after `vize()` is the "natural" path.
4. **Fallback if the sequencing proves fragile:** run our own SFC compilation via `compileSfc` + our own `resolveId`/`load` (i.e. our plugin replaces `@vizejs/vite-plugin` in the chain), or process the generated artifact modules as plain `.graphql`-style virtual modules resolved from real import statements in `<script setup>`. The second is bundler-neutral and does not depend on Vize internals at all.
   - **The safest variant is the Musea pattern**: do not touch Vize's compiled module at all. Register our own `resolveId`/`load`/`transform`, parse the SFC ourselves (or via `extractSfcCustomBlocks`), and emit our artifacts as fully independent virtual modules (`\0gql:…`) referenced from generated code that we control. Vize's own `@vizejs/vite-plugin-musea` does precisely this for inline `<art>` blocks **[SRC]** `npm/builder/vite-musea/src/plugin/index.ts:49,242,259-281`, so it is the architecture the project itself treats as correct for third-party custom blocks. The tradeoff: without appending to Vize's module we must have our own entry point into the component (an explicit import in `<script setup>`, or a resolver that rewrites the SFC import), rather than riding on the compiler's output.
5. **Do not depend on the `?vue&vize` id shape being stable.** It is undocumented, absent from all guides, and only appears in source and in `classifyVitePluginRequest` output. **[SRC]** `npm/builder/vite/src/virtual.ts:29-43`. Guard it with a feature-detect (presence of the `?vue&vize` suffix) and fall back to plain-`.vue`-id handling.
6. **Precompilation is not a bypass risk.** Vize precompiles all SFCs at `buildStart` and restores compiled modules from a disk cache across runs, but the module still flows through `transform`, so our append step still runs. **[RUN]** verified in both a cold build and a `1 restored from disk` build.
7. **Own the watch/HMR path for `<gql>` edits.** Do not assume Vize's change detection notices an edit confined to a custom block; it hashes script/template/style and has no notion of custom-block content. Register our own watcher or `addWatchFile` on the `.vue` files we extract from, so editing a query re-runs our codegen. See risk 14.

### F.2 (iii) Runtime composables — sibling package exists, strategic collision risk

`@vizejs/composable` 0.419.0 exists and is real: *"Lifecycle-safe composable foundations for Vize applications"*, with modules `abort-signal`, `async-resource`, `disposal-scope`, `event-listener`, `capability`, `catalog`, `distribution` **[SRC]** `npm/compose/core/src/`, `npm/compose/core/package.json`. `abort-signal` + `async-resource` + `disposal-scope` are precisely the primitives a GraphQL query runtime needs (request cancellation on unmount, async resource state machines).

- **Opportunity:** build our runtime composables on `@vizejs/composable` primitives instead of hand-rolling cancellation/lifecycle handling, which would make "integrates naturally with Vize" concrete and bidirectional.
- **Risk:** `@vizejs/composable` is *not* listed in any stability tier table (`docs/content/stability.md:82-88` omits it), and the ecosystem roadmap lists **"Vize Query | TanStack Query | Async data loader with caching, invalidation, and suspense"** as a planned Vize package. **[DOC]** `docs/release/ecosystem-roadmap.md:41`. We would be building in a lane Vize intends to occupy.

### F.3 (iv) Generated types — real, working support already

This is the strongest positive finding for a GraphQL client, and it is deliberate on Vize's side.

- `vize_canon`'s virtual-project import rewriter is explicitly written for GraphQL codegen output: *"Generated GraphQL `.d.ts` schemas are intentionally never mirrored into a Canon project namespace (#2047). A barrel like `types/index.ts` reached transitively from a `.vue` **is** mirrored, but its relative `export * from './codegen/schema'` would then dangle inside the mirror where the schema is absent — dropping the generated module's type identity and producing false `TS2305`/`TS1360` diagnostics on `satisfies` checks (#2227)."* **[SRC]** `crates/vize_canon/src/batch/import_rewriter_dts.rs:1-9`.
- There is a dedicated regression test for it: `materialized_project_keeps_generated_graphql_schema_on_real_path` writes `types/codegen/schema.ts` with generated GraphQL schema types and asserts a `.vue` importing them through `~/types/codegen/schema` type-checks without false diagnostics. **[SRC]** `crates/vize_canon/src/batch/virtual_project/tests/graphql_generated.rs:6-70`.
- There is an end-to-end CLI test `crates/vize/tests/check_canon_graphql_cli.rs` for `vize check` over GraphQL codegen output. **[SRC]**
- `globalTypes` lets us declare generated globals so template usage is not flagged. **[SRC]** `npm/cli/schemas/vize.config.schema.json`.

**Consequence:** our generated `.d.ts`/`.ts` artifacts can be emitted anywhere (including `~/types/codegen/*`) and `vize check` will follow them without special configuration, *provided* the artifacts are resolvable through `tsconfig` `paths`/`baseUrl` from the project root. This removes the main "will the type checker fight our codegen?" risk. **[RUN/SRC]** — the tests exist and encode the intended behaviour; I did not execute them (they need the `corsa`/`tsgo` binary).

### F.4 Where Vize offers no seam at all (plainly)

- **No codegen hook, no plugin registry, no transform injection** (Section E.1). Any "natural integration" therefore means *we consume Vize*, not *Vize calls us*.
- **No fragment/GraphQL awareness anywhere.** The only GraphQL references in the whole repo are: the Canon type-resolution accommodation above; one VS Code grammar rule, `vue-custom-block-graphql`, which syntax-highlights custom blocks matching `lang="(graphql|gql)"` **[SRC]** `editors/vscode/syntaxes/vue.tmLanguage.json:595-612` (a small but real courtesy: our conventional block spelling already highlights correctly in Vize's editor extension); and one aspirational, explicitly-unimplemented roadmap row: **"Vize GraphQL | — | Typed GraphQL client/server integration"**, on a page whose header reads *"This page is an **aspirational vision**, not a commitment or a status report. **None of the packages below are implemented yet.**"* **[SRC]** `docs/release/ecosystem-roadmap.md:1-14, 60`. Every `custom_blocks` consumer in the codebase dispatches only on `art`, `i18n`, or `route`; there is no `.graphql`/`.gql` file handling and no `<gql>` handling. **[SRC]**
- **What "integrate naturally" can concretely mean, ranked:** (1) use `@vizejs/native` `extractSfcCustomBlocks`/`parseSfc` as our SFC analysis layer; (2) compose our Vite plugin after `vize()` and append artifact imports to the compiled module; (3) emit types that survive `vize check` via the existing GraphQL-codegen path; (4) optionally build runtime composables on `@vizejs/composable`; (5) supply `vize lint` rule suppressions for `vue/warn-custom-block` if users run the opinionated preset. None of these is a documented Vize extension API; (1) and (2) are the load-bearing ones and (2) rests on internal id conventions.

---

## G. Risks

**Stability and velocity**

1. **Pre-v1, explicitly not production-ready.** "Breaking changes and behavior that diverges from Vue are expected" **[DOC]** `README.md:22-27`; "any prerelease can include breaking changes" **[DOC]** `docs/content/stability.md:20-26`. `0.419.0` is not semver-stable and the version number itself is not information (five releases in seven hours on the day of research).
2. **Generated code and virtual TS output are explicitly excluded from stability promises** — "Generated code and virtual TS output | May change when needed" **[DOC]** `docs/content/stability.md:32`. Anything we hook into the compiled-module pipeline inherits that.
3. **Undocumented seams.** The `?vue&vize` module id, the precompile/cache behaviour, and the custom-block fallthrough are all observed-in-source only. There is no guide, no `llms.txt` (404), no sitemap (404), and no API reference page; the API surface must be read from `.d.ts` files and Rust source. A refactor of `resolve.ts` would silently break a companion plugin.
4. **The `<gql>` block currently breaks silently under Vize.** It works with `@vitejs/plugin-vue` and produces *no error and no warning* under `@vizejs/vite-plugin`, only an absent module. Users swapping the compiler would get undefined behaviour at runtime rather than a build failure. Our plugin must therefore assert presence (e.g. fail loudly when a `<gql>` block is found but our transform never ran).
5. **Bus factor 1.** "A personal project by ubugeeei … non-commercial OSS effort" **[DOC]** `README.md:196-198`; 32 open issues, 0 open PRs; contributor count **[UNVERIFIED]** (rate-limited). Donation-only funding (GitHub Sponsors, Blacksmith CI sponsorship) — `SUPPORT.md:59-63` states plainly: *"There is no commercial support tier. Sponsorship through GitHub Sponsors helps keep the project funded but does not grant priority fix handling."* There is no paid, priority, or SLA path to escalate a blocker that affects us.
6. **Namespace collision on install.** `@vize/*` is a different project; only `vize` and `@vizejs/*` are this one. **[RUN]**
7. **Nominal maturation path, no dates.** The project is in "Real World Testing" and describes the sequence as v1.0.0-alpha → beta → rc → 1.0.0 with *"The goal is not to rush to 1.0. The goal is to earn it."* **[DOC]** `docs/content/blog/notes/2026-06-07-real-world-testing.md:70-83`. No timeline is given anywhere. MSRV is 1.95.0 and *"may move forward in any prerelease"* **[DOC]** `docs/content/stability.md:65-69`.

**Technical**

8. **Tight environment floor.** Node >= 22; Vite peer `^7.3.0 || ^8.0.0`; per-platform native binaries (darwin-x64/arm64, linux-x64/arm64 gnu+musl, win32-x64/arm64) resolved via optional dependencies. The stability doc admits the two musl targets are *not* exercised by a hosted fresh-install runner and are covered only by build artifacts plus manual Alpine smoke (`docs/content/stability.md:60-72`).
9. **Type checking depends on native tsgo ("Corsa") binaries** via `corsa-bind` and `@typescript/typescript-<platform>` optional deps, with a `typeChecker.corsaPath` escape hatch. A separate native toolchain to ship, version, and debug. **[DOC]** `docs/content/architecture/overview.md:184-186`, `README.md:147-152`.
10. **Plugin-option parity is incomplete and tracked in the open** (#3227): only `include`, `exclude`, `isProduction`. Anything in our Vite plugin that assumes `@vitejs/plugin-vue` option semantics (`transformAssetUrls`, `template.compilerOptions`, `script.hoistStatic`, `customBlocks`, `reactivityTransform`, …) may be ignored. This is also the most likely source of a *silent* divergence, since unknown options are accepted for parity but not honoured.
11. **Bundler support outside Vite is experimental** — `@vizejs/unplugin` and `@vizejs/rspack-plugin` "carry no drop-in guarantee" **[DOC]** `docs/content/guide/vite-plugin.md:28-30`. If we want webpack/Rspack support, only the Rspack path currently implements the custom-block protocol we would mirror.
12. **Strategic overlap.** Vize's roadmap claims "Vize Query" (async data loader) and "Vize GraphQL" (typed GraphQL client/server integration) **[DOC]** `docs/release/ecosystem-roadmap.md:41,60`. Both are unimplemented and explicitly promissory, but they mean (a) a first-party GraphQL layer could later displace a third-party one, and (b) building on `@vizejs/composable` couples us to an undocumented, untiered package.
13. **Lint friction, minor.** Under `--preset opinionated`, `vue/warn-custom-block` fires on `<gql>`: *"Custom block detected. Ensure proper plugin configuration."* **[RUN]**. Default `happy-path` preset is silent. Users on the opinionated preset will need `linter.rules: { "vue/warn-custom-block": "off" }`.
14. **HMR and file-watching for `<gql>`-only edits is unproven.** Vize compiles through its own `load` hook and computes change detection from script/template/style hashes plus `detectViteHmrUpdateType` / `generateViteHmrCode` (`crates/vize_atelier_sfc/src/vite_plugin/hmr.rs`, `npm/builder/vite/src/plugin/hmr.ts`), with a disk-persisted precompile cache. A companion plugin's `transform` still runs per request **[RUN]**, but whether an edit confined to a `<gql>` block (no script/template/style change) invalidates the module and re-runs our codegen is **untested and doubtful** — the invalidation heuristics have no notion of custom-block content. Our plugin should watch `.vue` files itself (`addWatchFile`, or its own watcher) rather than relying on Vize's change detection. **[UNVERIFIED]**

**Costs and unknowns**

15. **[UNVERIFIED]** contributor count; long-term API direction past v1; whether the Vite plugin's custom-block omission is intentional (it is not mentioned in the docs, the drop-in scope, or any issue I could find) or a gap that may be filled — which would then *conflict* with a plugin that implements it itself.
16. **No paid, private, or gated service.** MIT throughout; no license keys, accounts, telemetry, or hosted backends found anywhere in docs or source. Funding is donations plus a Blacksmith CI sponsorship. The only external service dependency is CI infrastructure, not runtime. **[SRC]** scan of docs/README for licence-key/commercial/telemetry terms returned nothing relevant.

---

## Bottom line for a Vue GraphQL client

Vize is a fast-moving, MIT-licensed, pre-v1 Rust Vue toolchain with ~900 stars, a single maintainer, and an alpha-supported Vite plugin that is a genuine drop-in for `@vitejs/plugin-vue` on Vue 3 SFCs. It exposes **no extension API** for compilers, codegen, or plugins: no transform registry, no plugin key in config, no codegen hook. It *does* expose its SFC parser and semantic layer as a first-class JS API (`extractSfcCustomBlocks`, `parseSfc`, `compileSfc` with `customBlocks`), and it already accommodates GraphQL codegen output in its type checker (`vize_canon` issue #2047/#2227).

The natural integration is therefore one-directional: **use Vize as our SFC analysis layer, and compose our own Vite plugin that owns the custom-block-to-module step.** Two variants, in order of safety: (a) the **Musea pattern** — emit our artifacts as independent virtual modules from our own `resolveId`/`load`, exactly as `@vizejs/vite-plugin-musea` does for inline `<art>` blocks, depending on no Vize internals; or (b) **append imports onto Vize's compiled module** `<abs>.vue.ts?vue&vize` and serve those requests ourselves, which preserves the `<gql>` ergonomics of `@vitejs/plugin-vue` but rests on an undocumented internal id convention. Variant (b) is verified working in both build and dev. Either way the current behaviour is silent: today a `<gql>` block simply disappears under Vize with no diagnostic, so our plugin must fail loudly if it sees a block it did not process.
