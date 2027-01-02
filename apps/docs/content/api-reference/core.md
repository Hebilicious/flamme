---
slug: "core"
package: "@flamme-graphql/core"
subpaths: "@flamme-graphql/core/sfc, @flamme-graphql/core/persisted"
exports: 212
summary: "The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, inspection, and the generated tree. Node only."
---

## `@flamme-graphql/core`

The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR, inspection, and the generated tree. Node only.

### `DEFAULT_DOCUMENT_EXTENSIONS`

`const` · `src/config.ts`

```ts
const DEFAULT_DOCUMENT_EXTENSIONS = [".gql", ".graphql"] as const;
```

### `DEFAULT_INCLUDE`

`const` · `src/config.ts`

```ts
const DEFAULT_INCLUDE = ["src/**/*.{gql,graphql,vue}"] as const;
```

### `DEFAULT_RUNTIME_DIR`

`const` · `src/config.ts`

```ts
const DEFAULT_RUNTIME_DIR = ".flamme";
```

### `ConfigError`

`class` · `src/diagnostics.ts`

```ts
class ConfigError extends Error {
  readonly code: "FLM2001" | "FLM2004" | "FLM2005";
  constructor(code: "FLM2001" | "FLM2004" | "FLM2005", message: string);
}
```

### `clientConfig`

`function` · `src/config.ts`

```ts
function clientConfig(config: ResolvedConfig, name: string): ResolvedConfig;
```

### `clientsOf`

`function` · `src/config.ts`

```ts
function clientsOf(config: ResolvedConfig): readonly ResolvedClientConfig[];
```

### `defineConfig`

`function` · `src/config.ts`

```ts
function defineConfig(config: FlammeConfig): FlammeConfig;
```

### `documentExtensionsOf`

`function` · `src/config.ts`

```ts
function documentExtensionsOf(routing: unknown): readonly string[];
```

### `documentFileNames`

`function` · `src/config.ts`

```ts
function documentFileNames(routing: unknown, role: "page" | "layout"): readonly string[];
```

### `findConfigFile`

`function` · `src/config.ts`

```ts
function findConfigFile(projectDir: string, configFile?: string): string | undefined;
```

### `hasDocumentExtension`

`function` · `src/config.ts`

```ts
function hasDocumentExtension(path: string, extensions: readonly string[]): boolean;
```

### `isMultiClient`

`function` · `src/config.ts`

```ts
function isMultiClient(config: ResolvedConfig): boolean;
```

### `loadConfig`

`function` · `src/config.ts`

```ts
async function loadConfig(projectDir: string, options?: LoadConfigOptions): Promise<ResolvedConfig>;
```

### `resolveConfig`

`function` · `src/config.ts`

```ts
function resolveConfig(config: FlammeConfig, projectDir: string): ResolvedConfig;
```

### `runtimeDirRelative`

`function` · `src/config.ts`

```ts
function runtimeDirRelative(config: ResolvedConfig): string;
```

### `CacheMode`

`type` · `src/config.ts`

```ts
type CacheMode = "normalized" | "document";
```

### `ClientConfig (@flamme-graphql/core)`

`interface` · `src/config.ts`

```ts
interface ClientConfig {
  readonly schemaPath?: string | readonly string[];
  readonly schema?: string | object;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  readonly types?: Readonly<Record<string, TypeConfig>>;
  readonly defer?: "server" | "client";
}
```

### `FlammeConfig (@flamme-graphql/core)`

`interface` · `src/config.ts`

```ts
interface FlammeConfig {
  readonly schemaPath?: string | readonly string[];
  readonly schema?: string | object;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly clients?: Readonly<Record<string, ClientConfig>>;
  readonly projectDir?: string;
  readonly runtimeDir?: string;
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  readonly types?: Readonly<Record<string, TypeConfig>>;
  readonly defaultKeys?: readonly string[];
  readonly cacheMode?: CacheMode;
  readonly defaultCachePolicy?: CachePolicy;
  readonly defaultPaginateMode?: "SinglePage" | "Infinite";
  readonly defaultListPosition?: "first" | "last";
  readonly defaultListTarget?: "all" | "single";
  readonly defaultFragmentMasking?: "enable" | "disable";
  readonly fragmentOwnership?: FragmentOwnershipMode;
  readonly inlineLeafFragments?: boolean;
  readonly defer?: "server" | "client";
  readonly routing?: RoutingConfig;
  readonly logLevel?: "error" | "warn" | "info" | "debug";
  readonly plugins?: readonly CompilerPlugin[];
}
```

### `LoadConfigOptions`

`interface` · `src/config.ts`

```ts
interface LoadConfigOptions {
  readonly configFile?: string;
  readonly overrides?: FlammeConfig;
  readonly fallback?: FlammeConfig;
  readonly extraPlugins?: readonly CompilerPlugin[];
  readonly diagnostics?: Diagnostic[];
}
```

### `ResolvedClientConfig (@flamme-graphql/core)`

`interface` · `src/config.ts`

```ts
interface ResolvedClientConfig extends ClientConfig {
  readonly name: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defer: "server" | "client";
}
```

### `ResolvedConfig`

`interface` · `src/config.ts`

```ts
interface ResolvedConfig extends FlammeConfig {
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly types: Readonly<Record<string, TypeConfig>>;
  readonly defaultKeys: readonly string[];
  readonly cacheMode: CacheMode;
  readonly defaultCachePolicy: CachePolicy;
  readonly defaultPaginateMode: "SinglePage" | "Infinite";
  readonly defaultListPosition: "first" | "last";
  readonly defaultListTarget: "all" | "single";
  readonly defaultFragmentMasking: "enable" | "disable";
  readonly fragmentOwnership: FragmentOwnershipMode;
  readonly inlineLeafFragments: boolean;
  readonly defer: "server" | "client";
  readonly scalars: Readonly<Record<string, ScalarConfig>>;
  readonly logLevel: "error" | "warn" | "info" | "debug";
  readonly plugins: readonly CompilerPlugin[];
  readonly clients?: Readonly<Record<string, ResolvedClientConfig>>;
  readonly clientName?: string;
}
```

### `ResolveQueryConfig`

`interface` · `src/config.ts`

```ts
interface ResolveQueryConfig {
  readonly field: string;
  readonly arg?: string;
  readonly key?: string;
  readonly batchField?: string;
  readonly batchArg?: string;
}
```

### `RoutingConfig`

`interface` · `src/config.ts`

```ts
interface RoutingConfig {
  readonly pagesDir?: string;
  readonly layoutsDir?: string;
  readonly documentFile?: string;
  readonly layoutDocumentFile?: string;
  readonly documentExtensions?: readonly string[];
  readonly document?: "auto" | "colocated" | "page-module";
  readonly compose?: "route" | "document";
  readonly loaders?: "await" | "background";
  readonly convention?: "flamme" | "nuxt";
  readonly params?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}
```

