---
title: "API reference"
---

# API reference

Every symbol re-exported by each package root and subpath entry, with the declaration as written
at its declaration site. The tables are generated from the source by
`node docs/site/api-rows.mjs`; `pnpm docs:site` fails when this page and the packages disagree,
so a new export cannot land without a row and a removed one cannot leave a stale row.

Notes:

- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax` import them with
  `import type { ... }`.
- A symbol whose owning package is another package is counted once, in that package's section.
  The `@flamme/vue` and `@flamme/router` sections list the bindings they republish as "re-exported".
- A symbol exported from a module but not re-exported by an entry point is not public; the
  [limitations page](/limitations) explains why other deep imports are unsupported.
- The subpath entries (`@flamme/router/auto`, `@flamme/router/codegen`, `@flamme/core/sfc`)
  have their own sections: an app imports `@flamme/router/auto`, not the package root.

Export counts: `@flamme/core` 186, `@flamme/runtime` 191, `@flamme/vue` 52, `@flamme/vite` 73, `@flamme/cli` 31, `@flamme/router` 18, `@flamme/router/auto` 18, `@flamme/router/codegen` 37, `@flamme/core/sfc` 7. Total 613.

## `@flamme/core`

The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, inspection and the generated tree. Node only.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `BUILT_IN_SCALARS` | const | `const BUILT_IN_SCALARS: Readonly<Record<string, string>> = { String: 'string', ID: 'string', Int: 'number', Float: 'number', Boolean: 'boolean', };` | src/config.ts |
| `CONFIG_FILE_NAMES` | const | `const CONFIG_FILE_NAMES = ['flamme.config.ts', 'graphql.config.ts'] as const;` | src/config.ts |
| `DEFAULT_EXCLUDE` | const | `const DEFAULT_EXCLUDE = ['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**'] as const;` | src/config.ts |
| `DEFAULT_INCLUDE` | const | `const DEFAULT_INCLUDE = ['src/**/*.{vue,ts,tsx,graphql,gql}'] as const;` | src/config.ts |
| `DEFAULT_RUNTIME_DIR` | const | `const DEFAULT_RUNTIME_DIR = '.flamme';` | src/config.ts |
| `ConfigError` | class | `class ConfigError extends Error { readonly code: 'FLM2001' \| 'FLM2002' \| 'FLM2004' \| 'FLM2005'; constructor(code: 'FLM2001' \| 'FLM2002' \| 'FLM2004' \|…` | src/diagnostics.ts |
| `defineConfig` | function | `function defineConfig(config: FlammeConfig)` | src/config.ts |
| `findConfigFile` | function | `function findConfigFile(projectDir: string, configFile?: string)` | src/config.ts |
| `loadConfig` | function | `async function loadConfig(projectDir: string, options: LoadConfigOptions = {})` | src/config.ts |
| `resolveConfig` | function | `function resolveConfig(config: FlammeConfig, projectDir: string)` | src/config.ts |
| `runtimeDirRelative` | function | `function runtimeDirRelative(config: ResolvedConfig)` | src/config.ts |
| `FlammeConfig` | interface | `interface FlammeConfig { readonly schemaPath?: string; readonly schema?: string \| Readonly<Record<string, unknown>>; readonly url?: string; readonly…` | src/config.ts |
| `LoadConfigOptions` | interface | `interface LoadConfigOptions { readonly configFile?: string; readonly overrides?: FlammeConfig; readonly fallback?: FlammeConfig; readonly…` | src/config.ts |
| `ResolvedConfig` | interface | `interface ResolvedConfig extends FlammeConfig { readonly projectDir: string; readonly runtimeDir: string; readonly include: readonly string[];…` | src/config.ts |
| `ScalarConfig` | interface | `interface ScalarConfig { readonly type: string; readonly module?: string; readonly default?: boolean; }` | src/config.ts |
| `TypeConfig` | interface | `interface TypeConfig { readonly keys?: readonly string[]; }` | src/config.ts |
| `PLUGIN_ERROR_CODE` | const | `const PLUGIN_ERROR_CODE = 'FLM2005' as const;` | src/plugins/host.ts |
| `artifactsPlugin` | function | `function artifactsPlugin()` | src/plugins/artifacts.ts |
| `createCompilerHost` | function | `function createCompilerHost(config: ResolvedConfig, options: CompilerHostOptions = {})` | src/plugins/host.ts |
| `defaultPlugins` | function | `function defaultPlugins(options: DefaultPluginsOptions = {})` | src/plugins/defaults.ts |
| `definePlugin` | function | `function definePlugin(plugin: CompilerPlugin)` | src/plugins/host.ts |
| `persistedPlugin` | function | `function persistedPlugin()` | src/plugins/persisted.ts |
| `propsPlugin` | function | `function propsPlugin()` | src/plugins/props.ts |
| `runtimePlugin` | function | `function runtimePlugin(options: RuntimePluginOptions = {})` | src/plugins/runtime.ts |
| `schemaPlugin` | function | `function schemaPlugin()` | src/plugins/schema.ts |
| `tsconfigPlugin` | function | `function tsconfigPlugin()` | src/plugins/tsconfig.ts |
| `CompilerHook` | type | `type CompilerHook = \| 'config' \| 'configResolved' \| 'schema' \| 'beforeExtract' \| 'transformDocument' \| 'afterExtract' \| 'validate' \| 'beforeEmit' \|…` | src/plugins/host.ts |
| `CompilerHost` | interface | `interface CompilerHost { readonly plugins: readonly CompilerPlugin[]; readonly context: PluginContext; readonly emit: EmitBag; resolveConfig():…` | src/plugins/host.ts |
| `CompilerHostOptions` | interface | `interface CompilerHostOptions { readonly plugins?: readonly CompilerPlugin[]; readonly defaults?: readonly CompilerPlugin[]; readonly run?:…` | src/plugins/host.ts |
| `CompilerPlugin` | interface | `interface CompilerPlugin { readonly name: string; readonly enforce?: 'pre' \| 'post'; config?(config: FlammeConfig): FlammeConfig \| undefined \|…` | src/plugins/host.ts |
| `CompilerRunOptions` | interface | `interface CompilerRunOptions { readonly check: boolean; readonly persisted: boolean; readonly files?: readonly string[]; readonly artifacts?:…` | src/plugins/host.ts |
| `DefaultPluginsOptions` | interface | `interface DefaultPluginsOptions { readonly persisted?: boolean; }` | src/plugins/defaults.ts |
| `DiagnosticSink` | interface | `interface DiagnosticSink { report(diagnostic: Diagnostic): void; }` | src/plugins/host.ts |
| `EmitBag` | interface | `interface EmitBag { readonly size: number; add(path: string, content: string): void; set(path: string, content: string): void; get(path: string):…` | src/plugins/host.ts |
| `EmitContext` | interface | `interface EmitContext { readonly config: ResolvedConfig; readonly documents: readonly unknown[]; readonly runtimeDir: string; readonly written:…` | src/plugins/host.ts |
| `PluginContext` | interface | `interface PluginContext extends EmitContext { readonly documents: readonly IrDocument[]; readonly rawDocuments: readonly RawDocument[]; readonly…` | src/plugins/host.ts |
| `RuntimePluginOptions` | interface | `interface RuntimePluginOptions { readonly persisted?: boolean; }` | src/plugins/runtime.ts |
| `CompileError` | class | `class CompileError extends Error { readonly diagnostics: readonly Diagnostic[]; constructor(diagnostics: readonly Diagnostic[]) { const sorted =…` | src/diagnostics.ts |
| `EmitError` | class | `class EmitError extends Error { readonly code = 'FLM2003' as const; constructor(message: string) { super(message); this.name = 'EmitError'; } }` | src/diagnostics.ts |
| `SchemaError` | class | `class SchemaError extends Error { readonly code = 'FLM2002' as const; constructor(message: string) { super(message); this.name = 'SchemaError'; } }` | src/diagnostics.ts |
| `createDiagnostic` | function | `function createDiagnostic(input: { readonly code: `FLM${number}`; readonly severity: DiagnosticSeverity; readonly message: string; readonly location:…` | src/diagnostics.ts |
| `formatDiagnostic` | function | `function formatDiagnostic(diagnostic: Diagnostic)` | src/diagnostics.ts |
| `formatDiagnostics` | function | `function formatDiagnostics(diagnostics: readonly Diagnostic[])` | src/diagnostics.ts |
| `hasErrors` | function | `function hasErrors(diagnostics: readonly Diagnostic[])` | src/diagnostics.ts |
| `sortDiagnostics` | function | `function sortDiagnostics(diagnostics: readonly Diagnostic[])` | src/diagnostics.ts |
| `Diagnostic` | interface | `interface Diagnostic { readonly code: `FLM${number}`; readonly severity: DiagnosticSeverity; readonly message: string; readonly location:…` | src/diagnostics.ts |
| `DiagnosticSeverity` | type | `type DiagnosticSeverity = 'error' \| 'warning' \| 'info';` | src/diagnostics.ts |
| `RelatedInformation` | interface | `interface RelatedInformation { readonly message: string; readonly location: SourceLocation; }` | src/diagnostics.ts |
| `SourceLocation` | interface | `interface SourceLocation { readonly file: string; readonly line: number; readonly column: number; readonly length: number; }` | src/diagnostics.ts |
| `buildSchemaIndex` | function | `function buildSchemaIndex(sdl: string, options: SchemaIndexOptions = {}, file = 'schema.graphql')` | src/schema.ts |
| `hasDirectiveDefinition` | function | `function hasDirectiveDefinition(sdl: string, name: string)` | src/schema.ts |
| `isNullableType` | function | `function isNullableType(type: GraphQLType)` | src/schema.ts |
| `listDepth` | function | `function listDepth(type: GraphQLType)` | src/schema.ts |
| `loadSchema` | function | `async function loadSchema(source: SchemaSource, options: SchemaIndexOptions = {})` | src/schema.ts |
| `mergeDirectiveDefinitions` | function | `function mergeDirectiveDefinitions(sdl: string)` | src/schema.ts |
| `namedTypeOf` | function | `function namedTypeOf(type: GraphQLType)` | src/schema.ts |
| `typeRefString` | function | `function typeRefString(type: GraphQLType)` | src/schema.ts |
| `INTROSPECTION_QUERY` | const | `const INTROSPECTION_QUERY = `query IntrospectionQuery { __schema { queryType { name } mutationType { name } subscriptionType { name } types {…` | src/schema.ts |
| `SCHEMA_DIRECTIVE_DEFINITIONS` | const | `const SCHEMA_DIRECTIVE_DEFINITIONS: readonly string[] = [ 'directive @loading(count: Int, cascade: Boolean) on QUERY \| MUTATION \| SUBSCRIPTION \|…` | src/schema.ts |
| `SchemaIndex` | interface | `interface SchemaIndex { readonly schema: GraphQLSchema; readonly possibleTypes: Readonly<Record<string, readonly string[]>>; readonly keyFields:…` | src/schema.ts |
| `SchemaIndexOptions` | interface | `interface SchemaIndexOptions { readonly scalars?: Readonly<Record<string, ScalarConfig>>; readonly types?: Readonly<Record<string, TypeConfig>>;…` | src/schema.ts |
| `SchemaSource` | interface | `interface SchemaSource { readonly schemaPath?: string; readonly schema?: string \| Readonly<Record<string, unknown>>; readonly url?: string; readonly…` | src/schema.ts |
| `extractProject` | function | `async function extractProject(config: ResolvedConfig, options: ExtractOptions = {})` | src/extract.ts |
| `isIncluded` | function | `function isIncluded(config: ResolvedConfig, path: string)` | src/extract.ts |
| `scanCode` | function | `function scanCode(code: string, file: string, relativePath: string, offset: number, source: string, lang: 'js' \| 'jsx' \| 'ts' \| 'tsx')` | src/extract.ts |
| `unescapeTemplate` | function | `function unescapeTemplate(raw: string)` | src/extract.ts |
| `walkAst` | function | `function walkAst(node: AstNode, visit: (node: AstNode) => void)` | src/extract.ts |
| `DocumentSurface` | type | `type DocumentSurface = 'file' \| 'tag' \| 'script';` | src/extract.ts |
| `ExtractOptions` | interface | `interface ExtractOptions { readonly files?: readonly string[]; readonly onPhase?: PhaseObserver; readonly previous?: ExtractResult; }` | src/extract.ts |
| `ExtractResult` | interface | `interface ExtractResult { readonly documents: readonly RawDocument[]; readonly diagnostics: readonly Diagnostic[]; readonly imports: readonly…` | src/extract.ts |
| `GqlImport` | interface | `interface GqlImport { readonly file: string; readonly relativePath: string; readonly specifier: string; readonly resolved: string \| undefined;…` | src/extract.ts |
| `RawDocument` | interface | `interface RawDocument { readonly name: string; readonly kind: ArtifactKind; readonly raw: string; readonly file: string; readonly relativePath:…` | src/extract.ts |
| `ScanBinding` | type | `type ScanBinding = \| { readonly kind: 'document'; readonly candidate: number } \| { readonly kind: 'alias'; readonly name: string } \| { readonly kind:…` | src/extract.ts |
| `ScanExport` | interface | `interface ScanExport { readonly name: string; readonly local: string; readonly offset: number; }` | src/extract.ts |
| `ScanResult` | interface | `interface ScanResult { readonly candidates: readonly Candidate[]; readonly diagnostics: readonly Diagnostic[]; readonly imports: readonly…` | src/extract.ts |
| `analyzeVueSfc` | function | `function analyzeVueSfc(source: string, filename: string)` | src/sfc.ts |
| `createVueAnalyzer` | function | `function createVueAnalyzer()` | src/sfc.ts |
| `SfcAnalysis` | interface | `interface SfcAnalysis { readonly scripts: readonly SfcScriptBlock[]; }` | src/sfc.ts |
| `SfcAnalyzer` | interface | `interface SfcAnalyzer { readonly name: SfcAnalyzerName; analyze(source: string, filename: string): SfcAnalysis; }` | src/sfc.ts |
| `SfcAnalyzerName` | type | `type SfcAnalyzerName = 'vize' \| 'vue-compiler-sfc';` | src/sfc.ts |
| `SfcScriptBlock` | interface | `interface SfcScriptBlock { readonly kind: 'setup' \| 'script'; readonly content: string; readonly offset: number; readonly lang: 'js' \| 'jsx' \| 'ts' \|…` | src/sfc.ts |
| `DEFAULT_LAYOUT_DOCUMENT_FILE` | const | `const DEFAULT_LAYOUT_DOCUMENT_FILE = '+layout.gql';` | src/page-module.ts |
| `DEFAULT_PAGE_DOCUMENT_FILE` | const | `const DEFAULT_PAGE_DOCUMENT_FILE = '+page.gql';` | src/page-module.ts |
| `LAYOUT_MODULE_FILE` | const | `const LAYOUT_MODULE_FILE = '+layout.ts';` | src/page-module.ts |
| `PAGE_EXPORT_NAME` | const | `const PAGE_EXPORT_NAME = 'Page';` | src/page-module.ts |
| `PAGE_MODULE_FILE` | const | `const PAGE_MODULE_FILE = '+page.ts';` | src/page-module.ts |
| `pageModuleRole` | function | `function pageModuleRole(relativePath: string)` | src/page-module.ts |
| `resolvePageModule` | function | `function resolvePageModule(input: ResolvePageModuleInput)` | src/page-module.ts |
| `PageModuleCode` | type | `type PageModuleCode = 'FLM1028' \| 'FLM1029';` | src/page-module.ts |
| `PageModuleResolution` | interface | `interface PageModuleResolution { readonly document: RawDocument \| undefined; readonly diagnostic: Diagnostic \| undefined; }` | src/page-module.ts |
| `ResolvePageModuleInput` | interface | `interface ResolvePageModuleInput { readonly file: string; readonly relativePath: string; readonly source: string; readonly documents: readonly…` | src/page-module.ts |
| `RESERVED_DIRECTIVES` | const | `const RESERVED_DIRECTIVES: readonly string[] = [ 'plural', 'refetch', 'refetchable', 'arguments', 'with', 'listID', 'parentID', 'includeListID',…` | src/validate.ts |
| `SUPPORTED_DIRECTIVES` | const | `const SUPPORTED_DIRECTIVES: readonly string[] = [ 'loading', 'paginate', 'list', 'mask_enable', 'mask_disable', 'cache', 'dedupe', 'prepend',…` | src/validate.ts |
| `PASS_THROUGH_DIRECTIVES` | const | `const PASS_THROUGH_DIRECTIVES: readonly string[] = ['include', 'skip', 'defer', 'stream'];` | src/validate.ts |
| `compilerVersionMajor` | function | `function compilerVersionMajor()` | src/validate.ts |
| `directiveArguments` | function | `function directiveArguments(directive: DirectiveNode)` | src/validate.ts |
| `directiveHasArgument` | function | `function directiveHasArgument(directive: DirectiveNode \| undefined, name: string)` | src/validate.ts |
| `directiveIntArgument` | function | `function directiveIntArgument(directive: DirectiveNode \| undefined, name: string)` | src/validate.ts |
| `directiveStringArgument` | function | `function directiveStringArgument(directive: DirectiveNode \| undefined, name: string)` | src/validate.ts |
| `documentWithFragments` | function | `function documentWithFragments(document: RawDocument, index: DocumentIndex)` | src/validate.ts |
| `findDirective` | function | `function findDirective(node: ASTNode, name: string)` | src/validate.ts |
| `findFragmentCycle` | function | `function findFragmentCycle(name: string, index: DocumentIndex)` | src/validate.ts |
| `indexProject` | function | `function indexProject(documents: readonly RawDocument[], schema: SchemaIndex, diagnostics: Diagnostic[], exemptDocuments: readonly string[] = [])` | src/validate.ts |
| `listElementType` | function | `function listElementType(type: GraphQLOutputType, schema: SchemaIndex)` | src/validate.ts |
| `listFragmentAction` | function | `function listFragmentAction(name: string)` | src/validate.ts |
| `validateProject` | function | `function validateProject(options: ValidateOptions)` | src/validate.ts |
| `valueNodeToGraphQLValue` | function | `function valueNodeToGraphQLValue(node: ValueNode)` | src/validate.ts |
| `DocumentIndex` | interface | `interface DocumentIndex { readonly operations: readonly RawDocument[]; readonly fragments: ReadonlyMap<string, FragmentDefinition>; readonly lists:…` | src/validate.ts |
| `FragmentDefinition` | interface | `interface FragmentDefinition { readonly name: string; readonly typeCondition: string; readonly ast: FragmentDefinitionNode; readonly document:…` | src/validate.ts |
| `ListRegistration` | interface | `interface ListRegistration { readonly name: string; readonly type: string; readonly connection: boolean; readonly document: RawDocument; readonly…` | src/validate.ts |
| `ValidateOptions` | interface | `interface ValidateOptions { readonly config: ResolvedConfig; readonly schema: SchemaIndex; readonly documents: readonly RawDocument[]; readonly…` | src/validate.ts |
| `buildIr` | function | `function buildIr(document: RawDocument, index: DocumentIndex, schema: SchemaIndex, config: ResolvedConfig)` | src/ir.ts |
| `printRaw` | function | `function printRaw(document: RawDocument, definition: OperationDefinitionNode \| FragmentDefinitionNode, index: DocumentIndex, schema: SchemaIndex,…` | src/ir.ts |
| `transitiveSpreads` | function | `function transitiveSpreads(definition: OperationDefinitionNode \| FragmentDefinitionNode, index: DocumentIndex)` | src/ir.ts |
| `IrDocument` | interface | `interface IrDocument { readonly name: string; readonly kind: ArtifactKind; readonly raw: string; readonly hash: string; readonly file: string;…` | src/ir.ts |
| `COMPILER_VERSION` | const | `const COMPILER_VERSION = '0.0.0';` | src/emit.ts |
| `RUNTIME_VERSION` | const | `const RUNTIME_VERSION = '0.0.0';` | src/emit.ts |
| `emitAmbient` | function | `function emitAmbient(documents: readonly IrDocument[])` | src/emit.ts |
| `emitArtifact` | function | `function emitArtifact(document: IrDocument, schema: SchemaIndex, config: ResolvedConfig)` | src/emit.ts |
| `emitEnums` | function | `function emitEnums(schema: SchemaIndex)` | src/emit.ts |
| `emitIndex` | function | `function emitIndex(documents: readonly IrDocument[])` | src/emit.ts |
| `emitInputs` | function | `function emitInputs(schema: SchemaIndex)` | src/emit.ts |
| `emitManifest` | function | `function emitManifest(documents: readonly IrDocument[], schema: SchemaIndex, config: ResolvedConfig, persisted = false)` | src/emit.ts |
| `emitPropsFile` | function | `function emitPropsFile(documents: readonly IrDocument[])` | src/emit.ts |
| `emitRuntimeIndex` | function | `function emitRuntimeIndex(schema: SchemaIndex, config: ResolvedConfig)` | src/emit.ts |
| `emitSchemaFile` | function | `function emitSchemaFile(schema: SchemaIndex)` | src/emit.ts |
| `emitTree` | function | `function emitTree(documents: readonly IrDocument[], schema: SchemaIndex, config: ResolvedConfig, options: { readonly persisted?: boolean; readonly…` | src/emit.ts |
| `emitTsconfig` | function | `function emitTsconfig()` | src/emit.ts |
| `compileDocuments` | function | `async function compileDocuments(config: ResolvedConfig)` | src/generate.ts |
| `compileProject` | function | `async function compileProject(config: ResolvedConfig, options: GenerateOptions = {})` | src/generate.ts |
| `emitProject` | function | `async function emitProject(result: RunResult, options: GenerateOptions = {})` | src/generate.ts |
| `generate` | function | `async function generate(projectDirOrConfig: string \| ResolvedConfig \| FlammeConfig, options: GenerateOptions = {})` | src/generate.ts |
| `relativePath` | function | `function relativePath(config: ResolvedConfig, absolute: string)` | src/generate.ts |
| `CodegenResult` | interface | `interface CodegenResult { readonly artifacts: readonly CompiledArtifact[]; readonly diagnostics: readonly Diagnostic[]; readonly written: readonly…` | src/generate.ts |
| `CompiledArtifact` | interface | `interface CompiledArtifact { readonly name: string; readonly kind: IrDocument['kind']; readonly hash: string; readonly raw: string; readonly file:…` | src/generate.ts |
| `CompiledProject` | interface | `interface CompiledProject { readonly documents: readonly IrDocument[]; readonly diagnostics: readonly Diagnostic[]; readonly schema: SchemaIndex \|…` | src/generate.ts |
| `GenerateOptions` | interface | `interface GenerateOptions { readonly files?: readonly string[]; readonly update?: boolean; readonly check?: boolean; readonly persisted?: boolean;…` | src/generate.ts |
| `emitPropsModule` | function | `function emitPropsModule(fragments: readonly FragmentPropSpec[], options: EmitPropsOptions = {})` | src/props.ts |
| `fragmentPropName` | function | `function fragmentPropName(rootType: string)` | src/props.ts |
| `EmitPropsOptions` | interface | `interface EmitPropsOptions { readonly artifactModule?: (name: string) => string; }` | src/props.ts |
| `FragmentPropSpec` | interface | `interface FragmentPropSpec { readonly name: string; readonly rootType: string; }` | src/props.ts |
| `artifactTypeNames` | function | `function artifactTypeNames(name: string, kind: ArtifactKind)` | src/inspect.ts |
| `explainDocument` | function | `function explainDocument(document: IrDocument, schema: SchemaIndex)` | src/inspect.ts |
| `explainDocumentOf` | function | `async function explainDocumentOf(config: ResolvedConfig, name: string, options: { readonly fragment?: boolean } = {})` | src/inspect.ts |
| `findFragmentReferences` | function | `function findFragmentReferences(fragment: string, documents: readonly IrDocument[])` | src/inspect.ts |
| `findReferences` | function | `async function findReferences(config: ResolvedConfig, fragment: string)` | src/inspect.ts |
| `DocumentExplanation` | interface | `interface DocumentExplanation { readonly name: string; readonly kind: ArtifactKind; readonly rootType: string; readonly hash: string; readonly…` | src/inspect.ts |
| `ExplainKey` | interface | `interface ExplainKey { readonly path: readonly string[]; readonly type: string; readonly fields: readonly string[]; readonly injected: boolean; }` | src/inspect.ts |
| `ExplainList` | interface | `interface ExplainList { readonly name: string; readonly type: string; readonly connection: boolean; }` | src/inspect.ts |
| `ExplainResult` | interface | `interface ExplainResult { readonly explanation?: DocumentExplanation; readonly names: readonly string[]; readonly diagnostics: readonly Diagnostic[];…` | src/inspect.ts |
| `ExplainSelection` | interface | `interface ExplainSelection { readonly key: string; readonly kind: 'field' \| 'fragment' \| 'inline'; readonly type: string; readonly modifiers: string;…` | src/inspect.ts |
| `ExplainVariable` | interface | `interface ExplainVariable { readonly name: string; readonly type: string; readonly hasDefault: boolean; }` | src/inspect.ts |
| `FragmentDefinitionSite` | interface | `interface FragmentDefinitionSite { readonly file: string; readonly line: number; readonly column: number; readonly onType: string; }` | src/inspect.ts |
| `FragmentReferences` | interface | `interface FragmentReferences { readonly fragment: string; readonly definition?: FragmentDefinitionSite; readonly references: readonly…` | src/inspect.ts |
| `FragmentSpreadSite` | interface | `interface FragmentSpreadSite { readonly document: string; readonly kind: ArtifactKind; readonly file: string; readonly line: number; readonly column:…` | src/inspect.ts |
| `ReferencesResult` | interface | `interface ReferencesResult extends FragmentReferences { readonly diagnostics: readonly Diagnostic[]; }` | src/inspect.ts |
| `artifactModulePath` | function | `function artifactModulePath(name: string)` | src/naming.ts |
| `base36` | function | `function base36(value: number, length: number)` | src/naming.ts |
| `canonicalJson` | function | `function canonicalJson(value: GraphQLValue \| Readonly<Record<string, GraphQLValue>>)` | src/naming.ts |
| `cloneFragmentName` | function | `function cloneFragmentName(name: string, args: Readonly<Record<string, GraphQLValue>>)` | src/naming.ts |
| `fnv1a32` | function | `function fnv1a32(input: string)` | src/naming.ts |
| `isIdentifier` | function | `function isIdentifier(name: string)` | src/naming.ts |
| `hashDocument` | function | `function hashDocument(raw: string)` | src/hash.ts |
| `PERSISTED_ID_RULE` | const | `const PERSISTED_ID_RULE = 'sha256(raw)';` | src/persisted.ts |
| `PERSISTED_MANIFEST_FILE` | const | `const PERSISTED_MANIFEST_FILE = 'persisted.json';` | src/persisted.ts |
| `buildPersistedManifest` | function | `function buildPersistedManifest(documents: readonly IrDocument[], compiler: string)` | src/persisted.ts |
| `emitPersistedManifest` | function | `function emitPersistedManifest(documents: readonly IrDocument[], compiler: string)` | src/persisted.ts |
| `persistedIdDrift` | function | `function persistedIdDrift(documents: readonly IrDocument[], committed: string \| undefined)` | src/persisted.ts |
| `persistedIdMap` | function | `function persistedIdMap(documents: readonly IrDocument[])` | src/persisted.ts |
| `persistedIdOf` | function | `function persistedIdOf(document: IrDocument)` | src/persisted.ts |
| `persistedManifestDiagnostic` | function | `function persistedManifestDiagnostic(documents: readonly IrDocument[], path: string, committed: string \| undefined)` | src/persisted.ts |
| `PersistedManifest` | interface | `interface PersistedManifest { readonly format: 'flamme-persisted-query-manifest'; readonly version: 1; readonly idRule: typeof PERSISTED_ID_RULE;…` | src/persisted.ts |
| `PersistedOperation` | interface | `interface PersistedOperation { readonly id: string; readonly name: string; readonly type: Exclude<ArtifactKind, 'fragment'>; readonly body: string; }` | src/persisted.ts |
| `buildLineIndex` | function | `function buildLineIndex(text: string)` | src/offsets.ts |
| `columnAt` | function | `function columnAt(lineIndex: readonly number[], offset: number)` | src/offsets.ts |
| `lineAt` | function | `function lineAt(lineIndex: readonly number[], offset: number)` | src/offsets.ts |
| `locationAt` | function | `function locationAt(text: string, file: string, offset: number, length = 1)` | src/offsets.ts |
| `nodeRange` | function | `function nodeRange(node: { readonly loc?: { readonly start: number; readonly end: number } \| undefined }, text: string)` | src/offsets.ts |
| `toPosix` | function | `function toPosix(path: string)` | src/offsets.ts |
| `expandBraces` | function | `function expandBraces(pattern: string)` | src/glob.ts |
| `globToRegExp` | function | `function globToRegExp(pattern: string)` | src/glob.ts |
| `matchesAny` | function | `function matchesAny(patterns: readonly string[], path: string)` | src/glob.ts |
| `matchesGlob` | function | `function matchesGlob(pattern: string, path: string)` | src/glob.ts |
| `walkFiles` | function | `async function walkFiles(root: string, include: readonly string[], exclude: readonly string[], diagnostics: Diagnostic[] = [], reportFile =…` | src/glob.ts |
| `DiscoveredFile` | interface | `interface DiscoveredFile { readonly absolute: string; readonly relative: string; }` | src/glob.ts |
| `version` | const | `const COMPILER_VERSION = '0.0.0';` | src/emit.ts |

## `@flamme/runtime`

The client, document store, plugin pipeline and normalized cache. Framework-agnostic and free of workspace dependencies.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `isLoaded` | function | `function isLoaded<T>(value: T)` | src/loading.ts |
| `isLoadingFrame` | function | `function isLoadingFrame(value: unknown)` | src/loading.ts |
| `isPending` | function | `function isPending<T>(value: T)` | src/loading.ts |
| `LOADING_FRAME` | const | `const LOADING_FRAME: unique symbol = Symbol.for('flamme.loadingFrame');` | src/loading.ts |
| `markLoadingFrame` | function | `function markLoadingFrame<T extends object>(frame: T)` | src/loading.ts |
| `Pending` | class | `class Pending { declare private readonly __brand: typeof brand; private constructor() {} static { pendingValue = new Pending();…` | src/loading.ts |
| `PendingValue` | const | `const PendingValue: Pending = pendingValue;` | src/loading.ts |
| `advanceDeferredState` | function | `function advanceDeferredState(current: DeferredState, artifact: Artifact, patch: IncrementalPatch)` | src/incremental.ts |
| `applyIncrementalPatch` | function | `function applyIncrementalPatch(cache: Cache, artifact: Artifact, variables: Variables, patch: IncrementalPatch)` | src/incremental.ts |
| `cacheDeferredState` | function | `function cacheDeferredState(cache: Cache, artifact: Artifact, variables: Variables)` | src/incremental.ts |
| `deferKeys` | function | `function deferKeys(selection: SubscriptionSelection, spec: DeferredSpec)` | src/incremental.ts |
| `deferredLabels` | function | `function deferredLabels(artifact: Artifact)` | src/incremental.ts |
| `initialDeferredState` | function | `function initialDeferredState(artifact: Artifact, variables: Variables, hasNext: boolean)` | src/incremental.ts |
| `insertItems` | function | `function insertItems(current: unknown, items: readonly unknown[], startIndex: number \| undefined)` | src/incremental.ts |
| `isDeferred` | function | `function isDeferred(result: { readonly deferred?: DeferredState \| undefined }, label: string)` | src/incremental.ts |
| `matchDeferred` | function | `function matchDeferred(specs: readonly DeferredSpec[], patch: IncrementalPatch)` | src/incremental.ts |
| `NO_DEFERRED` | const | `const NO_DEFERRED: DeferredState = Object.freeze({});` | src/incremental.ts |
| `IncrementalPatch` | interface | `interface IncrementalPatch { readonly path: readonly (string \| number)[]; readonly data?: Readonly<Record<string, unknown>> \| null; readonly items?:…` | src/incremental.ts |
| `PatchOutcome` | interface | `interface PatchOutcome { readonly applied: boolean; readonly missingPath: boolean; readonly patch: IncrementalPatch; }` | src/incremental.ts |
| `boundaryOf` | function | `function boundaryOf(contentType: string)` | src/network/incremental.ts |
| `INCREMENTAL_ACCEPT` | const | `const INCREMENTAL_ACCEPT = 'multipart/mixed; deferSpec=20220824, application/json';` | src/network/incremental.ts |
| `isMultipart` | function | `function isMultipart(response: Response)` | src/network/incremental.ts |
| `normalizePart` | function | `function normalizePart(value: unknown, pending: Map<string, PendingTarget>)` | src/network/incremental.ts |
| `readMultipartResponse` | function | `async function readMultipartResponse(response: Response)` | src/network/incremental.ts |
| `readTransportResponse` | function | `async function readTransportResponse(response: Response, classifyJson: (response: Response, text: string) => TransportResponse)` | src/network/incremental.ts |
| `IncrementalPart` | interface | `interface IncrementalPart { readonly data?: unknown; readonly errors?: readonly GraphQLResponseError[]; readonly extensions?: Readonly<Record<string,…` | src/network/incremental.ts |
| `fragmentKey` | const | `const fragmentKey = ' $fragments';` | src/mask.ts |
| `hasFragment` | function | `function hasFragment(value: unknown, name: string)` | src/mask.ts |
| `isFragmentRef` | function | `function isFragmentRef(value: unknown)` | src/mask.ts |
| `REQUIRED_MISSING_TYPENAME` | const | `const REQUIRED_MISSING_TYPENAME = "@required field missing; don't match this";` | src/required.ts |
| `ClientDisposedError` | class | `class ClientDisposedError extends FlammeRuntimeError { readonly code = 'FLM4006'; constructor(message: string, options: FlammeRuntimeErrorOptions =…` | src/errors.ts |
| `FrozenSnapshotError` | class | `class FrozenSnapshotError extends FlammeRuntimeError { readonly code = 'FLM4008'; readonly recordId: RecordId; constructor(message: string, recordId:…` | src/errors.ts |
| `GraphQLHttpError` | class | `class GraphQLHttpError extends FlammeRuntimeError { readonly code = 'FLM3003'; readonly status: number; readonly body: string; constructor(message:…` | src/errors.ts |
| `FlammeRuntimeError` | class | `abstract class FlammeRuntimeError extends Error { abstract readonly code: `FLM${number}`; declare readonly hint?: string; protected…` | src/errors.ts |
| `HttpError` | class | `class HttpError extends FlammeRuntimeError { readonly code = 'FLM3002'; readonly status: number; readonly body: string; constructor(message: string,…` | src/errors.ts |
| `MaskedFieldReadError` | class | `class MaskedFieldReadError extends FlammeRuntimeError { readonly code = 'FLM4007'; readonly field: string; readonly recordId: RecordId;…` | src/errors.ts |
| `MissingFragmentSpreadError` | class | `class MissingFragmentSpreadError extends FlammeRuntimeError { readonly code = 'FLM4002'; readonly fragment: string; readonly parent: RecordId;…` | src/errors.ts |
| `MissingRecordError` | class | `class MissingRecordError extends FlammeRuntimeError { readonly code = 'FLM4001'; readonly type: string; constructor(message: string, type: string,…` | src/errors.ts |
| `NetworkError` | class | `class NetworkError extends FlammeRuntimeError { readonly code = 'FLM3001'; declare readonly cause?: unknown; constructor(message: string, options:…` | src/errors.ts |
| `SnapshotVersionMismatchError` | class | `class SnapshotVersionMismatchError extends FlammeRuntimeError { readonly code = 'FLM4005'; readonly found: number; readonly expected = 1;…` | src/errors.ts |
| `SubscriptionTransportError` | class | `class SubscriptionTransportError extends FlammeRuntimeError { readonly code = 'FLM3004'; constructor(message: string, options:…` | src/errors.ts |
| `UnknownListError` | class | `class UnknownListError extends FlammeRuntimeError { readonly code = 'FLM4003'; readonly list: string; constructor(message: string, list: string,…` | src/errors.ts |
| `UnknownPaginationError` | class | `class UnknownPaginationError extends FlammeRuntimeError { readonly code = 'FLM4004'; readonly artifact: string; constructor(message: string,…` | src/errors.ts |
| `Artifact` | interface | `interface Artifact< K extends ArtifactKind = ArtifactKind, TData = unknown, TInput = unknown, TKey = unknown, > { readonly name: string; readonly…` | src/artifact.ts |
| `ArtifactData` | type | `type ArtifactData<A> = A extends { readonly __data?: infer D } ? D : never;` | src/artifact.ts |
| `ArtifactInput` | type | `type ArtifactInput<A> = A extends { readonly __input?: infer I } ? I : never;` | src/artifact.ts |
| `ArtifactKey` | type | `type ArtifactKey<A> = A extends { readonly __key?: infer K } ? K : never;` | src/artifact.ts |
| `ArtifactKind` | type | `type ArtifactKind = 'query' \| 'fragment' \| 'mutation' \| 'subscription';` | src/artifact.ts |
| `CachePolicy` | type | `type CachePolicy = 'CacheOrNetwork' \| 'NetworkOnly' \| 'CacheAndNetwork' \| 'CacheOnly';` | src/artifact.ts |
| `DataSource` | type | `type DataSource = 'cache' \| 'network' \| 'partial' \| 'optimistic';` | src/artifact.ts |
| `DeferredSpec` | interface | `interface DeferredSpec { readonly label: string; readonly path: readonly string[]; readonly kind: 'fragment' \| 'list'; readonly if?: GraphQLValue;…` | src/artifact.ts |
| `DeferredState` | type | `type DeferredState = Readonly<Record<string, DeferredStatus>>;` | src/artifact.ts |
| `DeferredStatus` | type | `type DeferredStatus = 'pending' \| 'ready';` | src/artifact.ts |
| `DirectiveSpec` | interface | `interface DirectiveSpec { readonly name: string; readonly arguments: Readonly<Record<string, GraphQLValue>>; }` | src/artifact.ts |
| `FieldSpec` | interface | `interface FieldSpec { readonly type: string; readonly modifiers: string; readonly keyRaw: string; readonly selection?: SubscriptionSelection;…` | src/artifact.ts |
| `FragmentKey` | type | `type FragmentKey = string;` | src/artifact.ts |
| `FragmentMarker` | type | `type FragmentMarker = Readonly<Record<string, FragmentReference>>;` | src/artifact.ts |
| `FragmentRef` | type | `type FragmentRef = FragmentReference;` | src/artifact.ts |
| `FragmentReference` | interface | `interface FragmentReference { readonly parent: RecordId; readonly variables: Variables; }` | src/artifact.ts |
| `FragmentSpec` | interface | `interface FragmentSpec { readonly arguments: Readonly<Record<string, GraphQLValue>>; readonly loading?: boolean; readonly when?: readonly…` | src/artifact.ts |
| `FrameKey` | interface | `interface FrameKey { readonly ' $loadingFrame'?: undefined; }` | src/artifact.ts |
| `GraphQLValue` | type | `type GraphQLValue = \| { readonly kind: 'Variable'; readonly name: string } \| { readonly kind: 'IntValue' \| 'FloatValue'; readonly value: string } \| {…` | src/artifact.ts |
| `Incremental` | type | `type Incremental<T> = T \| { [P in keyof T]?: P extends ' $fragments' \| '__typename' ? T[P] : never; };` | src/artifact.ts |
| `InputObject` | interface | `interface InputObject { readonly fields: Readonly<Record<string, string>>; readonly types: Readonly<Record<string, Readonly<Record<string,…` | src/artifact.ts |
| `ListOperation` | interface | `interface ListOperation { readonly action: 'insert' \| 'remove' \| 'delete' \| 'toggle' \| 'modify' \| 'upsert'; readonly list: string; readonly…` | src/artifact.ts |
| `ListSpec` | interface | `interface ListSpec { readonly name: string; readonly connection: boolean; readonly type: string; readonly includeListID?: boolean; }` | src/artifact.ts |
| `LoadingSpec` | interface | `interface LoadingSpec { readonly kind: 'value' \| 'continue'; readonly list?: { readonly depth: number; readonly count: number }; }` | src/artifact.ts |
| `PaginationSpec` | interface | `interface PaginationSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly…` | src/artifact.ts |
| `RecordId` | type | `type RecordId = string;` | src/artifact.ts |
| `RefetchSpec` | interface | `interface RefetchSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly…` | src/artifact.ts |
| `SubscriptionSelection` | interface | `interface SubscriptionSelection { readonly fields?: Readonly<Record<string, FieldSpec>>; readonly fragments?: Readonly<Record<string, FragmentSpec>>;…` | src/artifact.ts |
| `Variables` | type | `type Variables = Readonly<Record<string, unknown>>;` | src/artifact.ts |
| `WhenCondition` | interface | `interface WhenCondition { readonly variable: string; readonly polarity: boolean; }` | src/artifact.ts |
| `LoadedBranchOf` | type | `type LoadedBranchOf<T> = Exclude<T, { readonly ' $loadingFrame': true }>;` | src/loading.ts |
| `LoadingType` | type | `type LoadingType = Pending;` | src/loading.ts |
| `Client` | class | `class Client { readonly cache: Cache; readonly config: ResolvedClientConfig; constructor(config: ClientConfig) { const cache = config.cache ?? new…` | src/client.ts |
| `clientRequests` | function | `function clientRequests(client: Client)` | src/client.ts |
| `createClient` | function | `function createClient(config: ClientConfig)` | src/client.ts |
| `isClientDisposed` | function | `function isClientDisposed(client: Client)` | src/client.ts |
| `pluginsFor` | function | `function pluginsFor(client: Client, kind: ArtifactKind)` | src/client.ts |
| `ClientConfig` | interface | `interface ClientConfig { readonly fetch: TransportFn; readonly subscribe?: SubscribeFn; readonly cache?: Cache; readonly plugins?: readonly…` | src/client.ts |
| `GraphQLResponseError` | interface | `interface GraphQLResponseError { readonly message: string; readonly path?: readonly (string \| number)[]; readonly locations?: readonly { readonly…` | src/client.ts |
| `MutationOptions` | interface | `interface MutationOptions { readonly variables: Variables; readonly optimistic?: Readonly<Record<string, unknown>>; readonly signal?: AbortSignal; }` | src/client.ts |
| `ObserveOptions` | interface | `interface ObserveOptions<TData> { readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables; readonly initialValue?: TData \|…` | src/client.ts |
| `PersistedQueryConfig` | type | `type PersistedQueryConfig = boolean \| PersistedQueryOptions;` | src/client.ts |
| `PersistedQueryOptions` | interface | `interface PersistedQueryOptions { readonly retryOnNotFound?: boolean; }` | src/client.ts |
| `PersistedQuerySpec` | interface | `interface PersistedQuerySpec { readonly mode: 'apq'; readonly hash: string; readonly sendDocument: boolean; readonly retryOnNotFound: boolean; }` | src/client.ts |
| `QueryOptions` | interface | `interface QueryOptions { readonly variables?: Variables; readonly policy?: CachePolicy; readonly setup?: boolean; readonly signal?: AbortSignal;…` | src/client.ts |
| `ResolvedClientConfig` | interface | `interface ResolvedClientConfig extends ClientConfig { readonly cache: Cache; readonly plugins: readonly ClientPlugin[]; readonly cachePolicy:…` | src/client.ts |
| `ResolvedPersistedQueryConfig` | interface | `interface ResolvedPersistedQueryConfig { readonly mode: 'apq'; readonly retryOnNotFound: boolean; }` | src/client.ts |
| `SubscribeFn` | type | `type SubscribeFn = (request: TransportRequest, handlers: { readonly next: (value: TransportResponse) => void; readonly error: (error: unknown) =>…` | src/client.ts |
| `SubscriptionHandlers` | interface | `interface SubscriptionHandlers<TData = unknown> { next(result: QueryResult<TData>): void; open?(): void; close?(): void; }` | src/client.ts |
| `TransportFn` | type | `type TransportFn = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>;` | src/client.ts |
| `TransportRequest` | interface | `interface TransportRequest { readonly query: string; readonly operationName: string; readonly hash: string; readonly variables:…` | src/client.ts |
| `TransportResponse` | interface | `interface TransportResponse { readonly data?: Readonly<Record<string, unknown>> \| null; readonly errors?: readonly GraphQLResponseError[] \| null;…` | src/client.ts |
| `cleanupPlugins` | function | `function cleanupPlugins<TData>(plugins: readonly ClientPlugin[], ctx: RequestContext<TData> \| null)` | src/pipeline.ts |
| `createRequestContext` | function | `function createRequestContext<TData>(init: RequestContextInit<TData>)` | src/pipeline.ts |
| `requestStateOf` | function | `function requestStateOf<TData>(ctx: RequestContext<TData>)` | src/pipeline.ts |
| `runPipeline` | function | `async function runPipeline<TData>(plugins: readonly ClientPlugin[], ctx: RequestContext<TData>, options: { readonly setup?: boolean } = {})` | src/pipeline.ts |
| `REQUEST_STATE` | const | `const REQUEST_STATE: unique symbol = Symbol.for('flamme.requestState');` | src/pipeline.ts |
| `ClientPlugin` | interface | `interface ClientPlugin { readonly name: string; start?(ctx: RequestContext): void \| Promise<void>; beforeNetwork?(ctx: RequestContext): void \|…` | src/pipeline.ts |
| `PipelineStage` | type | `type PipelineStage = 'start' \| 'beforeNetwork' \| 'network' \| 'afterNetwork' \| 'end';` | src/pipeline.ts |
| `RequestContext` | interface | `interface RequestContext<TData = unknown> { readonly client: Client; readonly cache: Cache; readonly artifact: Artifact<ArtifactKind, TData>;…` | src/pipeline.ts |
| `RequestState` | interface | `interface RequestState<TData = unknown> { readonly requestVariables: Variables; readonly storeVariables: Variables; readonly pageRequest: boolean;…` | src/pipeline.ts |
| `createQueryLifecycle` | function | `function createQueryLifecycle<TData>(options: QueryLifecycleOptions<TData>)` | src/lifecycle.ts |
| `DefaultQueryLifecycle` | interface | `interface DefaultQueryLifecycle<TData = unknown> extends QueryLifecycle<TData> {}` | src/lifecycle.ts |
| `isStoreLifecycle` | function | `function isStoreLifecycle<TData>(lifecycle: QueryLifecycle<TData>)` | src/lifecycle.ts |
| `QueryLifecycle` | interface | `interface QueryLifecycle<TData = unknown> { readonly result: QueryResult<TData>; readonly snapshot: unknown; subscribe(listener: (result:…` | src/lifecycle.ts |
| `QueryLifecycleOptions` | interface | `interface QueryLifecycleOptions<TData> { readonly client: Client; readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables;…` | src/lifecycle.ts |
| `RequestOutcome` | interface | `interface RequestOutcome<TData> { readonly result: QueryResult<TData>; readonly failure: unknown; readonly aborted: boolean; readonly abortReason:…` | src/lifecycle.ts |
| `StoreLifecycle` | interface | `interface StoreLifecycle<TData = unknown> extends QueryLifecycle<TData> { setResult(value: QueryResult<TData>): void; }` | src/lifecycle.ts |
| `DocumentStore` | class | `class DocumentStore<TData = unknown> { readonly #client: Client; readonly #lifecycle: QueryLifecycle<TData>; readonly #policy: CachePolicy \|…` | src/store.ts |
| `DocumentStoreOptions` | interface | `interface DocumentStoreOptions<TData> { readonly client: Client; readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables;…` | src/store.ts |
| `SendOptions` | interface | `interface SendOptions { readonly variables?: Variables; readonly policy?: CachePolicy; readonly setup?: boolean; readonly silenceEcho?: boolean;…` | src/store.ts |
| `QueryResult` | interface | `interface QueryResult<TData = unknown> { readonly data: TData \| null; readonly errors: readonly GraphQLResponseError[] \| null; readonly fetching:…` | src/result.ts |
| `DisposalStack` | class | `class DisposalStack { readonly #entries: (() => void)[] = []; #disposed = false; #error: unknown; push(dispose: () => void): void { if…` | src/disposal.ts |
| `RequestRegistry` | class | `class RequestRegistry { readonly #entries = new Map<string, InFlightRequest<unknown>>(); create<TData>(key: string, requestId: number, controller:…` | src/requests.ts |
| `dedupeConfigOf` | function | `function dedupeConfigOf(artifact: Artifact)` | src/requests.ts |
| `requestKey` | function | `function requestKey(artifact: Artifact, variables: Variables)` | src/requests.ts |
| `resolveCachePolicy` | function | `function resolveCachePolicy(explicit: CachePolicy \| undefined, artifact: Artifact, fallback: CachePolicy)` | src/requests.ts |
| `stableStringify` | function | `function stableStringify(value: unknown)` | src/requests.ts |
| `DedupeConfig` | interface | `interface DedupeConfig { readonly cancelFirst: boolean; readonly match: 'variables' \| 'all'; }` | src/requests.ts |
| `InFlightRequest` | interface | `interface InFlightRequest<TData> { readonly key: string; readonly controller: AbortController; readonly promise: Promise<QueryResult>; readonly…` | src/requests.ts |
| `CACHE_MISS` | const | `const CACHE_MISS: GraphQLResponseError = Object.freeze({ message: 'CacheMiss' });` | src/plugins/cache.ts |
| `applyOperations` | function | `function applyOperations(cache: Cache, artifact: Artifact, data: unknown, variables: Variables, layer: CacheLayer)` | src/plugins/mutation.ts |
| `cachePlugin` | function | `function cachePlugin()` | src/plugins/cache.ts |
| `defaultPlugins` | function | `function defaultPlugins(kind: ArtifactKind, options: DefaultPluginsOptions = {})` | src/plugins/index.ts |
| `fetchPlugin` | function | `function fetchPlugin()` | src/plugins/fetch.ts |
| `fragmentPlugin` | function | `function fragmentPlugin()` | src/plugins/fragment.ts |
| `isAbortError` | function | `function isAbortError(error: unknown, signal: AbortSignal)` | src/plugins/fetch.ts |
| `isCacheMiss` | function | `function isCacheMiss(error: GraphQLResponseError)` | src/plugins/cache.ts |
| `kindPlugin` | function | `function kindPlugin(kind: ArtifactKind)` | src/plugins/index.ts |
| `mutationPlugin` | function | `function mutationPlugin()` | src/plugins/mutation.ts |
| `queryPlugin` | function | `function queryPlugin()` | src/plugins/query.ts |
| `requiresNetwork` | function | `function requiresNetwork(policy: CachePolicy, read: DocumentRead<unknown> \| null)` | src/plugins/cache.ts |
| `subscriptionPlugin` | function | `function subscriptionPlugin()` | src/plugins/subscription.ts |
| `throwOnError` | function | `function throwOnError(options: ThrowOnErrorOptions = {})` | src/plugins/throwOnError.ts |
| `DefaultPluginsOptions` | interface | `interface DefaultPluginsOptions { readonly userPlugins?: readonly ClientPlugin[]; readonly throwOnError?: boolean; }` | src/plugins/index.ts |
| `ThrowOnErrorOptions` | interface | `interface ThrowOnErrorOptions { readonly enabled?: boolean; }` | src/plugins/throwOnError.ts |
| `createFetchTransport` | function | `function createFetchTransport(options: FetchTransportOptions)` | src/network/transport.ts |
| `isPersistedQueryMiss` | function | `function isPersistedQueryMiss(payload: unknown)` | src/network/transport.ts |
| `FetchLike` | type | `type FetchLike = (input: string, init: RequestInit) => Promise<Response>;` | src/network/transport.ts |
| `FetchTransportOptions` | interface | `interface FetchTransportOptions { readonly url: string; readonly fetch?: FetchLike; readonly headers?: Readonly<Record<string, string>>; readonly…` | src/network/transport.ts |
| `createWebSocketTransport` | function | `function createWebSocketTransport(options: WebSocketTransportOptions)` | src/network/websocket.ts |
| `SubscriptionTransport` | interface | `interface SubscriptionTransport extends SubscribeFn { dispose(): void; readonly disposed: boolean; readonly connected: boolean; readonly active:…` | src/network/websocket.ts |
| `WebSocketEventLike` | interface | `interface WebSocketEventLike { readonly data?: unknown; readonly code?: number; readonly reason?: string; readonly wasClean?: boolean; readonly…` | src/network/websocket.ts |
| `WebSocketFactory` | type | `type WebSocketFactory = (url: string, protocols: readonly string[]) => WebSocketLike;` | src/network/websocket.ts |
| `WebSocketLike` | interface | `interface WebSocketLike { readonly readyState: number; send(data: string): void; close(code?: number, reason?: string): void; addEventListener(type:…` | src/network/websocket.ts |
| `WebSocketTransportOptions` | interface | `interface WebSocketTransportOptions { readonly url: string \| ((request: TransportRequest) => string); readonly createSocket?: WebSocketFactory;…` | src/network/websocket.ts |
| `isOptimisticId` | function | `function isOptimisticId(value: unknown)` | src/optimistic.ts |
| `OPTIMISTIC_ID_PREFIX` | const | `const OPTIMISTIC_ID_PREFIX = '@@optimistic:';` | src/optimistic.ts |
| `OptimisticKeySite` | interface | `interface OptimisticKeySite { readonly path: readonly (string \| number)[]; readonly type: string; readonly value: string; }` | src/optimistic.ts |
| `marshalInputs` | function | `function marshalInputs<TData>(artifact: Artifact<ArtifactKind, TData>, variables: Variables = {})` | src/variables.ts |
| `devWarn` | function | `function devWarn(message: string, hint?: string)` | src/dev.ts |
| `isProduction` | function | `function isProduction()` | src/dev.ts |
| `readDocument` | function | `function readDocument<TData>(cache: Cache, artifact: Artifact<ArtifactKind, TData>, variables: Variables, options: ReadDocumentOptions = {})` | src/reader.ts |
| `reportPartial` | function | `function reportPartial(partial: boolean, partialAllowed: boolean)` | src/reader.ts |
| `writeDocument` | function | `function writeDocument(cache: Cache, artifact: Artifact, data: unknown, variables: Variables, options: WriteDocumentOptions = {})` | src/reader.ts |
| `ROOT_RECORD` | const | `const ROOT_RECORD: RecordId = '_ROOT_';` | src/reader.ts |
| `DocumentRead` | interface | `interface DocumentRead<TData> { readonly data: TData \| null; readonly partial: boolean; readonly stale: boolean; readonly hasData: boolean; }` | src/reader.ts |
| `ReadDocumentOptions` | interface | `interface ReadDocumentOptions { readonly parent?: RecordId; readonly loading?: boolean; readonly previous?: unknown; readonly layer?: CacheLayer; }` | src/reader.ts |
| `WriteDocumentOptions` | interface | `interface WriteDocumentOptions { readonly parent?: RecordId; readonly layer?: CacheLayer; readonly applyUpdates?: readonly ('append' \| 'prepend')[]; }` | src/reader.ts |
| `Cache` | class | `class Cache { readonly config: CacheConfig; readonly storage = new InMemoryStorage(); readonly lists: ListManager; readonly subscriptions:…` | src/cache/index.ts |
| `CacheSubscriptions` | class | `class CacheSubscriptions { readonly #entries = new Map<FragmentKey, Entry>(); readonly #fieldSubs = new Map<RecordId, Map<string,…` | src/cache/subscriptions.ts |
| `GarbageCollector` | class | `class GarbageCollector { readonly #maxRecords: number; readonly #records: (() => Iterable<RecordId>) \| undefined; readonly #pins: (() =>…` | src/cache/gc.ts |
| `InMemoryStorage` | class | `class InMemoryStorage { readonly layers: CacheLayer[] = []; constructor() { const base = emptyLayer(0, false); this.layers.push(base);…` | src/cache/storage.ts |
| `ListManager` | class | `class ListManager { readonly #storage: InMemoryStorage; readonly #onChange: ((refs: readonly FieldRef[]) => void) \| undefined; readonly…` | src/cache/lists.ts |
| `StaleManager` | class | `class StaleManager { readonly #clock: () => number; readonly #typeIndex: (() => ReadonlyMap<string, ReadonlySet<RecordId>>) \| undefined; readonly…` | src/cache/stale.ts |
| `computeID` | function | `function computeID(config: CacheConfig, type: string, data: unknown)` | src/cache/keys.ts |
| `computeKey` | function | `function computeKey(field: string, args?: Readonly<Record<string, GraphQLValue>>)` | src/cache/keys.ts |
| `cursorHandlers` | function | `function cursorHandlers(artifact: Artifact, client: Client)` | src/cache/pages.ts |
| `evaluateKey` | function | `function evaluateKey(keyRaw: string, variables: Variables)` | src/cache/keys.ts |
| `extractPageInfo` | function | `function extractPageInfo(data: unknown, path: readonly string[])` | src/cache/pages.ts |
| `keyFieldsForType` | function | `function keyFieldsForType(config: CacheConfig, type: string)` | src/cache/keys.ts |
| `CacheConfig` | interface | `interface CacheConfig { readonly keys?: Readonly<Record<string, readonly string[]>>; readonly defaultKeys?: readonly string[]; readonly scalars?:…` | src/cache.ts |
| `CacheLayer` | interface | `interface CacheLayer { readonly id: number; readonly optimistic: boolean; readonly fields: Map<string, Map<string, unknown>>; readonly links:…` | src/cache.ts |
| `CacheMessage` | type | `type CacheMessage = \| { readonly kind: 'update'; readonly data: unknown } \| { readonly kind: 'refetch'; readonly session?: unknown };` | src/cache.ts |
| `ConnectionSnapshot` | interface | `interface ConnectionSnapshot { readonly path: readonly string[]; readonly ids: readonly RecordId[]; readonly edges: readonly { readonly cursor:…` | src/cache.ts |
| `ListHandle` | interface | `interface ListHandle { readonly name: string; readonly type: string; readonly connection: boolean; insert(recordId: RecordId, position: 'first' \|…` | src/cache.ts |
| `ListSnapshot` | interface | `interface ListSnapshot { readonly name: string; readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[]; }` | src/cache.ts |
| `PageInfo` | interface | `interface PageInfo { readonly startCursor: string \| null; readonly endCursor: string \| null; readonly hasNextPage: boolean; readonly hasPreviousPage:…` | src/cache.ts |
| `ReadOptions` | interface | `interface ReadOptions { readonly selection: SubscriptionSelection; readonly parent?: RecordId; readonly variables?: Variables; readonly mask?:…` | src/cache.ts |
| `ReadResult` | interface | `interface ReadResult<TData> { readonly data: TData \| null; readonly partial: boolean; readonly stale: boolean; readonly hasData: boolean; readonly…` | src/cache.ts |
| `StorageSnapshot` | interface | `interface StorageSnapshot { readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>; readonly links: Readonly<…` | src/cache.ts |
| `SubscriptionSpec` | interface | `interface SubscriptionSpec { readonly key: FragmentKey; readonly rootType: string; readonly selection: SubscriptionSelection; readonly parentID:…` | src/cache.ts |
| `WriteOptions` | interface | `interface WriteOptions { readonly selection: SubscriptionSelection; readonly data: unknown; readonly parent?: RecordId; readonly variables?:…` | src/cache.ts |
| `WriteResult` | interface | `interface WriteResult { readonly records: readonly RecordId[]; readonly fields: readonly string[]; readonly dirty: readonly FragmentKey[]; }` | src/cache.ts |
| `PageKey` | type | `type PageKey = string;` | src/serialize.ts |
| `SerializedCache` | interface | `interface SerializedCache { readonly v: 1; readonly compiler: string; readonly records: Readonly<Record<RecordId, Readonly<Record<string,…` | src/serialize.ts |
| `SerializedPage` | interface | `interface SerializedPage { readonly path: readonly string[]; readonly ids: readonly RecordId[]; readonly edges: readonly { readonly cursor: string \|…` | src/serialize.ts |
| `FlammeRuntimeErrorOptions` | interface | `interface FlammeRuntimeErrorOptions { readonly hint?: string; readonly cause?: unknown; }` | src/errors.ts |

## `@flamme/vue`

The app plugin and the four composables, plus the runtime bindings a template needs.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `FLAMME_KEY` | const | `const FLAMME_KEY: InjectionKey<Client> = Symbol.for('flamme');` | src/client.ts |
| `FlammePlugin` | const | `const FlammePlugin: { install(app: App, options: FlammePluginOptions): void } = { install(app: App, options: FlammePluginOptions): void {…` | src/client.ts |
| `createFlamme` | function | `function createFlamme(options: FlammeOptions)` | src/client.ts |
| `useFlamme` | function | `function useFlamme()` | src/client.ts |
| `FlammeApp` | interface | `interface FlammeApp { readonly client: Client; readonly plugin: { install(app: App): void }; readonly scope: EffectScope; readonly local: LocalFirst…` | src/client.ts |
| `FlammeLocalOptions` | interface | `interface FlammeLocalOptions { readonly adapter?: LocalAdapter; readonly key?: string; readonly online?: OnlineSource; readonly retry?:…` | src/client.ts |
| `FlammeOptions` | interface | `interface FlammeOptions { readonly client?: Client; readonly createClient?: (config: ClientConfig) => Client; readonly fetch?: TransportFn; readonly…` | src/client.ts |
| `FlammePluginOptions` | interface | `interface FlammePluginOptions { readonly client: Client; }` | src/client.ts |
| `useSyncStatus` | function | `function useSyncStatus()` | src/sync.ts |
| `SyncStatusHandle` | interface | `interface SyncStatusHandle { readonly status: ShallowRef<LocalStatus>; readonly online: ComputedRef<boolean>; readonly pending: ComputedRef<number>;…` | src/sync.ts |
| `useQuery` | function | `function useQuery<A extends Artifact<'query'>>(artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>, options?: UseQueryOptions)` | src/query.ts |
| `QueryHandle` | interface | `interface QueryHandle<TData> { readonly data: ShallowRef<TData \| null>; readonly errors: ShallowRef<readonly GraphQLResponseError[] \| null>; readonly…` | src/query.ts |
| `UseQueryOptions` | interface | `interface UseQueryOptions { readonly policy?: CachePolicy; readonly enabled?: MaybeRefOrGetter<boolean>; readonly fetchOnMount?: boolean; readonly…` | src/query.ts |
| `useAwaitedQuery` | function | `async function useAwaitedQuery<A extends Artifact<'query'>>(artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>, options?: UseQueryOptions)` | src/ssr.ts |
| `useFragment` | function | `function useFragment<A extends Artifact<'fragment'>>(reference: MaybeRefOrGetter<ArtifactKey<A> \| null \| undefined>, artifact: A)` | src/fragment.ts |
| `FragmentHandle` | interface | `interface FragmentHandle<TData> { readonly data: ComputedRef<TData \| null>; readonly pending: ComputedRef<boolean>; readonly partial:…` | src/fragment.ts |
| `Deferred` | const | `const Deferred = defineComponent({ name: 'FlammeDeferred', props: { result: { type: Object as PropType<DeferredSource>, required: true }, label: {…` | src/deferred.ts |
| `useDeferred` | function | `function useDeferred(input: DeferredInput \| null \| undefined, label: string)` | src/deferred.ts |
| `DeferredBoundary` | interface | `interface DeferredBoundary { readonly status: ComputedRef<DeferredStatus>; readonly pending: ComputedRef<boolean>; readonly ready:…` | src/deferred.ts |
| `DeferredInput` | type | `type DeferredInput = DeferredSource \| (() => QueryResult \| DeferredSource);` | src/deferred.ts |
| `DeferredSource` | interface | `interface DeferredSource { readonly deferred: MaybeRefOrGetter<DeferredState>; readonly hasNext: MaybeRefOrGetter<boolean>; }` | src/deferred.ts |
| `useMutation` | function | `function useMutation<A extends Artifact<'mutation'>>(artifact: A)` | src/mutation.ts |
| `DeepPartial` | type | `type DeepPartial<T> = T extends readonly (infer U)[] ? readonly DeepPartial<U>[] : T extends object ? { readonly [K in keyof T]?: DeepPartial<T[K]> }…` | src/mutation.ts |
| `MutateOptions` | interface | `interface MutateOptions<TData, TInput> { readonly variables: TInput; readonly optimistic?: DeepPartial<TData>; readonly throwOnError?: boolean; }` | src/mutation.ts |
| `MutationHandle` | interface | `interface MutationHandle<TData, TInput> { mutate(options: MutateOptions<TData, TInput>): Promise<TData \| null>; readonly pending:…` | src/mutation.ts |
| `MutationOutcome` | type | `type MutationOutcome<TData> = \| { readonly status: 'confirmed'; readonly data: TData \| null } \| { readonly status: 'queued'; readonly id: string } \|…` | src/mutation.ts |
| `useSubscription` | function | `function useSubscription<A extends Artifact<'subscription'>>(artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>)` | src/subscription.ts |
| `SubscriptionHandle` | interface | `interface SubscriptionHandle<TData> { readonly data: ShallowRef<TData \| null>; readonly errors: ShallowRef<readonly GraphQLResponseError[] \| null>;…` | src/subscription.ts |

Re-exported from `@flamme/runtime`, documented in that section:

`Pending`, `PendingValue`, `isLoaded`, `isPending`, `fragmentKey`, `isFragmentRef`, `Artifact`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `CachePolicy`, `Client`, `DataSource`, `DeferredState`, `DeferredStatus`, `FragmentRef`, `FragmentReference`, `GraphQLResponseError`, `LoadedBranchOf`, `LoadingType`, `PageInfo`, `QueryResult`, `SerializedCache`, `Variables`.

## `@flamme/vite`

One `flamme()` call returning the SFC rewrite plugin and the codegen/HMR plugin, and the seams they are built from.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `flamme` | function | `function flamme(options: FlammePluginOptions = {})` | src/plugin.ts |
| `FlammePluginOptions` | interface | `interface FlammePluginOptions { readonly config?: FlammeConfig; readonly configFile?: string; readonly sfc?: 'auto' \| 'vize' \| 'vue-compiler';…` | src/options.ts |
| `ARTIFACT_UPDATE_EVENT` | const | `const ARTIFACT_UPDATE_EVENT = 'flamme:artifact-update';` | src/names.ts |
| `CODEGEN_PLUGIN_NAME` | const | `const CODEGEN_PLUGIN_NAME = 'vite:flamme';` | src/names.ts |
| `TRANSFORM_PLUGIN_NAME` | const | `const TRANSFORM_PLUGIN_NAME = 'vite:flamme:transform';` | src/names.ts |
| `VizeSeamError` | class | `class VizeSeamError extends Error { readonly code = 'FLM2004' as const; readonly hint: string \| undefined; constructor(message: string, options: {…` | src/errors.ts |
| `FLAMME_ALIAS` | const | `const FLAMME_ALIAS = '$flamme';` | src/aliases.ts |
| `flammeAliases` | function | `function flammeAliases(runtimeDir: string)` | src/aliases.ts |
| `injectAliases` | function | `function injectAliases(userConfig: UserConfigLike, runtimeDir: string)` | src/aliases.ts |
| `MANIFEST_RESOLVED_ID` | const | `const MANIFEST_RESOLVED_ID = '\0flamme:manifest';` | src/virtual.ts |
| `MANIFEST_VIRTUAL_ID` | const | `const MANIFEST_VIRTUAL_ID = 'virtual:flamme/manifest';` | src/virtual.ts |
| `splitId` | function | `function splitId(id: string)` | src/virtual.ts |
| `vizeCompiledFile` | function | `function vizeCompiledFile(id: string)` | src/virtual.ts |
| `VIZE_NATIVE_SPECIFIER` | const | `const VIZE_NATIVE_SPECIFIER = '@vizejs/native';` | src/analyzer.ts |
| `createVizeAnalyzer` | function | `function createVizeAnalyzer()` | src/analyzer.ts |
| `loadVizeNative` | function | `async function loadVizeNative(loader: ModuleLoader = defaultLoader)` | src/analyzer.ts |
| `readVizeVersion` | function | `async function readVizeVersion(resolveEntry: EntryResolver = defaultEntryResolver)` | src/analyzer.ts |
| `scriptBlocks` | function | `function scriptBlocks(source: string)` | src/analyzer.ts |
| `selectAnalyzer` | function | `async function selectAnalyzer(options: SelectAnalyzerOptions)` | src/analyzer.ts |
| `AnalyzerChoice` | interface | `interface AnalyzerChoice { readonly analyzer: SfcAnalyzer; readonly vizeVersion: string \| undefined; readonly reason: AnalyzerReason; }` | src/analyzer.ts |
| `AnalyzerReason` | type | `type AnalyzerReason = \| 'forced-vize' \| 'forced-vue-compiler' \| 'vize-installed' \| 'vize-not-installed' \| 'vize-not-in-plugin-list' \|…` | src/analyzer.ts |
| `ModuleLoader` | type | `type ModuleLoader = (specifier: string) => Promise<unknown>;` | src/analyzer.ts |
| `SelectAnalyzerOptions` | interface | `interface SelectAnalyzerOptions { readonly sfc?: 'auto' \| 'vize' \| 'vue-compiler'; readonly hasVizePlugin: boolean; readonly loader?: ModuleLoader;…` | src/analyzer.ts |
| `artifactSpecifier` | function | `function artifactSpecifier(record: ArtifactRecord)` | src/indexes.ts |
| `createArtifactIndex` | function | `function createArtifactIndex(records: readonly ArtifactRecord[])` | src/indexes.ts |
| `documentNameOf` | function | `function documentNameOf(text: string)` | src/indexes.ts |
| `indexFromCodegen` | function | `function indexFromCodegen(result: CodegenResult)` | src/indexes.ts |
| `indexFromManifest` | function | `async function indexFromManifest(projectDir: string, runtimeDir: string)` | src/indexes.ts |
| `ArtifactIndex` | interface | `interface ArtifactIndex { readonly size: number; readonly records: readonly ArtifactRecord[]; byName(name: string): ArtifactRecord \| undefined;…` | src/indexes.ts |
| `ArtifactRecord` | interface | `interface ArtifactRecord { readonly name: string; readonly artifactFile: string; readonly file?: string; readonly source?: string; }` | src/indexes.ts |
| `SKIP_GENERATE_ENV` | const | `const SKIP_GENERATE_ENV = 'FLAMME_SKIP_GENERATE';` | src/actions.ts |
| `createPluginState` | function | `function createPluginState(options: FlammePluginOptions = {})` | src/state.ts |
| `isOwnWrite` | function | `function isOwnWrite(state: PluginState, file: string)` | src/actions.ts |
| `runBuildStart` | function | `async function runBuildStart(state: PluginState, context: ErrorContextLike)` | src/actions.ts |
| `runConfig` | function | `async function runConfig(state: PluginState, userConfig: UserConfigLike)` | src/actions.ts |
| `runConfigResolved` | function | `async function runConfigResolved(state: PluginState, config: ResolvedConfigLike)` | src/actions.ts |
| `runConfigureServer` | function | `async function runConfigureServer(state: PluginState, server: DevServerLike, context: ErrorContextLike)` | src/actions.ts |
| `runHotUpdate` | function | `async function runHotUpdate(state: PluginState, event: HotUpdateLike)` | src/actions.ts |
| `runLoad` | function | `async function runLoad(state: PluginState, context: TransformContextLike, id: string)` | src/actions.ts |
| `runResolveId` | function | `function runResolveId(state: PluginState, id: string)` | src/actions.ts |
| `runTransform` | function | `async function runTransform(state: PluginState, context: TransformContextLike, code: string, id: string)` | src/actions.ts |
| `skipGenerateEnv` | function | `function skipGenerateEnv()` | src/actions.ts |
| `PluginState` | interface | `interface PluginState { readonly options: FlammePluginOptions; root: string; command: 'build' \| 'serve'; config: ResolvedConfig \| undefined;…` | src/state.ts |
| `createHmrRunner` | function | `function createHmrRunner(options: HmrRunnerOptions)` | src/hmr.ts |
| `ChangedArtifact` | interface | `interface ChangedArtifact { readonly path: string; readonly name: string; readonly hash: string; }` | src/hmr.ts |
| `HmrEvent` | interface | `interface HmrEvent { readonly file: string; readonly type: HmrEventType; }` | src/hmr.ts |
| `HmrRunner` | interface | `interface HmrRunner { ownership(file: string): Promise<Ownership>; enqueue(event: HmrEvent): void; flush(): Promise<void>; readonly pending: number; }` | src/hmr.ts |
| `Ownership` | type | `type Ownership = 'generated' \| 'owned' \| 'other';` | src/hmr.ts |
| `rewriteFile` | function | `function rewriteFile(source: string, options: RewriteOptions)` | src/rewrite.ts |
| `RewriteDocument` | interface | `interface RewriteDocument { readonly name: string; readonly local: string; readonly surface: DocumentSurface; }` | src/rewrite.ts |
| `RewriteResult` | interface | `interface RewriteResult { readonly code: string; readonly changed: boolean; readonly documents: readonly RewriteDocument[]; readonly map: SourceMap \|…` | src/rewrite.ts |
| `scanBlock` | function | `function scanBlock(args: ScanBlockArgs)` | src/scan.ts |
| `BlockScan` | interface | `interface BlockScan { readonly ranges: readonly DocumentRange[]; readonly imports: readonly ImportRange[]; readonly diagnostics: readonly…` | src/scan.ts |
| `DocumentRange` | interface | `interface DocumentRange { readonly start: number; readonly end: number; readonly text: string; readonly kind: 'tag' \| 'call'; readonly form:…` | src/scan.ts |
| `formatCompileError` | function | `function formatCompileError(error: CompileError)` | src/codegen.ts |
| `formatDiagnosticList` | function | `function formatDiagnosticList(diagnostics: readonly Diagnostic[])` | src/codegen.ts |
| `runCodegen` | function | `async function runCodegen(options: CodegenOptions)` | src/codegen.ts |
| `CodegenRun` | interface | `interface CodegenRun { readonly result: CodegenResult; readonly index: ArtifactIndex; readonly routes: RoutesRun; }` | src/codegen.ts |
| `warnOnPluginOrder` | function | `function warnOnPluginOrder(plugins: readonly { readonly name: string }[], warn: (message: string) => void)` | src/options.ts |
| `compilerPluginsOf` | function | `function compilerPluginsOf(plugins: readonly FlammeVitePlugin[] \| undefined)` | src/plugins.ts |
| `vitePluginsOf` | function | `function vitePluginsOf(plugins: readonly FlammeVitePlugin[] \| undefined)` | src/plugins.ts |
| `FlammeVitePlugin` | interface | `interface FlammeVitePlugin { readonly name: string; readonly compiler?: CompilerPlugin \| readonly CompilerPlugin[]; readonly vite?: Plugin \| readonly…` | src/plugins.ts |
| `flammeRoutesPlugin` | function | `function flammeRoutesPlugin(options: FlammeRoutesPluginOptions = {})` | src/plugin-config.ts |
| `FlammeRoutesErrorMode` | type | `type FlammeRoutesErrorMode = 'report' \| 'fail' \| 'ignore';` | src/plugin-config.ts |
| `FlammeRoutesPluginOptions` | interface | `interface FlammeRoutesPluginOptions { readonly onError?: FlammeRoutesErrorMode; }` | src/plugin-config.ts |
| `ROUTES_FILE` | const | `const ROUTES_FILE = 'routes.ts';` | src/routes.ts |
| `ROUTES_SHIM_FILE` | const | `const ROUTES_SHIM_FILE = 'auto-routes.ts';` | src/routes.ts |
| `generateRoutes` | function | `async function generateRoutes(options: GenerateRoutesOptions)` | src/routes.ts |
| `routesAreCurrent` | function | `async function routesAreCurrent(run: RoutesRun, runtimeDir: string)` | src/routes.ts |
| `writeRoutes` | function | `async function writeRoutes(run: RoutesRun, runtimeDir: string)` | src/routes.ts |
| `GenerateRoutesOptions` | interface | `interface GenerateRoutesOptions { readonly config: ResolvedConfig; readonly documents: readonly RoutesDocument[]; readonly artifacts: readonly…` | src/routes.ts |
| `RoutesDocument` | type | `type RoutesDocument = Parameters<typeof planRoutes>[0]['documents'][number];` | src/routes.ts |
| `RoutesRun` | interface | `interface RoutesRun { readonly plan: RoutePlan; readonly files: ReadonlyMap<string, string>; readonly warnings: readonly RouteWarning[]; readonly…` | src/routes.ts |

## `@flamme/cli`

The `flamme` executable and its programmatic surface: generate, check, explain, refs and init.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `EXIT_CODES` | const | `const EXIT_CODES = { success: 0, compileError: 1, configError: 2, schemaError: 3, internalError: 4, } as const;` | src/exit-codes.ts |
| `exitMessage` | function | `function exitMessage(code: ExitCode)` | src/exit-codes.ts |
| `ExitCode` | type | `type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];` | src/exit-codes.ts |
| `parseArgs` | function | `function parseArgs(argv: readonly string[])` | src/args.ts |
| `CheckArgs` | interface | `interface CheckArgs { readonly command: 'check'; readonly configFile: string \| undefined; readonly json: boolean; readonly persisted: boolean; }` | src/args.ts |
| `CommandName` | type | `type CommandName = 'generate' \| 'check' \| 'explain' \| 'refs' \| 'init';` | src/args.ts |
| `ExplainArgs` | interface | `interface ExplainArgs { readonly command: 'explain'; readonly configFile: string \| undefined; readonly document: string \| undefined; readonly…` | src/args.ts |
| `GenerateArgs` | interface | `interface GenerateArgs { readonly command: 'generate'; readonly configFile: string \| undefined; readonly watch: boolean; readonly force: boolean;…` | src/args.ts |
| `InitArgs` | interface | `interface InitArgs { readonly command: 'init'; readonly dryRun: boolean; }` | src/args.ts |
| `ParseResult` | type | `type ParseResult = \| { readonly kind: 'command'; readonly args: ParsedArgs } \| { readonly kind: 'help'; readonly command: CommandName \| undefined } \|…` | src/args.ts |
| `ParsedArgs` | type | `type ParsedArgs = GenerateArgs \| CheckArgs \| ExplainArgs \| RefsArgs \| InitArgs;` | src/args.ts |
| `RefsArgs` | interface | `interface RefsArgs { readonly command: 'refs'; readonly configFile: string \| undefined; readonly fragment: string; readonly json: boolean; }` | src/args.ts |
| `main` | function | `async function main(argv: readonly string[], io: CliIo = {}, options: RunOptions = {})` | src/main.ts |
| `run` | const | `const run = main;` | src/main.ts |
| `RunOptions` | interface | `interface RunOptions { readonly signal?: AbortSignal \| undefined; }` | src/main.ts |
| `CliIo` | interface | `interface CliIo { readonly cwd?: string; readonly stdout?: (line: string) => void; readonly stderr?: (line: string) => void; }` | src/io.ts |
| `formatCliDiagnostic` | function | `function formatCliDiagnostic(diagnostic: Diagnostic)` | src/diagnostics-output.ts |
| `formatCliDiagnostics` | function | `function formatCliDiagnostics(diagnostics: readonly Diagnostic[])` | src/diagnostics-output.ts |
| `formatExplanation` | function | `function formatExplanation(explanation: DocumentExplanation)` | src/inspect-output.ts |
| `formatReferences` | function | `function formatReferences(references: FragmentReferences)` | src/inspect-output.ts |
| `jsonDiagnostics` | function | `function jsonDiagnostics(diagnostics: readonly Diagnostic[])` | src/commands/report.ts |
| `JsonDiagnostic` | interface | `interface JsonDiagnostic { readonly code: string; readonly severity: 'error' \| 'warning' \| 'info'; readonly message: string; readonly file: string;…` | src/commands/report.ts |
| `createPipelineLock` | function | `function createPipelineLock()` | src/pipeline.ts |
| `PipelineLock` | interface | `interface PipelineLock { run<T>(task: () => Promise<T>): Promise<T>; }` | src/pipeline.ts |
| `WATCH_DEBOUNCE_MS` | const | `const WATCH_DEBOUNCE_MS = 50;` | src/watch.ts |
| `watchDirectory` | function | `function watchDirectory(options: WatchOptions)` | src/watch.ts |
| `WatchFactory` | type | `type WatchFactory = (directory: string, listener: (filename: string \| null) => void) => WatchHandle;` | src/watch.ts |
| `WatchHandle` | interface | `interface WatchHandle { close(): void; }` | src/watch.ts |
| `WatchOptions` | interface | `interface WatchOptions { readonly directory: string; readonly onChange: (files: readonly string[]) => void \| Promise<void>; readonly debounceMs?:…` | src/watch.ts |
| `WatchSession` | interface | `interface WatchSession { readonly closed: Promise<void>; close(): void; }` | src/watch.ts |
| `cliVersion` | function | `function cliVersion()` | src/version.ts |

## `@flamme/router`

The vue-router data-loader adapter and the loader-backed query handle.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `QueryLoaderError` | class | `class QueryLoaderError extends Error { readonly errors: readonly GraphQLResponseError[]; constructor(errors: readonly GraphQLResponseError[],…` | src/loader.ts |
| `prefetch` | function | `function prefetch<A extends Artifact<'query'>>(client: Client, artifact: A, variables: ArtifactInput<A>, options: PrefetchOptions = {})` | src/loader.ts |
| `prefetchFragment` | function | `async function prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(client: Client, fragment: F, reference:…` | src/loader.ts |
| `queryLoader` | function | `function queryLoader<A extends Artifact<'query'>>(options: QueryLoaderOptions<A>)` | src/loader.ts |
| `PrefetchFragmentOptions` | interface | `interface PrefetchFragmentOptions<P extends Artifact<'query'>> { readonly parent: P; readonly variables: ArtifactInput<P>; readonly policy?:…` | src/loader.ts |
| `PrefetchOptions` | interface | `interface PrefetchOptions { readonly policy?: CachePolicy; readonly signal?: AbortSignal; }` | src/loader.ts |
| `QueryLoader` | type | `type QueryLoader<TData> = UseDataLoaderBasic_LaxData<TData \| null>;` | src/loader.ts |
| `QueryLoaderOptions` | interface | `interface QueryLoaderOptions<A extends Artifact<'query'>> { readonly client: Client; readonly artifact: A; readonly variables?: ArtifactInput<A> \|…` | src/loader.ts |
| `RouteQueryDefinition` | interface | `interface RouteQueryDefinition<TData> { readonly artifact: Artifact<'query', TData>; readonly variables: (route: RouteLocationNormalizedLoaded) =>…` | src/loader.ts |
| `RouteQueryLoader` | type | `type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;` | src/loader.ts |
| `createRouteLoaders` | function | `function createRouteLoaders(client: Client)` | src/loaders.ts |
| `routeLoadersKey` | function | `function routeLoadersKey<TMap extends object>()` | src/loaders.ts |
| `useRouteLoaders` | function | `function useRouteLoaders<TMap extends object>(key: InjectionKey<TMap>)` | src/loaders.ts |
| `QueryDefinitionOptions` | type | `type QueryDefinitionOptions<A extends Artifact<'query'>> = Omit< QueryLoaderOptions<A>, 'client' >;` | src/loaders.ts |
| `RouteLoaders` | interface | `interface RouteLoaders { readonly client: Client; query<A extends Artifact<'query'>>(options: QueryDefinitionOptions<A>):…` | src/loaders.ts |
| `useRouteQuery` | function | `function useRouteQuery<TData>(loader: RouteQueryLoader<TData>, options: UseRouteQueryOptions = {})` | src/query.ts |
| `RouteQueryHandle` | interface | `interface RouteQueryHandle<TData> extends Omit<QueryHandle<TData>, 'errors'> { readonly errors: ComputedRef<readonly GraphQLResponseError[] \| null>;…` | src/query.ts |
| `UseRouteQueryOptions` | interface | `interface UseRouteQueryOptions { readonly fetchOnMount?: boolean; readonly keepPreviousData?: boolean; }` | src/query.ts |

## `@flamme/router/auto`

**The entry an app imports.** Filesystem routing with automatic loaders: `createFlammeRouter`, `usePageQuery`, the route table types and the generator's runtime contract.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `QueryLoaderError` | class | `class QueryLoaderError extends Error { readonly errors: readonly GraphQLResponseError[]; constructor(errors: readonly GraphQLResponseError[],…` | src/loader.ts |
| `RouteQueryDefinition` | interface | `interface RouteQueryDefinition<TData> { readonly artifact: Artifact<'query', TData>; readonly variables: (route: RouteLocationNormalizedLoaded) =>…` | src/loader.ts |
| `RouteQueryLoader` | type | `type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;` | src/loader.ts |
| `createPageLoader` | function | `function createPageLoader<A extends Artifact<'query'>>(client: Client, artifact: A, params: readonly RouteParamSource[], policy?: Parameters<typeof…` | src/define.ts |
| `defineFlammeRoutes` | function | `function defineFlammeRoutes(routes: readonly FlammeRoute[], client?: Client)` | src/define.ts |
| `FlammeLoaderDefinition` | interface | `interface FlammeLoaderDefinition { readonly load: (client: Client) => RouteQueryLoader<unknown>; }` | src/define.ts |
| `FlammeRoute` | interface | `interface FlammeRoute { readonly name: string; readonly path: string; readonly component?: NonNullable<RouteRecordRaw['component']> \| undefined;…` | src/define.ts |
| `PageLoader` | type | `type PageLoader = RouteQueryLoader<unknown>;` | src/define.ts |
| `composeFlammeRoutes` | function | `function composeFlammeRoutes(generated: readonly FlammeRoute[], handwritten: readonly FlammeRoute[])` | src/compose.ts |
| `RouteQueryHandle` | interface | `interface RouteQueryHandle<TData> extends Omit<QueryHandle<TData>, 'errors'> { readonly errors: ComputedRef<readonly GraphQLResponseError[] \| null>;…` | src/query.ts |
| `UseRouteQueryOptions` | interface | `interface UseRouteQueryOptions { readonly fetchOnMount?: boolean; readonly keepPreviousData?: boolean; }` | src/query.ts |
| `FlammeGeneratedRoutes` | interface | `interface FlammeGeneratedRoutes {}` | src/auto.ts |
| `PageData` | type | `type PageData<A extends Artifact<'query'>> = ArtifactData<A>;` | src/auto.ts |
| `usePageQuery` | function | `function usePageQuery<TData extends GeneratedData = GeneratedData>(options?: UseRouteQueryOptions): RouteQueryHandle<TData>;` | src/auto.ts |
| `FlammeRouterOptions` | interface | `interface FlammeRouterOptions { readonly client: Client; readonly history?: RouterHistory; readonly routes?: readonly FlammeRoute[] \| undefined;…` | src/auto.ts |
| `FlammeRouter` | interface | `interface FlammeRouter { readonly router: Router; readonly routes: readonly FlammeRoute[]; readonly dataLoader: () => { readonly router: Router;…` | src/auto.ts |
| `createFlammeRouter` | function | `async function createFlammeRouter(options: FlammeRouterOptions)` | src/auto.ts |
| `setGeneratedRoutes` | function | `function setGeneratedRoutes(routes: readonly FlammeRoute[])` | src/auto.ts |

## `@flamme/router/codegen`

**Node only.** The filesystem route generator: the conventions, the planner and the two emitters `@flamme/vite` and `flammeRoutesPlugin()` call.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `planRoutes` | function | `function planRoutes(input: PlanRoutesInput)` | src/routes-plan.ts |
| `resolveRoutingConfig` | function | `function resolveRoutingConfig(config: ResolvedConfig)` | src/routes-plan.ts |
| `PlannedLoader` | interface | `interface PlannedLoader { readonly document: string; readonly variables: readonly RouteVariable[]; readonly params: readonly RouteParamSource[];…` | src/routes-plan.ts |
| `PlannedRoute` | interface | `interface PlannedRoute { readonly name: string; readonly path: string; readonly segment: string; readonly parent: string \| undefined; readonly kind:…` | src/routes-plan.ts |
| `PlanRoutesInput` | interface | `interface PlanRoutesInput { readonly config: ResolvedConfig; readonly projectDir: string; readonly runtimeDir: string; readonly files:…` | src/routes-plan.ts |
| `ResolvedRoutingConfig` | interface | `interface ResolvedRoutingConfig { readonly pagesDir: string; readonly documentFile: string; readonly layoutDocumentFile: string; readonly params:…` | src/routes-plan.ts |
| `RoutePlan` | interface | `interface RoutePlan { readonly routes: readonly PlannedRoute[]; readonly roots: readonly string[]; readonly pagesDir: string; readonly projectDir:…` | src/routes-plan.ts |
| `RouteWarning` | interface | `interface RouteWarning { readonly code: \| 'FLM3001' \| 'FLM3002' \| 'FLM3003' \| 'FLM3004' \| 'FLM3005' \| 'FLM3006' \| 'FLM3007' \| 'FLM3008' \| 'FLM3009';…` | src/routes-plan.ts |
| `emitRoutesModule` | function | `function emitRoutesModule(plan: RoutePlan)` | src/routes-module.ts |
| `EmittedRoutes` | interface | `interface EmittedRoutes { readonly code: string; readonly artifacts: ReadonlyMap<string, string>; readonly components: ReadonlyMap<string, string>; }` | src/routes-module.ts |
| `RouteImport` | interface | `interface RouteImport { readonly specifier: string; readonly local: string; }` | src/routes-module.ts |
| `emitRoutesShim` | function | `function emitRoutesShim()` | src/routes-shim.ts |
| `GENERATED_ROUTES_SPECIFIER` | const | `const GENERATED_ROUTES_SPECIFIER = '$flamme/routes';` | src/routes-shim.ts |
| `GENERATED_SHIM_SPECIFIER` | const | `const GENERATED_SHIM_SPECIFIER = '$flamme/auto-routes';` | src/routes-shim.ts |
| `DEFAULT_PAGES_DIR` | const | `const DEFAULT_PAGES_DIR = 'src/pages';` | src/conventions.ts |
| `LAYOUT_DOCUMENT_FILE` | const | `const LAYOUT_DOCUMENT_FILE = '+layout.gql';` | src/conventions.ts |
| `LAYOUT_FILE` | const | `const LAYOUT_FILE = '+layout.vue';` | src/conventions.ts |
| `NOT_FOUND_FILES` | const | `const NOT_FOUND_FILES = ['404.vue', '[...notFound].vue'] as const;` | src/conventions.ts |
| `NOT_FOUND_ROUTE_NAME` | const | `const NOT_FOUND_ROUTE_NAME = 'not-found';` | src/conventions.ts |
| `PAGE_DOCUMENT_FILE` | const | `const PAGE_DOCUMENT_FILE = '+page.gql';` | src/conventions.ts |
| `canonicalName` | function | `function canonicalName(name: string)` | src/conventions.ts |
| `isLayoutFile` | function | `function isLayoutFile(file: string)` | src/conventions.ts |
| `isNotFoundFile` | function | `function isNotFoundFile(file: string)` | src/conventions.ts |
| `isPageFile` | function | `function isPageFile(file: string)` | src/conventions.ts |
| `nameOfLayout` | function | `function nameOfLayout(segments: readonly string[])` | src/conventions.ts |
| `nameOfPage` | function | `function nameOfPage(segments: readonly string[], file: string)` | src/conventions.ts |
| `parseSegment` | function | `function parseSegment(name: string)` | src/conventions.ts |
| `pathOfPage` | function | `function pathOfPage(segments: readonly string[], file: string)` | src/conventions.ts |
| `segmentPattern` | function | `function segmentPattern(segment: RouteSegment)` | src/conventions.ts |
| `coerceParam` | function | `function coerceParam(value: unknown, coercion: VariableCoercion \| undefined)` | src/variables.ts |
| `coercionOf` | function | `function coercionOf(namedType: string, config?: { readonly scalars?: Readonly<Record<string, { readonly type: string }>> })` | src/variables.ts |
| `paramSources` | function | `function paramSources(pathPattern: string, variables: readonly RouteVariable[], params: readonly string[], overrides: RouteParamOverrides \| undefined)` | src/variables.ts |
| `resolveRouteVariables` | function | `function resolveRouteVariables(sources: readonly RouteParamSource[], params: Readonly<Record<string, unknown>>)` | src/variables.ts |
| `variablesOfDocument` | function | `function variablesOfDocument(source: string, config?: { readonly scalars?: Readonly<Record<string, { readonly type: string }>> })` | src/variables.ts |
| `RouteParamSource` | interface | `interface RouteParamSource { readonly variable: string; readonly param: string; readonly coercion: VariableCoercion \| undefined; readonly required?:…` | src/variables.ts |
| `RouteVariable` | interface | `interface RouteVariable { readonly name: string; readonly type: string; readonly namedType: string; readonly list: boolean; readonly required:…` | src/variables.ts |
| `VariableCoercion` | type | `type VariableCoercion = 'int' \| 'float' \| 'string' \| 'boolean' \| 'unknown';` | src/variables.ts |

## `@flamme/core/sfc`

**Node only.** The SFC analyzer seam: the Vize and `@vue/compiler-sfc` backends behind one interface.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `SfcParseError` | class | `class SfcParseError extends Error { readonly line: number; readonly column: number; constructor(message: string, line: number, column: number) {…` | src/sfc.ts |
| `SfcScriptBlock` | interface | `interface SfcScriptBlock { readonly kind: 'setup' \| 'script'; readonly content: string; readonly offset: number; readonly lang: 'js' \| 'jsx' \| 'ts' \|…` | src/sfc.ts |
| `SfcAnalysis` | interface | `interface SfcAnalysis { readonly scripts: readonly SfcScriptBlock[]; }` | src/sfc.ts |
| `SfcAnalyzerName` | type | `type SfcAnalyzerName = 'vize' \| 'vue-compiler-sfc';` | src/sfc.ts |
| `SfcAnalyzer` | interface | `interface SfcAnalyzer { readonly name: SfcAnalyzerName; analyze(source: string, filename: string): SfcAnalysis; }` | src/sfc.ts |
| `analyzeVueSfc` | function | `function analyzeVueSfc(source: string, filename: string)` | src/sfc.ts |
| `createVueAnalyzer` | function | `function createVueAnalyzer()` | src/sfc.ts |

## Related pages

- [getting-started.md](/getting-started) for usage.
- [errors.md](/errors) for the diagnostic and error taxonomy.
- [limitations.md](/limitations) for what is declared but not wired.