### `ScalarCodecFn (@flamme-graphql/core)`

`type` · `src/config.ts`

```ts
type ScalarCodecFn = {
  bivarianceHack(value: unknown): unknown;
}["bivarianceHack"];
```

### `ScalarConfig`

`interface` · `src/config.ts`

```ts
interface ScalarConfig {
  readonly type: string;
  readonly module?: string;
  readonly default?: boolean;
  readonly marshal?: ScalarCodecFn;
  readonly unmarshal?: ScalarCodecFn;
}
```

### `TypeConfig`

`interface` · `src/config.ts`

```ts
interface TypeConfig {
  readonly keys?: readonly string[];
  readonly merge?: boolean;
  readonly resolveQuery?: string | ResolveQueryConfig;
}
```

### `createCompilerHost`

`function` · `src/plugins/host.ts`

```ts
function createCompilerHost(config: ResolvedConfig, options?: CompilerHostOptions): CompilerHost;
```

### `definePlugin`

`function` · `src/plugins/host.ts`

```ts
function definePlugin(plugin: CompilerPlugin): CompilerPlugin;
```

### `CompilerHook`

`type` · `src/plugins/host.ts`

```ts
type CompilerHook =
  | "config"
  | "configResolved"
  | "beforeExtract"
  | "transformDocument"
  | "afterExtract"
  | "routeDocuments"
  | "validate"
  | "beforeEmit"
  | "afterEmit";
```

### `CompilerHost`

`interface` · `src/plugins/host.ts`

```ts
interface CompilerHost {
  readonly plugins: readonly CompilerPlugin[];
  readonly context: PluginContext;
  readonly emit: EmitBag;
  resolveConfig(): Promise<void>;
  beforeExtract(): Promise<void>;
  afterExtract(documents: RawDocument[]): Promise<void>;
  routeDocuments(
    documents: readonly RawDocument[],
    clients?: readonly RouteDocumentClient[],
  ): Promise<RouteDocumentResult | undefined>;
  transformDocument(document: IrDocument): Promise<IrDocument>;
  validate(documents: readonly IrDocument[]): Promise<void>;
  beforeEmit(artifacts?: ReadonlySet<string>): Promise<void>;
  afterEmit(written: readonly string[]): Promise<void>;
}
```

### `CompilerHostOptions`

`interface` · `src/plugins/host.ts`

```ts
interface CompilerHostOptions {
  readonly plugins?: readonly CompilerPlugin[];
  readonly defaults?: readonly CompilerPlugin[];
  readonly run?: Partial<CompilerRunOptions>;
  readonly diagnostics?: Diagnostic[];
}
```

### `CompilerPlugin`

`interface` · `src/plugins/host.ts`

```ts
interface CompilerPlugin {
  readonly name: string;
  readonly enforce?: "pre" | "post";
  config?(config: FlammeConfig): FlammeConfig | undefined | Promise<FlammeConfig | undefined>;
  configResolved?(config: ResolvedConfig): unknown;
  beforeExtract?(context: PluginContext): unknown;
  transformDocument?(
    document: IrDocument,
    context: PluginContext,
  ): IrDocument | undefined | Promise<IrDocument | undefined>;
  afterExtract?(documents: RawDocument[], context: PluginContext): unknown;
  routeDocuments?(
    input: RouteDocumentInput,
    context: PluginContext,
  ): RouteDocumentResult | undefined | Promise<RouteDocumentResult | undefined>;
  validate?(document: IrDocument, diagnostics: DiagnosticSink): void;
  beforeEmit?(context: PluginContext): unknown;
  afterEmit?(context: PluginContext): unknown;
}
```

### `CompilerRunOptions`

`interface` · `src/plugins/host.ts`

```ts
interface CompilerRunOptions {
  readonly check: boolean;
  readonly persisted: boolean;
  readonly files?: readonly string[];
  readonly artifacts?: ReadonlySet<string>;
}
```

### `DiagnosticSink`

`interface` · `src/plugins/host.ts`

```ts
interface DiagnosticSink {
  report(diagnostic: Diagnostic): void;
}
```

### `EmitBag`

`interface` · `src/plugins/host.ts`

```ts
interface EmitBag {
  readonly size: number;
  add(path: string, content: string): void;
  set(path: string, content: string): void;
  get(path: string): string | undefined;
  has(path: string): boolean;
  delete(path: string): boolean;
  paths(): readonly string[];
  entries(): readonly (readonly [string, string])[];
  deleted(): readonly string[];
}
```

### `EmitContext`

`interface` · `src/plugins/host.ts`

```ts
interface EmitContext {
  readonly config: ResolvedConfig;
  readonly documents: readonly unknown[];
  readonly runtimeDir: string;
  readonly written: readonly string[];
}
```

### `PluginContext`

`interface` · `src/plugins/host.ts`

```ts
interface PluginContext extends EmitContext {
  readonly documents: readonly IrDocument[];
  readonly rawDocuments: readonly RawDocument[];
  readonly projectDir: string;
  readonly options: CompilerRunOptions;
  readonly diagnostics: readonly Diagnostic[];
  readonly hasErrors: boolean;
  readonly emit: EmitBag;
  report(diagnostic: Diagnostic): void;
}
```

### `RouteDocument`

`interface` · `src/plugins/host.ts`

```ts
interface RouteDocument {
  readonly name: string;
  readonly raw: string;
  readonly relativePath: string;
  readonly absolute: string;
  readonly participants: readonly string[];
  readonly record: string;
  readonly file: string;
  readonly client?: string;
}
```

### `RouteDocumentClient`

`interface` · `src/plugins/host.ts`

```ts
interface RouteDocumentClient {
  readonly name: string;
  readonly documents: readonly RawDocument[];
}
```

### `RouteDocumentInput`

`interface` · `src/plugins/host.ts`

```ts
interface RouteDocumentInput {
  readonly config: ResolvedConfig;
  readonly projectDir: string;
  readonly runtimeDir: string;
  readonly documents: readonly RawDocument[];
  readonly clients?: readonly RouteDocumentClient[];
}
```

### `RouteDocumentResult`

`interface` · `src/plugins/host.ts`

```ts
interface RouteDocumentResult {
  readonly documents: readonly RouteDocument[];
  readonly diagnostics?: readonly Diagnostic[];
}
```

### `CompileError`

`class` · `src/diagnostics.ts`

```ts
class CompileError extends Error {
  readonly diagnostics: readonly Diagnostic[];
  constructor(diagnostics: readonly Diagnostic[]);
}
```

### `EmitError`

`class` · `src/diagnostics.ts`

```ts
class EmitError extends Error {
  readonly code: "FLM2003";
  constructor(message: string);
}
```

### `GitError`

`class` · `src/diagnostics.ts`

```ts
class GitError extends Error {
  readonly code: "FLM2014";
  constructor(message: string);
}
```

### `ManifestError`

`class` · `src/diagnostics.ts`

```ts
class ManifestError extends Error {
  readonly code: "FLM2013";
  constructor(message: string);
}
```

### `SchemaError`

`class` · `src/diagnostics.ts`

```ts
class SchemaError extends Error {
  readonly code: "FLM2002";
  constructor(message: string);
}
```

### `createDiagnostic`

`function` · `src/diagnostics.ts`

```ts
function createDiagnostic(input: {
  readonly code: `FLM${number}`;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly location: SourceLocation;
  readonly related?: readonly RelatedInformation[];
  readonly hint?: string;
}): Diagnostic;
```

### `formatDiagnostic`

`function` · `src/diagnostics.ts`

```ts
function formatDiagnostic(diagnostic: Diagnostic): string;
```

### `formatDiagnostics`

`function` · `src/diagnostics.ts`

```ts
function formatDiagnostics(diagnostics: readonly Diagnostic[]): string;
```

### `hasErrors`

`function` · `src/diagnostics.ts`

```ts
function hasErrors(diagnostics: readonly Diagnostic[]): boolean;
```

### `sortDiagnostics`

`function` · `src/diagnostics.ts`

```ts
function sortDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[];
```

### `Diagnostic`

`interface` · `src/diagnostics.ts`

```ts
interface Diagnostic {
  readonly code: `FLM${number}`;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly location: SourceLocation;
  readonly related?: readonly RelatedInformation[];
  readonly hint?: string;
  readonly fix?: DiagnosticFix;
}
```

### `DiagnosticFix`

`interface` · `src/diagnostics.ts`

```ts
interface DiagnosticFix {
  readonly title: string;
  readonly edits: readonly TextFixEdit[];
}
```

### `DiagnosticSeverity`

`type` · `src/diagnostics.ts`

```ts
type DiagnosticSeverity = "error" | "warning" | "info";
```

### `RelatedInformation`

`interface` · `src/diagnostics.ts`

```ts
interface RelatedInformation {
  readonly message: string;
  readonly location: SourceLocation;
}
```

### `SourceLocation`

`interface` · `src/diagnostics.ts`

```ts
interface SourceLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly length: number;
}
```

### `TextFixEdit`

`interface` · `src/diagnostics.ts`

```ts
interface TextFixEdit {
  readonly file: string;
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly expectedText: string;
  readonly newText: string;
}
```

### `INTROSPECTION_QUERY`

`const` · `src/schema.ts`

```ts
const INTROSPECTION_QUERY: unknown;
```

### `matchesSchemaPath`

`function` · `src/schema.ts`

```ts
function matchesSchemaPath(
  projectDir: string,
  schemaPath: string | readonly string[],
  filePath: string,
): boolean;
```

### `readSchemaSourceForCompiler`

`function` · `src/schema.ts`

```ts
async function readSchemaSourceForCompiler(source: SchemaSource): Promise<{
  readonly sdl: string;
  readonly file: string;
  readonly files?: readonly string[];
}>;
```

### `SchemaIndex`

`interface` · `src/schema.ts`

```ts
interface SchemaIndex {
  readonly possibleTypes: Readonly<Record<string, readonly string[]>>;
  readonly keyFields: Readonly<Record<string, readonly string[]>>;
  keyFieldsForType(type: string): readonly string[];
  isEmbedded(type: string): boolean;
  readonly enums: Readonly<Record<string, readonly string[]>>;
  readonly inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly hash: string;
  readonly sdl: string;
}
```

### `SchemaIndexOptions`

`interface` · `src/schema.ts`

```ts
interface SchemaIndexOptions {
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  readonly types?: Readonly<Record<string, TypeConfig>>;
  readonly defaultKeys?: readonly string[];
}
```

### `SchemaSource`

`interface` · `src/schema.ts`

```ts
interface SchemaSource {
  readonly projectDir: string;
  readonly schemaPath?: string | readonly string[];
  readonly schema?: unknown;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
}
```

### `extractProject`

`function` · `src/extract.ts`

```ts
async function extractProject(
  config: ResolvedConfig,
  options?: ExtractOptions,
): Promise<ExtractResult>;
```

### `scanCode`

`function` · `src/extract.ts`

```ts
function scanCode(
  code: string,
  file: string,
  relativePath: string,
  offset: number,
  source: string,
  lang: "js" | "jsx" | "ts" | "tsx",
  documentExtensions?: readonly string[],
): ScanResult;
```

### `DocumentSurface`

`type` · `src/extract.ts`

```ts
type DocumentSurface = "file" | "tag" | "script" | "sfc-fragment" | "composed";
```

### `ExtractOptions`

`interface` · `src/extract.ts`

```ts
interface ExtractOptions {
  readonly files?: readonly string[];
  readonly onPhase?: PhaseObserver;
  readonly previous?: ExtractResult;
}
```

### `ExtractResult`

`interface` · `src/extract.ts`

```ts
interface ExtractResult {
  readonly documents: readonly RawDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly imports: readonly GqlImport[];
  readonly importedNames: readonly string[];
  readonly files: readonly DiscoveredFile[];
  readonly byFile: ReadonlyMap<string, FileExtraction>;
}
```

### `RawDocument`

`interface` · `src/extract.ts`

```ts
interface RawDocument {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly raw: string;
  readonly file: string;
  readonly relativePath: string;
  readonly surface: DocumentSurface;
  readonly offset: number;
  readonly start: number;
  readonly end: number;
  readonly sourceOffsets: readonly number[];
  readonly client?: string;
  readonly ast: DocumentNode;
  readonly source: string;
}
```

### `LAYOUT_MODULE_FILE`

`const` · `src/page-module.ts`

```ts
const LAYOUT_MODULE_FILE = "+layout.ts";
```

### `PAGE_MODULE_FILE`

`const` · `src/page-module.ts`

```ts
const PAGE_MODULE_FILE = "+page.ts";
```

### `resolvePageModule`

`function` · `src/page-module.ts`

```ts
function resolvePageModule(input: ResolvePageModuleInput): PageModuleResolution;
```

### `IrDocument`

`interface` · `src/ir.ts`

```ts
interface IrDocument {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly raw: string;
  readonly hash: string;
  readonly file: string;
  readonly source: string;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly input: InputObject;
  readonly refetch?: RefetchSpec;
  readonly pluginData: Readonly<Record<string, unknown>>;
  readonly enableLoadingState?: "local" | "global";
  readonly policy?: CachePolicy;
  readonly partial?: boolean;
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
  readonly deferred?: readonly DeferredSpec[];
  readonly paginationCompanion?: string;
  readonly optimisticKeys?: boolean;
  readonly injectedKeys: ReadonlyMap<string, string>;
  readonly fragmentTypes: ReadonlyMap<string, string>;
  readonly fragmentSelections: ReadonlyMap<string, SubscriptionSelection>;
  readonly ast: DocumentNode;
  readonly document: RawDocument;
  readonly client?: string;
}
```

### `version`

`const` · `src/generated.ts`

```ts
const version = "0.0.0";
```

### `emitTsconfig`

`function` · `src/generated.ts`

```ts
function emitTsconfig(): string;
```

### `RUNTIME_CAPABILITY_DEFINES`

`const` · `src/runtime-capabilities.ts`

```ts
const RUNTIME_CAPABILITY_DEFINES: ReadonlyArray<readonly [
    keyof BuildRuntimeCapabilities,
    string
]>;
```

### `hasRuntimeModuleImport`

`function` · `src/runtime-capabilities.ts`

```ts
function hasRuntimeModuleImport(
  relativePath: string,
  source: string,
  specifiers: ReadonlySet<string>,
): boolean;
```

### `mergeProjectRuntimeCapabilities`

`function` · `src/runtime-capabilities.ts`

```ts
function mergeProjectRuntimeCapabilities(
  manifests: readonly ProjectRuntimeCapabilities[],
): ProjectRuntimeCapabilities;
```

### `parseRuntimeCapabilities`

`function` · `src/runtime-capabilities.ts`

```ts
function parseRuntimeCapabilities(source: string): ProjectRuntimeCapabilities | undefined;
```

### `resolveEffectiveBuildCapabilities`

`function` · `src/runtime-capabilities.ts`

```ts
function resolveEffectiveBuildCapabilities(
  compilerCaps: ProjectRuntimeCapabilities,
  sourceCaps: ScannedSourceCapabilities,
): BuildRuntimeCapabilities;
```

### `scanProjectRuntimeCapabilities`

`function` · `src/runtime-capabilities.ts`

```ts
async function scanProjectRuntimeCapabilities(
  config: ResolvedConfig,
): Promise<ScannedSourceCapabilities>;
```

### `BuildRuntimeCapabilities`

`interface` · `src/runtime-capabilities.ts`

```ts
interface BuildRuntimeCapabilities extends ProjectRuntimeCapabilities {
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly polling: boolean;
  readonly apq: boolean;
  readonly local: boolean;
  readonly optimisticLayers: boolean;
}
```

### `CapabilityAttribution`

`interface` · `src/runtime-capabilities.ts`

```ts
interface CapabilityAttribution {
  readonly source: "compiler" | "config" | "source" | "dependency";
  readonly file: string;
  readonly document?: string;
  readonly reason: string;
}
```

### `ProjectRuntimeCapabilities`

`interface` · `src/runtime-capabilities.ts`

```ts
interface ProjectRuntimeCapabilities {
  readonly abstract: boolean;
  readonly defer: boolean;
  readonly directives: boolean;
  readonly embeddedMerge: boolean;
  readonly fragmentAliases: boolean;
  readonly fragments: boolean;
  readonly lists: boolean;
  readonly loading: boolean;
  readonly multiClient: boolean;
  readonly optimistic: boolean;
  readonly paginate: boolean;
  readonly refetch: boolean;
  readonly required: boolean;
  readonly scalars: boolean;
  readonly subscriptions: boolean;
  readonly uploads: boolean;
}
```

### `ScannedSourceCapabilities`

`interface` · `src/runtime-capabilities.ts`

```ts
interface ScannedSourceCapabilities {
  readonly usesVirtualRuntime: boolean;
  readonly virtualRuntimeFile?: string;
  readonly snapshot: boolean;
  readonly windowRefetch: boolean;
  readonly polling: boolean;
  readonly apq: boolean;
  readonly local: boolean;
  readonly fragments: boolean;
  readonly multiClient: boolean;
  readonly optimisticLayers: boolean;
  readonly causes: Readonly<Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>>;
}
```

### `inspectRuntimeCapabilities`

`function` · `src/inspect-capabilities.ts`

```ts
async function inspectRuntimeCapabilities(
  config: ResolvedConfig,
): Promise<CapabilitiesInspectionReport>;
```

### `CapabilitiesInspectionReport`

`interface` · `src/inspect-capabilities.ts`

```ts
interface CapabilitiesInspectionReport {
  readonly usesVirtualRuntime: boolean;
  readonly virtualRuntimeFile?: string;
  readonly enabledCount: number;
  readonly prunedCount: number;
  readonly capabilities: readonly CapabilityInspectionEntry[];
  readonly diagnostics: readonly Diagnostic[];
}
```

### `CapabilityInspectionEntry`

`interface` · `src/inspect-capabilities.ts`

```ts
interface CapabilityInspectionEntry {
  readonly capability: keyof BuildRuntimeCapabilities;
  readonly define: string;
  readonly enabled: boolean;
  readonly cause?: CapabilityAttribution;
}
```

### `declarationSidecarPath`

`function` · `src/declarations.ts`

```ts
function declarationSidecarPath(sourceFile: string): string;
```

### `emitDeclarations`

`function` · `src/declarations.ts`

```ts
async function emitDeclarations(
  config: ResolvedConfig,
  signal?: AbortSignal,
): Promise<DeclarationsResult>;
```

### `emitProjectDeclaration`

`function` · `src/declarations.ts`

```ts
function emitProjectDeclaration(config: ResolvedConfig): string;
```

### `renderDeclarations`

`function` · `src/declarations.ts`

```ts
async function renderDeclarations(config: ResolvedConfig): Promise<ReadonlyMap<string, string>>;
```

### `DeclarationsResult`

`interface` · `src/declarations.ts`

```ts
interface DeclarationsResult {
  readonly written: readonly string[];
}
```

### `compileDocuments`

`function` · `src/generate.ts`

```ts
async function compileDocuments(
  config: ResolvedConfig,
  options?: GenerateOptions,
): Promise<CompiledProject>;
```

### `compileProject`

`function` · `src/generate.ts`

```ts
async function compileProject(
  config: ResolvedConfig,
  options?: GenerateOptions,
): Promise<CodegenResult>;
```

### `emitProject`

`function` · `src/generate.ts`

```ts
async function emitProject(
  result: RunResult,
  options?: GenerateOptions,
): Promise<readonly string[]>;
```

### `generate`

`function` · `src/generate.ts`

```ts
async function generate(
  projectDirOrConfig: string | ResolvedConfig | FlammeConfig,
  options?: GenerateOptions,
): Promise<CodegenResult>;
```

### `CodegenResult`

`interface` · `src/generate.ts`

```ts
interface CodegenResult {
  readonly artifacts: readonly CompiledArtifact[];
  readonly diagnostics: readonly Diagnostic[];
  readonly written: readonly string[];
  readonly files?: ReadonlyMap<string, string>;
  readonly compiled: readonly string[];
  readonly extraction: ExtractResult | undefined;
}
```

### `CompiledArtifact`

`interface` · `src/generate.ts`

```ts
interface CompiledArtifact {
  readonly name: string;
  readonly kind: IrDocument["kind"];
  readonly hash: string;
  readonly raw: string;
  readonly file: string;
  readonly source: string;
  readonly artifactFile: string;
  readonly client?: string;
  readonly paginated: readonly (readonly string[])[];
  readonly lists: readonly string[];
}
```

### `CompiledProject`

`interface` · `src/generate.ts`

```ts
interface CompiledProject {
  readonly documents: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex | undefined;
  readonly clients?: readonly CompiledClientProject[];
}
```

### `GenerateOptions`

`interface` · `src/generate.ts`

```ts
interface GenerateOptions {
  readonly files?: readonly string[];
  readonly update?: boolean;
  readonly check?: boolean;
  readonly memory?: boolean;
  readonly persisted?: boolean;
  readonly signal?: AbortSignal | undefined;
  readonly onPhase?: PhaseObserver;
  readonly cache?: GenerateCache;
  readonly extraction?: ExtractResult;
  readonly routeDocuments?: readonly RouteDocument[];
  readonly clientsExtraction?: Readonly<Record<string, ExtractResult>>;
}
```

### `explainDocumentOf`

`function` · `src/inspect.ts`

```ts
async function explainDocumentOf(
  config: ResolvedConfig,
  name: string,
  options?: {
    readonly fragment?: boolean;
  },
): Promise<ExplainResult>;
```

### `findReferences`

`function` · `src/inspect.ts`

```ts
async function findReferences(config: ResolvedConfig, fragment: string): Promise<ReferencesResult>;
```

### `DocumentExplanation`

`interface` · `src/inspect.ts`

```ts
interface DocumentExplanation {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly rootType: string;
  readonly hash: string;
  readonly source: string;
  readonly raw: string;
  readonly selection: readonly ExplainSelection[];
  readonly keys: readonly ExplainKey[];
  readonly loading?: "local" | "global";
  readonly policy?: CachePolicy;
  readonly partial?: boolean;
  readonly lists: readonly ExplainList[];
  readonly paginated: readonly (readonly string[])[];
  readonly refetch?: RefetchSpec;
  readonly variables: readonly ExplainVariable[];
  readonly cardinality: DocumentCardinality;
  readonly types: readonly string[];
}
```

### `ExplainKey`

`interface` · `src/inspect.ts`

```ts
interface ExplainKey {
  readonly path: readonly string[];
  readonly type: string;
  readonly fields: readonly string[];
  readonly injected: boolean;
}
```

### `ExplainList`

`interface` · `src/inspect.ts`

```ts
interface ExplainList {
  readonly name: string;
  readonly type: string;
  readonly connection: boolean;
}
```

### `ExplainResult`

`interface` · `src/inspect.ts`

```ts
interface ExplainResult {
  readonly explanation?: DocumentExplanation;
  readonly names: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
}
```

### `ExplainSelection`

`interface` · `src/inspect.ts`

```ts
interface ExplainSelection {
  readonly key: string;
  readonly kind: "field" | "fragment" | "inline";
  readonly type: string;
  readonly modifiers: string;
  readonly visible: boolean;
  readonly nullable: boolean;
  readonly isKey?: boolean;
  readonly fragment?: string;
  readonly inlined?: boolean;
  readonly arguments?: Readonly<Record<string, GraphQLValue>>;
  readonly loading?: LoadingSpec;
  readonly list?: ListSpec;
  readonly pagination?: PaginationSpec;
  readonly updates?: readonly ("append" | "prepend")[];
  readonly fields?: readonly ExplainSelection[];
}
```

### `ExplainVariable`

`interface` · `src/inspect.ts`

```ts
interface ExplainVariable {
  readonly name: string;
  readonly type: string;
  readonly hasDefault: boolean;
}
```

### `FragmentDefinitionSite`

`interface` · `src/inspect.ts`

```ts
interface FragmentDefinitionSite {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly onType: string;
}
```

### `FragmentReferences`

`interface` · `src/inspect.ts`

```ts
interface FragmentReferences {
  readonly fragment: string;
  readonly definition?: FragmentDefinitionSite;
  readonly references: readonly FragmentSpreadSite[];
}
```

### `FragmentSpreadSite`

`interface` · `src/inspect.ts`

```ts
interface FragmentSpreadSite {
  readonly document: string;
  readonly kind: ArtifactKind;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}
```

### `ReferencesResult`

`interface` · `src/inspect.ts`

```ts
interface ReferencesResult extends FragmentReferences {
  readonly diagnostics: readonly Diagnostic[];
}
```

### `analyzeSchemaUsage`

`function` · `src/usage.ts`

```ts
async function analyzeSchemaUsage(
  config: ResolvedConfig,
  options?: SchemaUsageOptions,
): Promise<SchemaUsageReport>;
```

### `OverlapEquality`

`type` · `src/usage.ts`

```ts
type OverlapEquality = "exact" | "conditional";
```

### `RootFieldOverlap`

`interface` · `src/usage.ts`

```ts
interface RootFieldOverlap {
  readonly field: string;
  readonly equality: OverlapEquality;
  readonly canonicalArgs: string;
  readonly operations: readonly RootFieldSelectionSite[];
  readonly client?: string;
}
```

### `RootFieldSelectionSite`

`interface` · `src/usage.ts`

```ts
interface RootFieldSelectionSite {
  readonly operation: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly alias?: string;
  readonly args: string;
  readonly hasVariables: boolean;
}
```

### `SchemaUsageOptions`

`interface` · `src/usage.ts`

```ts
interface SchemaUsageOptions {
  readonly type?: string | undefined;
  readonly unused?: boolean | undefined;
  readonly overlaps?: boolean | undefined;
  readonly client?: string | undefined;
}
```

### `SchemaUsageReport`

`interface` · `src/usage.ts`

```ts
interface SchemaUsageReport {
  readonly client?: string;
  readonly clients?: readonly string[];
  readonly documents: number;
  readonly unusedOnly: boolean;
  readonly unusedNote?: string;
  readonly entries: readonly UsageEntry[];
  readonly overlaps?: readonly RootFieldOverlap[];
  readonly diagnostics: readonly Diagnostic[];
  readonly typeFilterMatched: boolean;
  readonly availableTypes: readonly string[];
}
```

### `UsageEntry`

`interface` · `src/usage.ts`

```ts
interface UsageEntry {
  readonly coordinate: string;
  readonly parentType: string;
  readonly parentKind: UsageTypeKind;
  readonly name: string;
  readonly memberKind: UsageMemberKind;
  readonly type: string;
  readonly deprecated: boolean;
  readonly deprecationReason?: string;
  readonly used: boolean;
  readonly aliases: readonly string[];
  readonly operations: readonly string[];
  readonly sites: readonly UsageSite[];
  readonly client?: string;
}
```

### `UsageMemberKind`

`type` · `src/usage.ts`

```ts
type UsageMemberKind = "field" | "inputField" | "enumValue" | "unionMember";
```

### `UsageSite`

`interface` · `src/usage.ts`

```ts
interface UsageSite {
  readonly document: string;
  readonly kind: ArtifactKind;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly alias?: string;
  readonly operations: readonly string[];
}
```

### `UsageTypeKind`

`type` · `src/usage.ts`

```ts
type UsageTypeKind = "object" | "interface" | "union" | "enum" | "input";
```

### `analyzeSchemaImpact`

`function` · `src/impact.ts`

```ts
async function analyzeSchemaImpact(
  config: ResolvedConfig,
  options: SchemaImpactOptions,
): Promise<SchemaImpactReport>;
```

### `AffectedDeployedOperation`

`interface` · `src/impact.ts`

```ts
interface AffectedDeployedOperation {
  readonly manifest: string;
  readonly operation: string;
  readonly id?: string;
  readonly deployedOnly: boolean;
  readonly errors: readonly string[];
}
```

### `AffectedSourceSite`

`interface` · `src/impact.ts`

```ts
interface AffectedSourceSite {
  readonly document: string;
  readonly kind: ArtifactKind;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly operations: readonly string[];
  readonly errors: readonly string[];
}
```

### `ImpactChange`

`interface` · `src/impact.ts`

```ts
interface ImpactChange {
  readonly severity: ImpactSeverity;
  readonly kind: string;
  readonly coordinate: string;
  readonly message: string;
  readonly affectedSource: readonly AffectedSourceSite[];
  readonly affectedDeployed: readonly AffectedDeployedOperation[];
}
```

### `ImpactFailOn`

`type` · `src/impact.ts`

```ts
type ImpactFailOn = "breaking" | "risk" | "deprecated" | "none";
```

### `ImpactSeverity`

`type` · `src/impact.ts`

```ts
type ImpactSeverity = "breaking" | "risk" | "deprecated" | "safe";
```

### `ImpactSummary`

`interface` · `src/impact.ts`

```ts
interface ImpactSummary {
  readonly breaking: number;
  readonly risk: number;
  readonly deprecated: number;
  readonly safe: number;
  readonly sourceDocuments: number;
  readonly deployedOperations: number;
  readonly deployedOnlyOperations: number;
}
```

### `SchemaImpactOptions`

`interface` · `src/impact.ts`

```ts
interface SchemaImpactOptions {
  readonly nextSchema: string;
  readonly manifests?: readonly string[] | undefined;
  readonly failOn?: ImpactFailOn | undefined;
  readonly client?: string | undefined;
  readonly cwd?: string | undefined;
}
```

### `SchemaImpactReport`

`interface` · `src/impact.ts`

```ts
interface SchemaImpactReport {
  readonly ok: boolean;
  readonly failOn: ImpactFailOn;
  readonly client?: string;
  readonly summary: ImpactSummary;
  readonly changes: readonly ImpactChange[];
  readonly diagnostics: readonly Diagnostic[];
}
```

### `analyzeDocumentCardinality`

`function` · `src/cardinality.ts`

```ts
function analyzeDocumentCardinality(
  schemaSdl: string,
  documentRaw: string,
  options?: DocumentCardinalityOptions,
): DocumentCardinality;
```

### `CardinalityBound`

`interface` · `src/cardinality.ts`

```ts
interface CardinalityBound {
  readonly kind: CardinalityBoundKind;
  readonly value?: number;
  readonly argument?: string;
  readonly variable?: string;
}
```

### `CardinalityBoundKind`

`type` · `src/cardinality.ts`

```ts
type CardinalityBoundKind = "literal" | "default" | "variable" | "unbounded";
```

### `CardinalityEntry`

`interface` · `src/cardinality.ts`

```ts
interface CardinalityEntry {
  readonly path: readonly string[];
  readonly fieldType: string;
  readonly connection: boolean;
  readonly depth: number;
  readonly ownBound: CardinalityBound;
  readonly effectiveBound: CardinalityBound;
}
```

### `DocumentCardinality`

`interface` · `src/cardinality.ts`

```ts
interface DocumentCardinality {
  readonly lists: readonly CardinalityEntry[];
  readonly maxDepth: number;
  readonly worstBound?: CardinalityBound;
  readonly literalCount: number;
  readonly defaultCount: number;
  readonly variableCount: number;
  readonly unboundedCount: number;
}
```

### `DocumentCardinalityOptions`

`interface` · `src/cardinality.ts`

```ts
interface DocumentCardinalityOptions {
  readonly documentName?: string | undefined;
  readonly variableDefaults?: Readonly<Record<string, number>> | undefined;
}
```

### `analyzeOperationsDiff`

`function` · `src/diff.ts`

```ts
async function analyzeOperationsDiff(
  config: ResolvedConfig,
  options?: OperationsDiffOptions,
): Promise<OperationsDiffReport>;
```

### `DiffBaseSource`

`type` · `src/diff.ts`

```ts
type DiffBaseSource = "persisted" | "compiled";
```

### `DiffFailOn`

`type` · `src/diff.ts`

```ts
type DiffFailOn = "none" | "regression" | "unbounded" | "removed" | "any";
```

### `DiffOperationEntry`

`interface` · `src/diff.ts`

```ts
interface DiffOperationEntry {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly status: DiffOperationStatus;
  readonly beforeCardinality?: DocumentCardinality;
  readonly afterCardinality?: DocumentCardinality;
  readonly regression?: string;
}
```

### `DiffOperationStatus`

`type` · `src/diff.ts`

```ts
type DiffOperationStatus = "added" | "removed" | "changed";
```

### `OperationsDiffOptions`

`interface` · `src/diff.ts`

```ts
interface OperationsDiffOptions {
  readonly base?: string | undefined;
  readonly markdown?: boolean | undefined;
  readonly failOn?: DiffFailOn | undefined;
  readonly client?: string | undefined;
}
```

### `OperationsDiffReport`

`interface` · `src/diff.ts`

```ts
interface OperationsDiffReport {
  readonly ok: boolean;
  readonly baseRef: string;
  readonly mergeBase: string;
  readonly baseSource: DiffBaseSource;
  readonly failOn: DiffFailOn;
  readonly client?: string;
  readonly summary: OperationsDiffSummary;
  readonly operations: readonly DiffOperationEntry[];
  readonly markdown?: string;
  readonly diagnostics: readonly Diagnostic[];
}
```

### `OperationsDiffSummary`

`interface` · `src/diff.ts`

```ts
interface OperationsDiffSummary {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly renamed: number;
  readonly regressions: number;
  readonly unbounded: number;
}
```

### `generateDocumentFixture`

`function` · `src/fixture.ts`

```ts
async function generateDocumentFixture(
  config: ResolvedConfig,
  name: string,
  options?: DocumentFixtureOptions,
): Promise<DocumentFixtureResult>;
```

### `CustomScalarFixture`

`interface` · `src/fixture.ts`

```ts
interface CustomScalarFixture {
  readonly name: string;
  readonly tsType?: string;
  readonly example: unknown;
}
```

### `DocumentFixture`

`interface` · `src/fixture.ts`

```ts
interface DocumentFixture {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly rootType: string;
  readonly seed: number;
  readonly data: Record<string, unknown>;
  readonly variables?: Record<string, unknown>;
  readonly customScalars: readonly CustomScalarFixture[];
  readonly selectedTypes: Readonly<Record<string, string>>;
}
```

### `DocumentFixtureOptions`

`interface` · `src/fixture.ts`

```ts
interface DocumentFixtureOptions {
  readonly fragment?: boolean | undefined;
  readonly type?: string | undefined;
  readonly seed?: number | undefined;
  readonly client?: string | undefined;
}
```

### `DocumentFixtureResult`

`interface` · `src/fixture.ts`

```ts
interface DocumentFixtureResult {
  readonly fixture?: DocumentFixture;
  readonly available: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
  readonly invalidType?: InvalidTypeDetail;
  readonly client?: string;
}
```

### `InvalidTypeDetail`

`interface` · `src/fixture.ts`

```ts
interface InvalidTypeDetail {
  readonly requested: string;
  readonly abstractType: string;
  readonly possibleTypes: readonly string[];
}
```

### `fragmentImportViolation`

`function` · `src/fragment-ownership.ts`

```ts
function fragmentImportViolation(options: {
  readonly projectDir: string;
  readonly fragmentName: string;
  readonly fragmentFile: string;
  readonly importer: string;
  readonly mode: FragmentOwnershipMode;
}): string | undefined;
```

### `resolveFragmentOwner`

`function` · `src/fragment-ownership.ts`

```ts
function resolveFragmentOwner(
  fragmentFile: string,
  siblingFiles: readonly string[],
): string | undefined;
```

### `resolveFragmentOwnerFromDisk`

`function` · `src/fragment-ownership.ts`

```ts
function resolveFragmentOwnerFromDisk(fragmentFile: string): string | undefined;
```

### `FragmentOwnershipMode`

`type` · `src/fragment-ownership.ts`

```ts
type FragmentOwnershipMode = "auto" | "component" | "off";
```

### `base36`

`function` · `src/naming.ts`

```ts
function base36(value: number, length: number): string;
```

### `fnv1a32`

`function` · `src/naming.ts`

```ts
function fnv1a32(input: string): number;
```

### `hashDocument`

`function` · `src/hash.ts`

```ts
function hashDocument(raw: string): string;
```

### `toPosix`

`function` · `src/offsets.ts`

```ts
function toPosix(path: string): string;
```

### `matchesAny`

`function` · `src/glob.ts`

```ts
function matchesAny(patterns: readonly string[], path: string): boolean;
```

### `walkFiles`

`function` · `src/glob.ts`

```ts
async function walkFiles(
  root: string,
  include: readonly string[],
  exclude: readonly string[],
  diagnostics?: Diagnostic[],
  reportFile?: string,
): Promise<readonly DiscoveredFile[]>;
```

### `loadNativeModule`

`function` · `src/native.ts`

```ts
function loadNativeModule(): NativeModule | undefined;
```

### `missingCompilerMessage`

`function` · `src/native.ts`

```ts
function missingCompilerMessage(): string;
```

### `nativeModuleBuilt`

`function` · `src/native.ts`

```ts
function nativeModuleBuilt(): boolean;
```

### `nativeModulePath`

`function` · `src/native.ts`

```ts
function nativeModulePath(): string;
```

### `NativeModule`

`interface` · `src/native.ts`

```ts
interface NativeModule {
  version(): string;
  compile(requestJson: string): string;
  compileProject(requestJson: string): string;
  analyzeUsage?(requestJson: string): string;
  analyzeImpact?(requestJson: string): string;
  analyzeCardinality?(requestJson: string): string;
  analyzeDiff?(requestJson: string): string;
  generateFixture?(requestJson: string): string;
  lspCreateSession?(presetJson: string): number;
  lspHandleMessage?(sessionId: number, messageJson: string): string;
  lspCloseSession?(sessionId: number): void;
  contentMapperOpenProject?(requestJson: string): number;
  contentMapperTransform?(projectId: number, requestJson: string): string;
  contentMapperCloseProject?(projectId: number): void;
}
```

### `nativeConfig`

`function` · `src/rust-backend.ts`

```ts
function nativeConfig(config: ResolvedConfig): Record<string, unknown>;
```

Also exported from `@flamme-graphql/core/sfc`: [`analyzeVueSfc`](/api-reference/core#analyzevuesfc), [`createVueAnalyzer`](/api-reference/core#createvueanalyzer), [`SfcAnalysis`](/api-reference/core#sfcanalysis), [`SfcAnalyzer`](/api-reference/core#sfcanalyzer), [`SfcAnalyzerName`](/api-reference/core#sfcanalyzername), [`SfcFragmentBlock`](/api-reference/core#sfcfragmentblock), [`SfcScriptBlock`](/api-reference/core#sfcscriptblock).

Re-exported from [`@flamme-graphql/runtime`](/api-reference/runtime): [`Artifact`](/api-reference/runtime#artifact), [`ArtifactKind`](/api-reference/runtime#artifactkind), [`CachePolicy`](/api-reference/runtime#cachepolicy), [`DirectiveSpec`](/api-reference/runtime#directivespec), [`FieldSpec`](/api-reference/runtime#fieldspec), [`FragmentSpec`](/api-reference/runtime#fragmentspec), [`GraphQLValue`](/api-reference/runtime#graphqlvalue), [`InputObject`](/api-reference/runtime#inputobject), [`ListOperation`](/api-reference/runtime#listoperation), [`ListSpec`](/api-reference/runtime#listspec), [`LoadingSpec`](/api-reference/runtime#loadingspec), [`PaginationSpec`](/api-reference/runtime#paginationspec), [`RefetchSpec`](/api-reference/runtime#refetchspec), [`SubscriptionSelection`](/api-reference/runtime#subscriptionselection).

## `@flamme-graphql/core/sfc`

**Node only.** The SFC analyzer seam: the Vize and `@vue/compiler-sfc` backends behind one interface.

### `SfcParseError`

`class` · `src/sfc.ts`

```ts
class SfcParseError extends Error {
  readonly line: number;
  readonly column: number;
  constructor(message: string, line: number, column: number);
}
```

### `SfcScriptBlock`

`interface` · `src/sfc.ts`

```ts
interface SfcScriptBlock {
  readonly kind: "setup" | "script";
  readonly content: string;
  readonly offset: number;
  readonly lang: "js" | "jsx" | "ts" | "tsx";
  readonly attrs: Readonly<Record<string, string | true>>;
  readonly src?: string;
}
```

### `SfcFragmentBlock`

`interface` · `src/sfc.ts`

```ts
interface SfcFragmentBlock {
  readonly content: string;
  readonly offset: number;
  readonly tagStart: number;
  readonly tagEnd: number;
  readonly lang?: string;
}
```

### `SfcAnalysis`

`interface` · `src/sfc.ts`

```ts
interface SfcAnalysis {
  readonly scripts: readonly SfcScriptBlock[];
  readonly fragments?: readonly SfcFragmentBlock[];
}
```

### `SfcAnalyzerName`

`type` · `src/sfc.ts`

```ts
type SfcAnalyzerName = "vize" | "vue-compiler-sfc";
```

### `SfcAnalyzer`

`interface` · `src/sfc.ts`

```ts
interface SfcAnalyzer {
  readonly name: SfcAnalyzerName;
  analyze(source: string, filename: string): SfcAnalysis;
}
```

### `analyzeVueSfc`

`function` · `src/sfc.ts`

```ts
function analyzeVueSfc(source: string, filename: string): SfcAnalysis;
```

### `createVueAnalyzer`

`function` · `src/sfc.ts`

```ts
function createVueAnalyzer(): SfcAnalyzer;
```

## `@flamme-graphql/core/persisted`

Server-side loader, SHA-256 validator, and GraphQL Yoga / Envelop / APQ adapter for `.flamme/persisted.json` manifests.

### `PERSISTED_MANIFEST_FORMAT`

`const` · `src/persisted.ts`

```ts
const PERSISTED_MANIFEST_FORMAT: "flamme-persisted-query-manifest";
```

### `PERSISTED_MANIFEST_VERSION`

`const` · `src/persisted.ts`

```ts
const PERSISTED_MANIFEST_VERSION: 1;
```

### `PersistedOperationType`

`type` · `src/persisted.ts`

```ts
type PersistedOperationType = "query" | "mutation" | "subscription";
```

### `PersistedOperationEntry`

`interface` · `src/persisted.ts`

```ts
interface PersistedOperationEntry {
  readonly id: string;
  readonly name: string;
  readonly type: PersistedOperationType;
  readonly body: string;
}
```

### `PersistedQueryManifest`

`interface` · `src/persisted.ts`

```ts
interface PersistedQueryManifest {
  readonly format: typeof PERSISTED_MANIFEST_FORMAT;
  readonly version: typeof PERSISTED_MANIFEST_VERSION;
  readonly idRule: "sha256(raw)";
  readonly compiler: string;
  readonly operations: readonly PersistedOperationEntry[];
}
```

### `PersistedManifestOptions`

`interface` · `src/persisted.ts`

```ts
interface PersistedManifestOptions {
  readonly verifyHashes?: boolean;
}
```

### `PersistedOperationStore`

`interface` · `src/persisted.ts`

```ts
interface PersistedOperationStore {
  readonly format: string;
  readonly version: number;
  readonly compiler: string;
  readonly size: number;
  readonly operations: readonly PersistedOperationEntry[];
  readonly byId: ReadonlyMap<string, PersistedOperationEntry>;
  readonly byName: ReadonlyMap<string, PersistedOperationEntry>;
  get(id: string): string | null;
  has(id: string): boolean;
  getEntry(id: string): PersistedOperationEntry | undefined;
  getByName(name: string): PersistedOperationEntry | undefined;
  toRecord(): Record<string, string>;
}
```

### `PersistedRequestParams`

`interface` · `src/persisted.ts`

```ts
interface PersistedRequestParams {
  readonly query?: string | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
}
```

### `DocumentVerificationResult`

`interface` · `src/persisted.ts`

```ts
interface DocumentVerificationResult {
  readonly id: string;
  readonly allowed: boolean;
  readonly entry: PersistedOperationEntry | undefined;
}
```

### `PersistedOperationsHandler`

`interface` · `src/persisted.ts`

```ts
interface PersistedOperationsHandler {
  readonly store: PersistedOperationStore;
  getPersistedOperation(hash: string): string | null;
  extractPersistedOperationId(params: PersistedRequestParams): string | null;
  verifyDocument(query: string): DocumentVerificationResult;
  toRecord(): Record<string, string>;
}
```

### `PersistedManifestError`

`class` · `src/persisted.ts`

```ts
class PersistedManifestError extends Error {
  readonly name: "PersistedManifestError";
}
```

### `parsePersistedManifest`

`function` · `src/persisted.ts`

```ts
function parsePersistedManifest(
  input: string | PersistedQueryManifest | Readonly<Record<string, unknown>>,
  options?: PersistedManifestOptions,
): PersistedOperationStore;
```

### `loadPersistedManifest`

`function` · `src/persisted.ts`

```ts
function loadPersistedManifest(
  filePath: string,
  options?: PersistedManifestOptions,
): PersistedOperationStore;
```

### `loadPersistedManifests`

`function` · `src/persisted.ts`

```ts
function loadPersistedManifests(
  filePaths: readonly string[],
  options?: PersistedManifestOptions,
): PersistedOperationStore;
```

### `createPersistedOperations`

`function` · `src/persisted.ts`

```ts
function createPersistedOperations(
  source:
    | string
    | PersistedOperationStore
    | PersistedQueryManifest
    | Readonly<Record<string, unknown>>,
  options?: PersistedManifestOptions,
): PersistedOperationsHandler;
```
