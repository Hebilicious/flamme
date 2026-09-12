# API reference

Every symbol re-exported by each package's `src/index.ts`, with the signature as written at its
declaration site. Signatures are transcribed from the source; the last column names the declaring file.
Line numbers are deliberately omitted because the tree is under active development.

Notes:

- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax` import them with
  `import type { ... }`.
- Entries marked "re-exported from" are owned by another package and re-exported unchanged.
- A symbol exported from a module but not re-exported by an `index.ts` is not public; the
  [limitations page](limitations.md) explains why deep imports are unsupported.

Export counts: `@houdini-vue/core` 140, `@houdini-vue/runtime` 151, `@houdini-vue/vue` 40,
`@houdini-vue/vite` 77, `@houdini-vue/cli` 25, `@houdini-vue/router` 3.

## `@houdini-vue/core`

The framework-agnostic GraphQL compiler: config, schema, extraction, validation, IR and the generated
tree. Node only.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `BUILT_IN_SCALARS` | const | `Readonly<Record<string, string>> = { String: 'string', ID: 'string', Int: 'number', Float: 'number', Boolean: 'boolean' }` | config.ts |
| `CONFIG_FILE_NAMES` | const | `['houdini-vue.config.ts', 'graphql.config.ts'] as const` | config.ts |
| `DEFAULT_EXCLUDE` | const | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**'] as const` | config.ts |
| `DEFAULT_INCLUDE` | const | `['src/**/*.{vue,ts,tsx,graphql,gql}'] as const` | config.ts |
| `DEFAULT_RUNTIME_DIR` | const | `'.houdini-vue'` | config.ts |
| `ConfigError` | class | `class ConfigError extends Error; constructor(code: 'HV2001' \| 'HV2002' \| 'HV2004', message: string); readonly code: 'HV2001' \| 'HV2002' \| 'HV2004'` | diagnostics.ts (re-exported config.ts) |
| `defineConfig` | fn | `defineConfig(config: HoudiniVueConfig): HoudiniVueConfig` | config.ts |
| `findConfigFile` | fn | `findConfigFile(projectDir: string, configFile?: string): string \| undefined` | config.ts |
| `loadConfig` | fn | `async loadConfig(projectDir: string, options: LoadConfigOptions = {}): Promise<ResolvedConfig>` | config.ts |
| `resolveConfig` | fn | `resolveConfig(config: HoudiniVueConfig, projectDir: string): ResolvedConfig` | config.ts |
| `runtimeDirRelative` | fn | `runtimeDirRelative(config: ResolvedConfig): string` | config.ts |
| `CompilerPlugin` | interface | `CompilerPlugin { name: string; config?(config: HoudiniVueConfig): HoudiniVueConfig \| undefined; schema?(schema: SchemaIndex, projectDir: string): void; afterExtract?(documents: readonly unknown[], projectDir: string): void; validate?(document: unknown, diagnostics: DiagnosticSink): void; beforeEmit?(context: EmitContext): void; afterEmit?(context: EmitContext): void; }` | config.ts |
| `DiagnosticSink` | interface | `DiagnosticSink { report(diagnostic: Diagnostic): void; }` | config.ts |
| `EmitContext` | interface | `EmitContext { config: ResolvedConfig; documents: readonly unknown[]; runtimeDir: string; written: readonly string[]; }` | config.ts |
| `HoudiniVueConfig` | interface | `HoudiniVueConfig { schemaPath?: string; schema?: string \| Readonly<Record<string, unknown>>; url?: string; headers?: Readonly<Record<string, string>>; include?: readonly string[]; exclude?: readonly string[]; projectDir?: string; runtimeDir?: string; scalars?: Readonly<Record<string, ScalarConfig>>; types?: Readonly<Record<string, TypeConfig>>; defaultKeys?: readonly string[]; defaultCachePolicy?: CachePolicy; defaultPartial?: boolean; defaultPaginateMode?: 'SinglePage' \| 'Infinite'; defaultListPosition?: 'first' \| 'last'; defaultListTarget?: 'all' \| 'single'; defaultFragmentMasking?: 'enable' \| 'disable'; logLevel?: 'error' \| 'warn' \| 'info' \| 'debug'; plugins?: readonly CompilerPlugin[]; }` | config.ts |
| `LoadConfigOptions` | interface | `LoadConfigOptions { configFile?: string; overrides?: HoudiniVueConfig; fallback?: HoudiniVueConfig; }` | config.ts |
| `ResolvedConfig` | interface | `ResolvedConfig extends HoudiniVueConfig { projectDir: string; runtimeDir: string; include: readonly string[]; exclude: readonly string[]; types: Readonly<Record<string, TypeConfig>>; defaultKeys: readonly string[]; defaultCachePolicy: CachePolicy; defaultPartial: boolean; defaultPaginateMode: 'SinglePage' \| 'Infinite'; defaultListPosition: 'first' \| 'last'; defaultListTarget: 'all' \| 'single'; defaultFragmentMasking: 'enable' \| 'disable'; scalars: Readonly<Record<string, ScalarConfig>>; logLevel: 'error' \| 'warn' \| 'info' \| 'debug'; plugins: readonly CompilerPlugin[]; }` | config.ts |
| `ScalarConfig` | interface | `ScalarConfig { type: string; module?: string; default?: boolean; }` | config.ts |
| `TypeConfig` | interface | `TypeConfig { keys?: readonly string[]; }` | config.ts |
| `CompileError` | class | `class CompileError extends Error; constructor(diagnostics: readonly Diagnostic[]); readonly diagnostics: readonly Diagnostic[]` | diagnostics.ts |
| `EmitError` | class | `class EmitError extends Error; constructor(message: string); readonly code = 'HV2003' as const` | diagnostics.ts |
| `SchemaError` | class | `class SchemaError extends Error; constructor(message: string); readonly code = 'HV2002' as const` | diagnostics.ts |
| `createDiagnostic` | fn | `createDiagnostic(input: { readonly code: \HV${number}\; readonly severity: DiagnosticSeverity; readonly message: string; readonly location: SourceLocation; readonly related?: readonly RelatedInformation[]; readonly hint?: string }): Diagnostic` | diagnostics.ts |
| `formatDiagnostic` | fn | `formatDiagnostic(diagnostic: Diagnostic): string` | diagnostics.ts |
| `formatDiagnostics` | fn | `formatDiagnostics(diagnostics: readonly Diagnostic[]): string` | diagnostics.ts |
| `hasErrors` | fn | `hasErrors(diagnostics: readonly Diagnostic[]): boolean` | diagnostics.ts |
| `sortDiagnostics` | fn | `sortDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[]` | diagnostics.ts |
| `Diagnostic` | interface | `Diagnostic { code: HV${number}; severity: DiagnosticSeverity; message: string; location: SourceLocation; related?: readonly RelatedInformation[]; hint?: string; }` | diagnostics.ts |
| `DiagnosticSeverity` | type | `type DiagnosticSeverity = 'error' \| 'warning' \| 'info'` | diagnostics.ts |
| `RelatedInformation` | interface | `RelatedInformation { message: string; location: SourceLocation; }` | diagnostics.ts |
| `SourceLocation` | interface | `SourceLocation { file: string; line: number; column: number; length: number; }` | diagnostics.ts |
| `buildSchemaIndex` | fn | `buildSchemaIndex(sdl: string, options: SchemaIndexOptions = {}, file = 'schema.graphql'): SchemaIndex` | schema.ts |
| `hasDirectiveDefinition` | fn | `hasDirectiveDefinition(sdl: string, name: string): boolean` | schema.ts |
| `isNullableType` | fn | `isNullableType(type: GraphQLType): boolean` | schema.ts |
| `listDepth` | fn | `listDepth(type: GraphQLType): number` | schema.ts |
| `loadSchema` | fn | `async loadSchema(source: SchemaSource, options: SchemaIndexOptions = {}): Promise<SchemaIndex>` | schema.ts |
| `mergeDirectiveDefinitions` | fn | `mergeDirectiveDefinitions(sdl: string): string` | schema.ts |
| `namedTypeOf` | fn | `namedTypeOf(type: GraphQLType): GraphQLNamedType` | schema.ts |
| `typeRefString` | fn | `typeRefString(type: GraphQLType): string` | schema.ts |
| `INTROSPECTION_QUERY` | const | `const INTROSPECTION_QUERY: string` | schema.ts |
| `SCHEMA_DIRECTIVE_DEFINITIONS` | const | `readonly string[] (10 directive declarations and 3 enum declarations)` | schema.ts |
| `SchemaIndex` | interface | `SchemaIndex { schema: GraphQLSchema; possibleTypes: Readonly<Record<string, readonly string[]>>; keyFields: Readonly<Record<string, readonly string[]>>; keyFieldsForType(type: string): readonly string[]; isEmbedded(type: string): boolean; enums: Readonly<Record<string, readonly string[]>>; inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>; hash: string; sdl: string; indexSdl: string; schemaKeyFields: Readonly<Record<string, readonly string[]>>; hasKeyDirective: boolean; diagnostics: readonly Diagnostic[]; namedType(name: string): GraphQLNamedType \| undefined; fieldType(type: string, field: string): GraphQLOutputType \| undefined; }` | schema.ts |
| `SchemaIndexOptions` | interface | `SchemaIndexOptions { scalars?: Readonly<Record<string, ScalarConfig>>; types?: Readonly<Record<string, TypeConfig>>; defaultKeys?: readonly string[]; }` | schema.ts |
| `SchemaSource` | interface | `SchemaSource { schemaPath?: string; schema?: string \| Readonly<Record<string, unknown>>; url?: string; headers?: Readonly<Record<string, string>>; projectDir: string; }` | schema.ts |
| `extractProject` | fn | `async extractProject(config: ResolvedConfig, options: ExtractOptions = {}): Promise<ExtractResult>` | extract.ts |
| `isIncluded` | fn | `isIncluded(config: ResolvedConfig, path: string): boolean` | extract.ts |
| `scanCode` | fn | `scanCode(code: string, file: string, relativePath: string, offset: number, source: string, lang: 'js' \| 'jsx' \| 'ts' \| 'tsx'): ScanResult` | extract.ts |
| `unescapeTemplate` | fn | `unescapeTemplate(raw: string): string` | extract.ts |
| `walkAst` | fn | `walkAst(node: BabelNode, visit: (node: BabelNode) => void): void` | extract.ts |
| `DocumentSurface` | type | `type DocumentSurface = 'file' \| 'tag' \| 'script' \| 'gql-block'` | extract.ts |
| `ExtractOptions` | interface | `ExtractOptions { files?: readonly string[]; }` | extract.ts |
| `ExtractResult` | interface | `ExtractResult { documents: readonly RawDocument[]; diagnostics: readonly Diagnostic[]; imports: readonly GqlImport[]; importedNames: readonly string[]; files: readonly DiscoveredFile[]; }` | extract.ts |
| `GqlImport` | interface | `GqlImport { file: string; relativePath: string; specifier: string; resolved: string \| undefined; offset: number; source: string; }` | extract.ts |
| `RawDocument` | interface | `RawDocument { name: string; kind: ArtifactKind; raw: string; file: string; relativePath: string; surface: DocumentSurface; offset: number; start: number; end: number; sourceOffsets: readonly number[]; blockIndex?: number; ast: DocumentNode; source: string; }` | extract.ts |
| `ScanResult` | interface | `ScanResult { candidates: readonly Candidate[]; diagnostics: readonly Diagnostic[]; imports: readonly GqlImport[]; importedNames: readonly string[]; unbound: readonly number[]; }` | extract.ts |
| `analyzeVueSfc` | fn | `analyzeVueSfc(source: string, filename: string): SfcAnalysis` | sfc.ts |
| `createVueAnalyzer` | fn | `createVueAnalyzer(): SfcAnalyzer` | sfc.ts |
| `deriveBlockName` | fn | `deriveBlockName(content: string, attrs: Readonly<Record<string, string \| true>>): { readonly name: string \| undefined; readonly ast: DocumentNode \| undefined; readonly error: string \| undefined }` | sfc.ts |
| `SfcAnalysis` | interface | `SfcAnalysis { scripts: readonly SfcScriptBlock[]; customBlocks: readonly SfcCustomBlock[]; }` | sfc.ts |
| `SfcAnalyzer` | interface | `SfcAnalyzer { name: SfcAnalyzerName; analyze(source: string, filename: string): SfcAnalysis; }` | sfc.ts |
| `SfcAnalyzerName` | type | `type SfcAnalyzerName = 'vize' \| 'vue-compiler-sfc'` | sfc.ts |
| `SfcCustomBlock` | interface | `SfcCustomBlock { type: string; content: string; offset: number; index: number; attrs: Readonly<Record<string, string \| true>>; name: string \| undefined; src?: string; }` | sfc.ts |
| `SfcScriptBlock` | interface | `SfcScriptBlock { kind: 'setup' \| 'script'; content: string; offset: number; lang: 'js' \| 'jsx' \| 'ts' \| 'tsx'; attrs: Readonly<Record<string, string \| true>>; src?: string; }` | sfc.ts |
| `RESERVED_DIRECTIVES` | const | `readonly string[] = ['required','plural','refetch','refetchable','arguments','with','optimisticKey','listID','parentID','includeListID','when','when_not','allLists','listTarget','endpoint','session','componentField','__runtimeScalar']` | validate.ts |
| `SUPPORTED_DIRECTIVES` | const | `readonly string[] = ['loading','paginate','list','mask_enable','mask_disable','cache','dedupe','prepend','append']` | validate.ts |
| `PASS_THROUGH_DIRECTIVES` | const | `readonly string[] = ['include', 'skip']` | validate.ts |
| `compilerVersionMajor` | fn | `compilerVersionMajor(): string` | validate.ts |
| `directiveArguments` | fn | `directiveArguments(directive: DirectiveNode): Record<string, GraphQLValue>` | validate.ts |
| `directiveHasArgument` | fn | `directiveHasArgument(directive: DirectiveNode \| undefined, name: string): boolean` | validate.ts |
| `directiveIntArgument` | fn | `directiveIntArgument(directive: DirectiveNode \| undefined, name: string): number \| undefined` | validate.ts |
| `directiveStringArgument` | fn | `directiveStringArgument(directive: DirectiveNode \| undefined, name: string): string \| undefined` | validate.ts |
| `documentWithFragments` | fn | `documentWithFragments(document: RawDocument, index: DocumentIndex): DocumentNode` | validate.ts |
| `findDirective` | fn | `findDirective(node: ASTNode, name: string): DirectiveNode \| undefined` | validate.ts |
| `findFragmentCycle` | fn | `findFragmentCycle(name: string, index: DocumentIndex): readonly string[] \| undefined` | validate.ts |
| `indexProject` | fn | `indexProject(documents: readonly RawDocument[], schema: SchemaIndex, diagnostics: Diagnostic[]): DocumentIndex` | validate.ts |
| `listElementType` | fn | `listElementType(type: GraphQLOutputType, schema: SchemaIndex): { readonly type: string; readonly connection: boolean }` | validate.ts |
| `listFragmentAction` | fn | `listFragmentAction(name: string): { readonly list: string; readonly action: 'insert' \| 'remove' \| 'toggle' } \| undefined` | validate.ts |
| `validateProject` | fn | `validateProject(options: ValidateOptions): readonly Diagnostic[]` | validate.ts |
| `valueNodeToGraphQLValue` | fn | `valueNodeToGraphQLValue(node: ValueNode): GraphQLValue` | validate.ts |
| `DocumentIndex` | interface | `DocumentIndex { operations: readonly RawDocument[]; fragments: ReadonlyMap<string, FragmentDefinition>; lists: Map<string, ListRegistration>; spreadGraph: ReadonlyMap<string, readonly string[]>; }` | validate.ts |
| `FragmentDefinition` | interface | `FragmentDefinition { name: string; typeCondition: string; ast: FragmentDefinitionNode; document: RawDocument; }` | validate.ts |
| `ListRegistration` | interface | `ListRegistration { name: string; type: string; connection: boolean; document: RawDocument; spec: ListSpec; offset: number; }` | validate.ts |
| `ValidateOptions` | interface | `ValidateOptions { config: ResolvedConfig; schema: SchemaIndex; documents: readonly RawDocument[]; imports?: readonly GqlImport[]; importedNames?: readonly string[]; index?: DocumentIndex; }` | validate.ts |
| `buildIr` | fn | `buildIr(document: RawDocument, index: DocumentIndex, schema: SchemaIndex, config: ResolvedConfig): IrDocument` | ir.ts |
| `printRaw` | fn | `printRaw(document: RawDocument, definition: OperationDefinitionNode \| FragmentDefinitionNode, index: DocumentIndex, schema: SchemaIndex, paginated: readonly PaginatedField[]): string` | ir.ts |
| `transitiveSpreads` | fn | `transitiveSpreads(definition: OperationDefinitionNode \| FragmentDefinitionNode, index: DocumentIndex): readonly string[]` | ir.ts |
| `IrDocument` | interface | `IrDocument { name: string; kind: ArtifactKind; raw: string; hash: string; file: string; source: string; rootType: string; selection: SubscriptionSelection; input: InputObject; refetch?: RefetchSpec; pluginData: Readonly<Record<string, unknown>>; enableLoadingState?: 'local' \| 'global'; policy?: CachePolicy; partial?: boolean; paginated: readonly (readonly string[])[]; lists: readonly string[]; injectedKeys: ReadonlyMap<string, string>; fragmentTypes: ReadonlyMap<string, string>; fragmentSelections: ReadonlyMap<string, SubscriptionSelection>; ast: DocumentNode; document: RawDocument; }` | ir.ts |
| `COMPILER_VERSION` | const | `'0.0.0'` | emit.ts |
| `RUNTIME_VERSION` | const | `'0.0.0'` | emit.ts |
| `emitAmbient` | fn | `emitAmbient(documents: readonly IrDocument[]): string` | emit.ts |
| `emitArtifact` | fn | `emitArtifact(document: IrDocument, schema: SchemaIndex, config: ResolvedConfig): string` | emit.ts |
| `emitEnums` | fn | `emitEnums(schema: SchemaIndex): string` | emit.ts |
| `emitIndex` | fn | `emitIndex(documents: readonly IrDocument[]): string` | emit.ts |
| `emitInputs` | fn | `emitInputs(schema: SchemaIndex): string` | emit.ts |
| `emitManifest` | fn | `emitManifest(documents: readonly IrDocument[], schema: SchemaIndex, config: ResolvedConfig): string` | emit.ts |
| `emitRuntimeIndex` | fn | `emitRuntimeIndex(schema: SchemaIndex, config: ResolvedConfig): string` | emit.ts |
| `emitSchemaFile` | fn | `emitSchemaFile(schema: SchemaIndex): string` | emit.ts |
| `emitTree` | fn | `emitTree(documents: readonly IrDocument[], schema: SchemaIndex, config: ResolvedConfig): ReadonlyMap<string, string>` | emit.ts |
| `emitTsconfig` | fn | `emitTsconfig(): string` | emit.ts |
| `compileProject` | fn | `async compileProject(config: ResolvedConfig, options: GenerateOptions = {}): Promise<CodegenResult>` | generate.ts |
| `emitProject` | fn | `async emitProject(result: RunResult, options: GenerateOptions = {}): Promise<readonly string[]>` | generate.ts |
| `generate` | fn | `async generate(projectDirOrConfig: string \| ResolvedConfig \| HoudiniVueConfig, options: GenerateOptions = {}): Promise<CodegenResult>` | generate.ts |
| `relativePath` | fn | `relativePath(config: ResolvedConfig, absolute: string): string` | generate.ts |
| `CodegenResult` | interface | `CodegenResult { artifacts: readonly CompiledArtifact[]; diagnostics: readonly Diagnostic[]; written: readonly string[]; }` | generate.ts |
| `CompiledArtifact` | interface | `CompiledArtifact { name: string; kind: IrDocument['kind']; hash: string; raw: string; file: string; source: string; artifactFile: string; paginated: readonly (readonly string[])[]; lists: readonly string[]; }` | generate.ts |
| `GenerateOptions` | interface | `GenerateOptions { files?: readonly string[]; update?: boolean; check?: boolean; }` | generate.ts |
| `artifactModulePath` | fn | `artifactModulePath(name: string): string` | naming.ts |
| `base36` | fn | `base36(value: number, length: number): string` | naming.ts |
| `canonicalJson` | fn | `canonicalJson(value: GraphQLValue \| Readonly<Record<string, GraphQLValue>>): string` | naming.ts |
| `cloneFragmentName` | fn | `cloneFragmentName(name: string, args: Readonly<Record<string, GraphQLValue>>): string` | naming.ts |
| `fnv1a32` | fn | `fnv1a32(input: string): number` | naming.ts |
| `isIdentifier` | fn | `isIdentifier(name: string): boolean` | naming.ts |
| `hashDocument` | fn | `hashDocument(raw: string): string` | hash.ts |
| `buildLineIndex` | fn | `buildLineIndex(text: string): readonly number[]` | offsets.ts |
| `columnAt` | fn | `columnAt(lineIndex: readonly number[], offset: number): number` | offsets.ts |
| `lineAt` | fn | `lineAt(lineIndex: readonly number[], offset: number): number` | offsets.ts |
| `locationAt` | fn | `locationAt(text: string, file: string, offset: number, length = 1): SourceLocation` | offsets.ts |
| `nodeRange` | fn | `nodeRange(node: { readonly loc?: { readonly start: number; readonly end: number } \| undefined }, text: string): { readonly start: number; readonly end: number }` | offsets.ts |
| `toPosix` | fn | `toPosix(path: string): string` | offsets.ts |
| `expandBraces` | fn | `expandBraces(pattern: string): readonly string[]` | glob.ts |
| `globToRegExp` | fn | `globToRegExp(pattern: string): RegExp` | glob.ts |
| `matchesAny` | fn | `matchesAny(patterns: readonly string[], path: string): boolean` | glob.ts |
| `matchesGlob` | fn | `matchesGlob(pattern: string, path: string): boolean` | glob.ts |
| `walkFiles` | fn | `async walkFiles(root: string, include: readonly string[], exclude: readonly string[], diagnostics: Diagnostic[] = [], reportFile = 'houdini-vue.config.ts'): Promise<readonly DiscoveredFile[]>` | glob.ts |
| `DiscoveredFile` | interface | `DiscoveredFile { absolute: string; relative: string; }` | glob.ts |
| `Artifact` | type/interface | `interface Artifact<K extends ArtifactKind = ArtifactKind, TData = unknown, TInput = unknown, TKey = unknown> { readonly name: string; readonly kind: K; readonly hash: string; readonly raw: string; readonly rootType: string; readonly selection: SubscriptionSelection; readonly input?: InputObject; readonly stripVariables: readonly string[]; readonly refetch?: RefetchSpec; readonly operations?: readonly ListOperation[]; readonly pluginData: Readonly<Record<string, unknown>>; readonly policy?: CachePolicy; readonly partial?: boolean; readonly enableLoadingState?: 'local' \| 'global'; readonly optimisticKeys?: boolean; readonly __data?: TData; readonly __input?: TInput; readonly __key?: TKey; }` | contract.ts → runtime/src/artifact.ts |
| `ArtifactKind` | type | `type ArtifactKind = 'query' \| 'fragment' \| 'mutation' \| 'subscription'` | runtime/src/artifact.ts |
| `CachePolicy` | type | `type CachePolicy = 'CacheOrNetwork' \| 'NetworkOnly' \| 'CacheAndNetwork' \| 'CacheOnly'` | runtime/src/artifact.ts |
| `DirectiveSpec` | interface | `interface DirectiveSpec { readonly name: string; readonly arguments: Readonly<Record<string, GraphQLValue>>; }` | runtime/src/artifact.ts |
| `FieldSpec` | interface | `interface FieldSpec { readonly type: string; readonly modifiers: string; readonly keyRaw: string; readonly selection?: SubscriptionSelection; readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>; readonly nullable?: boolean; readonly required?: boolean; readonly visible?: boolean; readonly abstract?: boolean; readonly abstractHasRequired?: boolean; readonly directives?: readonly DirectiveSpec[]; readonly loading?: LoadingSpec; readonly list?: ListSpec; readonly filters?: Readonly<Record<string, GraphQLValue>>; readonly pagination?: PaginationSpec; readonly updates?: readonly ('append' \| 'prepend')[]; readonly operations?: readonly ListOperation[]; readonly optimisticKey?: boolean; }` | runtime/src/artifact.ts |
| `FragmentSpec` | interface | `interface FragmentSpec { readonly arguments: Readonly<Record<string, GraphQLValue>>; readonly loading?: boolean; }` | runtime/src/artifact.ts |
| `GraphQLValue` | type | `type GraphQLValue = { readonly kind: 'Variable'; readonly name: string } \| { readonly kind: 'IntValue' \| 'FloatValue'; readonly value: string } \| { readonly kind: 'StringValue' \| 'EnumValue'; readonly value: string } \| { readonly kind: 'BooleanValue'; readonly value: boolean } \| { readonly kind: 'NullValue' } \| { readonly kind: 'ListValue'; readonly values: readonly GraphQLValue[] } \| { readonly kind: 'ObjectValue'; readonly fields: Readonly<Record<string, GraphQLValue>> }` | runtime/src/artifact.ts |
| `InputObject` | interface | `interface InputObject { readonly fields: Readonly<Record<string, string>>; readonly types: Readonly<Record<string, Readonly<Record<string, string>>>>; readonly defaults: Readonly<Record<string, unknown>>; readonly runtimeScalars: Readonly<Record<string, string>>; }` | runtime/src/artifact.ts |
| `ListOperation` | interface | `interface ListOperation { readonly action: 'insert' \| 'remove' \| 'delete' \| 'toggle' \| 'modify' \| 'upsert'; readonly list: string; readonly position?: 'first' \| 'last'; readonly target?: 'all' \| 'single'; readonly path?: readonly string[]; }` | runtime/src/artifact.ts |
| `ListSpec` | interface | `interface ListSpec { readonly name: string; readonly connection: boolean; readonly type: string; readonly includeListID?: boolean; }` | runtime/src/artifact.ts |
| `LoadingSpec` | interface | `interface LoadingSpec { readonly kind: 'value' \| 'continue'; readonly list?: { readonly depth: number; readonly count: number }; }` | runtime/src/artifact.ts |
| `PaginationSpec` | interface | `interface PaginationSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly pageSize: number; readonly embedded: boolean; readonly targetType: string; readonly paginated: boolean; readonly direction: 'forward' \| 'backward' \| 'both'; readonly supportsForward: boolean; readonly supportsBackward: boolean; readonly cursorType?: string; }` | runtime/src/artifact.ts |
| `RefetchSpec` | interface | `interface RefetchSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly pageSize: number; readonly embedded: boolean; readonly targetType: string; readonly paginated: boolean; readonly direction: 'forward' \| 'backward' \| 'both'; }` | runtime/src/artifact.ts |
| `SubscriptionSelection` | interface | `interface SubscriptionSelection { readonly fields?: Readonly<Record<string, FieldSpec>>; readonly fragments?: Readonly<Record<string, FragmentSpec>>; readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>; }` | runtime/src/artifact.ts |
| `version` | const | `COMPILER_VERSION re-exported: export { COMPILER_VERSION as version } from './emit.js'` | emit.ts / index.ts |

## `@houdini-vue/runtime`

The client, document store, plugin pipeline, normalized cache and the artifact/result types every other
package compiles against. No workspace dependencies.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `isLoaded` | fn | `export function isLoaded<T>(value: T): value is LoadedBranchOf<T>` | loading.ts |
| `isPending` | fn | `export function isPending<T>(value: T): value is T & LoadingType` | loading.ts |
| `LOADING_FRAME` | const | `unique symbol = Symbol.for('houdini-vue.loadingFrame')` | loading.ts |
| `markLoadingFrame` | fn | `markLoadingFrame<T extends object>(frame: T): T` | loading.ts |
| `isLoadingFrame` | fn | `isLoadingFrame(value: unknown): value is Record<string, unknown>` | loading.ts |
| `Pending` | class | `export class Pending { declare private readonly __brand: typeof brand; private constructor() {} static { pendingValue = new Pending(); Object.freeze(pendingValue); } }` | loading.ts |
| `PendingValue` | const | `export const PendingValue: Pending = pendingValue;` | loading.ts |
| `fragmentKey` | const | `export const fragmentKey = ' $fragments';` | mask.ts |
| `isFragmentRef` | fn | `export function isFragmentRef(value: unknown): value is FragmentRef` | mask.ts |
| `ClientDisposedError` | class | `class ClientDisposedError extends HoudiniRuntimeError { readonly code = 'HV4006'; constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `FrozenSnapshotError` | class | `class FrozenSnapshotError extends HoudiniRuntimeError { readonly code = 'HV4008'; readonly recordId: RecordId; constructor(message: string, recordId: RecordId, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `GraphQLHttpError` | class | `class GraphQLHttpError extends HoudiniRuntimeError { readonly code = 'HV3003'; readonly status: number; readonly body: string; constructor(message: string, status: number, body: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `HoudiniRuntimeError` | class | `abstract class HoudiniRuntimeError extends Error { abstract readonly code: HV${number}; declare readonly hint?: string; protected constructor(message: string, options: HoudiniRuntimeErrorOptions) }` | errors.ts |
| `HttpError` | class | `class HttpError extends HoudiniRuntimeError { readonly code = 'HV3002'; readonly status: number; readonly body: string; constructor(message: string, status: number, body: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `MaskedFieldReadError` | class | `class MaskedFieldReadError extends HoudiniRuntimeError { readonly code = 'HV4007'; readonly field: string; readonly recordId: RecordId; constructor(message: string, field: string, recordId: RecordId, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `MissingFragmentSpreadError` | class | `class MissingFragmentSpreadError extends HoudiniRuntimeError { readonly code = 'HV4002'; readonly fragment: string; readonly parent: RecordId; constructor(message: string, fragment: string, parent: RecordId, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `MissingRecordError` | class | `class MissingRecordError extends HoudiniRuntimeError { readonly code = 'HV4001'; readonly type: string; constructor(message: string, type: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `NetworkError` | class | `class NetworkError extends HoudiniRuntimeError { readonly code = 'HV3001'; declare readonly cause?: unknown; constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `SnapshotVersionMismatchError` | class | `class SnapshotVersionMismatchError extends HoudiniRuntimeError { readonly code = 'HV4005'; readonly found: number; readonly expected = 1; constructor(message: string, found: number, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `SubscriptionTransportError` | class | `class SubscriptionTransportError extends HoudiniRuntimeError { readonly code = 'HV3004'; constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `UnknownListError` | class | `class UnknownListError extends HoudiniRuntimeError { readonly code = 'HV4003'; readonly list: string; constructor(message: string, list: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `UnknownPaginationError` | class | `class UnknownPaginationError extends HoudiniRuntimeError { readonly code = 'HV4004'; readonly artifact: string; constructor(message: string, artifact: string, options: HoudiniRuntimeErrorOptions = {}) }` | errors.ts |
| `Artifact` | interface | `interface Artifact<K extends ArtifactKind = ArtifactKind, TData = unknown, TInput = unknown, TKey = unknown> { readonly name: string; readonly kind: K; readonly hash: string; readonly raw: string; readonly rootType: string; readonly selection: SubscriptionSelection; readonly input?: InputObject; readonly stripVariables: readonly string[]; readonly refetch?: RefetchSpec; readonly operations?: readonly ListOperation[]; readonly pluginData: Readonly<Record<string, unknown>>; readonly policy?: CachePolicy; readonly partial?: boolean; readonly enableLoadingState?: 'local' \| 'global'; readonly optimisticKeys?: boolean; readonly __data?: TData; readonly __input?: TInput; readonly __key?: TKey; }` | artifact.ts |
| `ArtifactData` | type | `type ArtifactData<A> = A extends { readonly __data?: infer D } ? D : never` | artifact.ts |
| `ArtifactInput` | type | `type ArtifactInput<A> = A extends { readonly __input?: infer I } ? I : never` | artifact.ts |
| `ArtifactKey` | type | `type ArtifactKey<A> = A extends { readonly __key?: infer K } ? K : never` | artifact.ts |
| `ArtifactKind` | type | `type ArtifactKind = 'query' \| 'fragment' \| 'mutation' \| 'subscription'` | artifact.ts |
| `CachePolicy` | type | `type CachePolicy = 'CacheOrNetwork' \| 'NetworkOnly' \| 'CacheAndNetwork' \| 'CacheOnly'` | artifact.ts |
| `DataSource` | type | `type DataSource = 'cache' \| 'network' \| 'partial' \| 'optimistic'` | artifact.ts |
| `DirectiveSpec` | interface | `interface DirectiveSpec { readonly name: string; readonly arguments: Readonly<Record<string, GraphQLValue>>; }` | artifact.ts |
| `FieldSpec` | interface | `interface FieldSpec { readonly type: string; readonly modifiers: string; readonly keyRaw: string; readonly selection?: SubscriptionSelection; readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>; readonly nullable?: boolean; readonly required?: boolean; readonly visible?: boolean; readonly abstract?: boolean; readonly abstractHasRequired?: boolean; readonly directives?: readonly DirectiveSpec[]; readonly loading?: LoadingSpec; readonly list?: ListSpec; readonly filters?: Readonly<Record<string, GraphQLValue>>; readonly pagination?: PaginationSpec; readonly updates?: readonly ('append' \| 'prepend')[]; readonly operations?: readonly ListOperation[]; readonly optimisticKey?: boolean; }` | artifact.ts |
| `FragmentKey` | type | `type FragmentKey = string` | artifact.ts |
| `FragmentMarker` | type | `type FragmentMarker = Readonly<Record<string, FragmentReference>>` | artifact.ts |
| `FragmentRef` | type | `type FragmentRef = FragmentReference` | artifact.ts |
| `FragmentReference` | interface | `interface FragmentReference { readonly parent: RecordId; readonly variables: Variables; }` | artifact.ts |
| `FragmentSpec` | interface | `interface FragmentSpec { readonly arguments: Readonly<Record<string, GraphQLValue>>; readonly loading?: boolean; }` | artifact.ts |
| `FrameKey` | interface | `interface FrameKey { readonly ' $loadingFrame'?: undefined; }` | artifact.ts |
| `GraphQLValue` | type | `type GraphQLValue = { readonly kind: 'Variable'; readonly name: string } \| { readonly kind: 'IntValue' \| 'FloatValue'; readonly value: string } \| { readonly kind: 'StringValue' \| 'EnumValue'; readonly value: string } \| { readonly kind: 'BooleanValue'; readonly value: boolean } \| { readonly kind: 'NullValue' } \| { readonly kind: 'ListValue'; readonly values: readonly GraphQLValue[] } \| { readonly kind: 'ObjectValue'; readonly fields: Readonly<Record<string, GraphQLValue>> }` | artifact.ts |
| `InputObject` | interface | `interface InputObject { readonly fields: Readonly<Record<string, string>>; readonly types: Readonly<Record<string, Readonly<Record<string, string>>>>; readonly defaults: Readonly<Record<string, unknown>>; readonly runtimeScalars: Readonly<Record<string, string>>; }` | artifact.ts |
| `ListOperation` | interface | `interface ListOperation { readonly action: 'insert' \| 'remove' \| 'delete' \| 'toggle' \| 'modify' \| 'upsert'; readonly list: string; readonly position?: 'first' \| 'last'; readonly target?: 'all' \| 'single'; readonly path?: readonly string[]; }` | artifact.ts |
| `ListSpec` | interface | `interface ListSpec { readonly name: string; readonly connection: boolean; readonly type: string; readonly includeListID?: boolean; }` | artifact.ts |
| `LoadingSpec` | interface | `interface LoadingSpec { readonly kind: 'value' \| 'continue'; readonly list?: { readonly depth: number; readonly count: number }; }` | artifact.ts |
| `PaginationSpec` | interface | `interface PaginationSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly pageSize: number; readonly embedded: boolean; readonly targetType: string; readonly paginated: boolean; readonly direction: 'forward' \| 'backward' \| 'both'; readonly supportsForward: boolean; readonly supportsBackward: boolean; readonly cursorType?: string; }` | artifact.ts |
| `RecordId` | type | `type RecordId = string` | artifact.ts |
| `RefetchSpec` | interface | `interface RefetchSpec { readonly path: readonly string[]; readonly method: 'cursor' \| 'offset'; readonly mode: 'SinglePage' \| 'Infinite'; readonly pageSize: number; readonly embedded: boolean; readonly targetType: string; readonly paginated: boolean; readonly direction: 'forward' \| 'backward' \| 'both'; }` | artifact.ts |
| `SubscriptionSelection` | interface | `interface SubscriptionSelection { readonly fields?: Readonly<Record<string, FieldSpec>>; readonly fragments?: Readonly<Record<string, FragmentSpec>>; readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>; }` | artifact.ts |
| `Variables` | type | `type Variables = Readonly<Record<string, unknown>>` | artifact.ts |
| `LoadedBranchOf` | type | `type LoadedBranchOf<T> = Exclude<T, { readonly ' $loadingFrame': true }>` | loading.ts |
| `LoadingType` | type | `type LoadingType = Pending` | loading.ts |
| `Client` | class | `class Client { readonly cache: Cache; readonly config: ResolvedClientConfig; constructor(config: ClientConfig) }` | client.ts |
| `clientRequests` | fn | `export function clientRequests(client: Client): RequestRegistry` | client.ts |
| `createClient` | fn | `export function createClient(config: ClientConfig): Client` | client.ts |
| `isClientDisposed` | fn | `export function isClientDisposed(client: Client): boolean` | client.ts |
| `pluginsFor` | fn | `export function pluginsFor(client: Client, kind: ArtifactKind): readonly ClientPlugin[]` | client.ts |
| `ClientConfig` | interface | `interface ClientConfig { readonly fetch: TransportFn; readonly subscribe?: SubscribeFn; readonly cache?: Cache; readonly plugins?: readonly ClientPlugin[]; readonly cachePolicy?: CachePolicy; readonly partial?: boolean; readonly keys?: Readonly<Record<string, readonly string[]>>; readonly defaultKeys?: readonly string[]; readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>; readonly enabled?: boolean; readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>; readonly throwOnError?: boolean; }` | client.ts |
| `GraphQLResponseError` | interface | `interface GraphQLResponseError { readonly message: string; readonly path?: readonly (string \| number)[]; readonly locations?: readonly { readonly line: number; readonly column: number }[]; readonly extensions?: Readonly<Record<string, unknown>>; }` | client.ts |
| `MutationOptions` | interface | `interface MutationOptions { readonly variables: Variables; readonly optimistic?: Readonly<Record<string, unknown>>; readonly stream?: boolean; }` | client.ts |
| `ObserveOptions` | interface | `interface ObserveOptions<TData> { readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables; readonly initialValue?: TData \| null; readonly fetching?: boolean; readonly policy?: CachePolicy; readonly reference?: FragmentReference; }` | client.ts |
| `QueryOptions` | interface | `interface QueryOptions { readonly variables?: Variables; readonly policy?: CachePolicy; readonly setup?: boolean; readonly signal?: AbortSignal; readonly fetch?: TransportFn; readonly sendOptions?: { readonly silenceEcho?: boolean; readonly cacheParams?: { readonly disableSubscriptions?: boolean; readonly applyUpdates?: readonly ('append' \| 'prepend')[] }; readonly optimistic?: Readonly<Record<string, unknown>> }; }` | client.ts |
| `ResolvedClientConfig` | interface | `interface ResolvedClientConfig extends ClientConfig { readonly cache: Cache; readonly plugins: readonly ClientPlugin[]; readonly cachePolicy: CachePolicy; readonly partial: boolean; readonly keys: Readonly<Record<string, readonly string[]>>; readonly defaultKeys: readonly string[]; readonly scalars: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>; readonly enabled: boolean; readonly lifecycle: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>; }` | client.ts |
| `SubscribeFn` | type | `type SubscribeFn = (request: TransportRequest, handlers: { readonly next: (value: TransportResponse) => void; readonly error: (error: unknown) => void; readonly complete: () => void }) => () => void` | client.ts |
| `SubscriptionHandlers` | interface | `interface SubscriptionHandlers<TData = unknown> { next(result: QueryResult<TData>): void; open?(): void; close?(): void; }` | client.ts |
| `TransportFn` | type | `type TransportFn = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>` | client.ts |
| `TransportRequest` | interface | `interface TransportRequest { readonly query: string; readonly operationName: string; readonly hash: string; readonly variables: Readonly<Record<string, unknown>>; readonly artifact: Artifact; }` | client.ts |
| `TransportResponse` | interface | `interface TransportResponse { readonly data?: Readonly<Record<string, unknown>> \| null; readonly errors?: readonly GraphQLResponseError[] \| null; readonly extensions?: Readonly<Record<string, unknown>> \| null; }` | client.ts |
| `cleanupPlugins` | fn | `export function cleanupPlugins<TData>(plugins: readonly ClientPlugin[], ctx: RequestContext<TData> \| null): void` | pipeline.ts |
| `createRequestContext` | fn | `export function createRequestContext<TData>(init: RequestContextInit<TData>): RequestContext<TData>` | pipeline.ts |
| `requestStateOf` | fn | `export function requestStateOf<TData>(ctx: RequestContext<TData>): RequestState<TData>` | pipeline.ts |
| `runPipeline` | fn | `export async function runPipeline<TData>(plugins: readonly ClientPlugin[], ctx: RequestContext<TData>, options: { readonly setup?: boolean } = {}): Promise<void>` | pipeline.ts |
| `REQUEST_STATE` | const | `export const REQUEST_STATE: unique symbol = Symbol.for('houdini-vue.requestState');` | pipeline.ts |
| `ClientPlugin` | interface | `interface ClientPlugin { readonly name: string; start?(ctx: RequestContext): void \| Promise<void>; beforeNetwork?(ctx: RequestContext): void \| Promise<void>; network?(ctx: RequestContext): void \| Promise<void>; afterNetwork?(ctx: RequestContext): void \| Promise<void>; end?(ctx: RequestContext): void \| Promise<void>; cleanup?(ctx: RequestContext): void; }` | pipeline.ts |
| `PipelineStage` | type | `type PipelineStage = 'start' \| 'beforeNetwork' \| 'network' \| 'afterNetwork' \| 'end'` | pipeline.ts |
| `RequestContext` | interface | `interface RequestContext<TData = unknown> { readonly client: Client; readonly cache: Cache; readonly artifact: Artifact<ArtifactKind, TData>; readonly variables: Variables; readonly policy: CachePolicy; readonly signal: AbortSignal; readonly requestId: number; readonly setup: boolean; readonly silenceEcho: boolean; readonly layer: CacheLayer \| null; readonly result: QueryResult<TData>; commit(patch: Partial<QueryResult<TData>>): void; fetchNetwork(): Promise<TransportResponse>; }` | pipeline.ts |
| `RequestState` | interface | `interface RequestState<TData = unknown> { readonly requestVariables: Variables; readonly storeVariables: Variables; readonly pageRequest: boolean; readonly pageUpdates: readonly ('append' \| 'prepend')[]; readonly setup: boolean; readonly silenceEcho: boolean; readonly optimistic: Readonly<Record<string, unknown>> \| undefined; readonly fetcher: TransportFn \| undefined; readonly reference: FragmentReference \| null; layer: CacheLayer \| null; beforeData: TData \| null \| undefined; read: { readonly partial: boolean; readonly stale: boolean; readonly hasData: boolean } \| null; response: TransportResponse \| null; shouldFetch: boolean; fetched: boolean; error: unknown; aborted: boolean; abortReason: unknown; closeSubscription: (() => void) \| null; readonly installSubscription: (dispose: () => void) => void; readonly commitBackground: (patch: Partial<QueryResult<TData>>) => void; readonly resend: (policy: CachePolicy) => void; readonly onSubscriptionOpen: (() => void) \| undefined; readonly onSubscriptionClose: (() => void) \| undefined; subscriptionClosed: boolean; }` | pipeline.ts |
| `createQueryLifecycle` | fn | `export function createQueryLifecycle<TData>(options: QueryLifecycleOptions<TData>): QueryLifecycle<TData>` | lifecycle.ts |
| `DefaultQueryLifecycle` | const + interface | `const DefaultQueryLifecycle: typeof DefaultLifecycle; interface DefaultQueryLifecycle<TData = unknown> extends QueryLifecycle<TData> {}` | lifecycle.ts / lifecycle.ts |
| `isStoreLifecycle` | fn | `export function isStoreLifecycle<TData>(lifecycle: QueryLifecycle<TData>): lifecycle is StoreLifecycle<TData>` | lifecycle.ts |
| `QueryLifecycle` | interface | `interface QueryLifecycle<TData = unknown> { readonly result: QueryResult<TData>; readonly snapshot: unknown; subscribe(listener: (result: QueryResult<TData>) => void): () => void; fetch(variables: Variables, options?: QueryOptions): Promise<QueryResult<TData>>; invalidate(): void; dispose(): void; }` | lifecycle.ts |
| `QueryLifecycleOptions` | interface | `interface QueryLifecycleOptions<TData> { readonly client: Client; readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables; readonly initialValue?: TData \| null; readonly fetching?: boolean; readonly plugins: readonly ClientPlugin[]; readonly requests?: RequestRegistry; readonly reference?: FragmentReference; readonly onSubscriptionOpen?: () => void; readonly onSubscriptionClose?: () => void; }` | lifecycle.ts |
| `RequestOutcome` | interface | `interface RequestOutcome<TData> { readonly result: QueryResult<TData>; readonly failure: unknown; readonly aborted: boolean; readonly abortReason: unknown; }` | lifecycle.ts |
| `StoreLifecycle` | interface | `interface StoreLifecycle<TData = unknown> extends QueryLifecycle<TData> { setResult(value: QueryResult<TData>): void; }` | lifecycle.ts |
| `DocumentStore` | class | `class DocumentStore<TData = unknown> with constructor(options: DocumentStoreOptions<TData>); get state(): QueryResult<TData>; get snapshot(): unknown; subscribe(run: (value: QueryResult<TData>) => void): () => void; send(options: SendOptions = {}): Promise<QueryResult<TData>>; set(value: QueryResult<TData>): void; cleanup(): void; get subscriberCount(): number` | store.ts |
| `DocumentStoreOptions` | interface | `interface DocumentStoreOptions<TData> { readonly client: Client; readonly artifact: Artifact<ArtifactKind, TData>; readonly variables?: Variables; readonly initialValue?: TData \| null; readonly fetching?: boolean; readonly enabled?: boolean; readonly plugins: readonly ClientPlugin[]; readonly lifecycle?: QueryLifecycle<TData>; readonly policy?: CachePolicy; readonly reference?: FragmentReference; }` | store.ts |
| `SendOptions` | interface | `interface SendOptions { readonly variables?: Variables; readonly policy?: CachePolicy; readonly setup?: boolean; readonly silenceEcho?: boolean; readonly cacheParams?: { readonly disableSubscriptions?: boolean; readonly applyUpdates?: readonly ('append' \| 'prepend')[] }; readonly optimistic?: Readonly<Record<string, unknown>>; }` | store.ts |
| `QueryResult` | interface | `interface QueryResult<TData = unknown> { readonly data: TData \| null; readonly errors: readonly GraphQLResponseError[] \| null; readonly fetching: boolean; readonly partial: boolean; readonly stale: boolean; readonly source: DataSource \| null; readonly variables: Variables \| null; readonly extensions: Readonly<Record<string, unknown>> \| null; }` | result.ts |
| `DisposalStack` | class | `class DisposalStack with push(dispose: () => void): void; dispose(): void; get size(): number` | disposal.ts |
| `RequestRegistry` | class | `class RequestRegistry with create<TData>(key: string, requestId: number, controller: AbortController): InFlightRequest<TData>; get<TData>(key: string): InFlightRequest<TData> \| undefined; release(entry: InFlightRequest<unknown>): void; cancel(entry: InFlightRequest<unknown>): void; abortAll(): void; get size(): number` | requests.ts |
| `dedupeConfigOf` | fn | `export function dedupeConfigOf(artifact: Artifact): DedupeConfig` | requests.ts |
| `requestKey` | fn | `export function requestKey(artifact: Artifact, variables: Variables): string` | requests.ts |
| `resolveCachePolicy` | fn | `export function resolveCachePolicy(explicit: CachePolicy \| undefined, artifact: Artifact, fallback: CachePolicy): CachePolicy` | requests.ts |
| `stableStringify` | fn | `export function stableStringify(value: unknown): string` | requests.ts |
| `DedupeConfig` | interface | `interface DedupeConfig { readonly cancelFirst: boolean; readonly match: 'variables' \| 'all'; }` | requests.ts |
| `InFlightRequest` | interface | `interface InFlightRequest<TData> { readonly key: string; readonly controller: AbortController; readonly promise: Promise<QueryResult>; readonly requestId: number; refs: number; failure: unknown; result: QueryResult<TData> \| null; readonly resolve: (result: QueryResult) => void; }` | requests.ts |
| `CACHE_MISS` | const | `export const CACHE_MISS: GraphQLResponseError = Object.freeze({ message: 'CacheMiss' });` | plugins/cache.ts |
| `applyOperations` | fn | `export function applyOperations(cache: Cache, artifact: Artifact, data: unknown, variables: Variables, layer: CacheLayer): void` | plugins/mutation.ts |
| `cachePlugin` | fn | `export function cachePlugin(): ClientPlugin` | plugins/cache.ts |
| `defaultPlugins` | fn | `export function defaultPlugins(kind: ArtifactKind, options: DefaultPluginsOptions = {}): readonly ClientPlugin[]` | plugins/index.ts |
| `fetchPlugin` | fn | `export function fetchPlugin(): ClientPlugin` | plugins/fetch.ts |
| `fragmentPlugin` | fn | `export function fragmentPlugin(): ClientPlugin` | plugins/fragment.ts |
| `isAbortError` | fn | `export function isAbortError(error: unknown, signal: AbortSignal): boolean` | plugins/fetch.ts |
| `isCacheMiss` | fn | `export function isCacheMiss(error: GraphQLResponseError): boolean` | plugins/cache.ts |
| `kindPlugin` | fn | `export function kindPlugin(kind: ArtifactKind): ClientPlugin` | plugins/index.ts |
| `mutationPlugin` | fn | `export function mutationPlugin(): ClientPlugin` | plugins/mutation.ts |
| `queryPlugin` | fn | `export function queryPlugin(): ClientPlugin` | plugins/query.ts |
| `requiresNetwork` | fn | `export function requiresNetwork(policy: CachePolicy, read: DocumentRead<unknown> \| null): boolean` | plugins/cache.ts |
| `subscriptionPlugin` | fn | `export function subscriptionPlugin(): ClientPlugin` | plugins/subscription.ts |
| `throwOnError` | fn | `export function throwOnError(options: ThrowOnErrorOptions = {}): ClientPlugin` | plugins/throwOnError.ts |
| `DefaultPluginsOptions` | interface | `interface DefaultPluginsOptions { readonly userPlugins?: readonly ClientPlugin[]; readonly throwOnError?: boolean; }` | plugins/index.ts |
| `ThrowOnErrorOptions` | interface | `interface ThrowOnErrorOptions { readonly enabled?: boolean; }` | plugins/throwOnError.ts |
| `createFetchTransport` | fn | `export function createFetchTransport(options: FetchTransportOptions): TransportFn` | network/transport.ts |
| `FetchLike` | type | `type FetchLike = (input: string, init: RequestInit) => Promise<Response>` | network/transport.ts |
| `FetchTransportOptions` | interface | `interface FetchTransportOptions { readonly url: string; readonly fetch?: FetchLike; readonly headers?: Readonly<Record<string, string>>; readonly credentials?: RequestCredentials; readonly body?: Readonly<Record<string, unknown>>; readonly bodyLimit?: number; }` | network/transport.ts |
| `marshalInputs` | fn | `export function marshalInputs<TData>(artifact: Artifact<ArtifactKind, TData>, variables: Variables = {}): Variables` | variables.ts |
| `devWarn` | fn | `export function devWarn(message: string, hint?: string): void` | dev.ts |
| `isProduction` | fn | `export function isProduction(): boolean` | dev.ts |
| `readDocument` | fn | `export function readDocument<TData>(cache: Cache, artifact: Artifact<ArtifactKind, TData>, variables: Variables, options: ReadDocumentOptions = {}): DocumentRead<TData>` | reader.ts |
| `reportPartial` | fn | `export function reportPartial(partial: boolean, partialAllowed: boolean): boolean` | reader.ts |
| `writeDocument` | fn | `export function writeDocument(cache: Cache, artifact: Artifact, data: unknown, variables: Variables, options: WriteDocumentOptions = {}): void` | reader.ts |
| `ROOT_RECORD` | const | `export const ROOT_RECORD: RecordId = '_ROOT_';` | reader.ts |
| `DocumentRead` | interface | `interface DocumentRead<TData> { readonly data: TData \| null; readonly partial: boolean; readonly stale: boolean; readonly hasData: boolean; }` | reader.ts |
| `ReadDocumentOptions` | interface | `interface ReadDocumentOptions { readonly parent?: RecordId; readonly loading?: boolean; readonly previous?: unknown; readonly layer?: CacheLayer; }` | reader.ts |
| `WriteDocumentOptions` | interface | `interface WriteDocumentOptions { readonly parent?: RecordId; readonly layer?: CacheLayer; readonly applyUpdates?: readonly ('append' \| 'prepend')[]; }` | reader.ts |
| `Cache` | class | `class Cache { readonly config: CacheConfig; readonly storage = new InMemoryStorage(); readonly lists: ListManager; readonly subscriptions: CacheSubscriptions; readonly stale: StaleManager; readonly gc: GarbageCollector; constructor(config: CacheConfig, clock: () => number = systemClock) }` | cache/index.ts |
| `CacheSubscriptions` | class | `class CacheSubscriptions with constructor(options: CacheSubscriptionsOptions = {}); onListenerError: ((error: unknown, key: FragmentKey) => void) \| undefined; subscribe(spec: SubscriptionSpec): () => void; markDirty(keys: Iterable<FragmentKey>): void; flush(): void; clear(): void; get size(): number; get flushes(): number; keysForChanges(changes: Iterable<FieldRef>): FragmentKey[]; keysForRecords(records: Iterable<RecordId>): FragmentKey[]; pinnedRecords(): ReadonlySet<RecordId>` | cache/subscriptions.ts |
| `GarbageCollector` | class | `class GarbageCollector with constructor(options: GarbageCollectorOptions = {}); touch(recordId: RecordId): void; get recordCount(): number; get maxRecords(): number; collect(): void; pin(recordId: RecordId): void; unpin(recordId: RecordId): void; forget(recordId: RecordId): void; clear(): void` | cache/gc.ts |
| `InMemoryStorage` | class | `class InMemoryStorage with readonly layers: CacheLayer[]; topLayer(): CacheLayer; baseLayer(): CacheLayer; createLayer(optimistic: boolean): CacheLayer; resolveLayer(layer: CacheLayer): void; removeLayer(layer: CacheLayer): void; isDetached(layer: CacheLayer): boolean; resolve(recordId: RecordId, field: string, top?: CacheLayer): ResolvedField; get(recordId: RecordId, field: string, top?: CacheLayer): unknown; getLink(recordId: RecordId, field: string, top?: CacheLayer): string \| readonly string[] \| null; has(recordId: RecordId, field: string, top?: CacheLayer): boolean; hasRecord(recordId: RecordId, top?: CacheLayer): boolean; set(recordId: RecordId, field: string, value: unknown, layer: CacheLayer): void; setLink(recordId: RecordId, field: string, target: string \| readonly string[] \| null, layer: CacheLayer): void; deleteRecord(recordId: RecordId, layer: CacheLayer): void; records(top?: CacheLayer): ReadonlyMap<RecordId, Readonly<Record<string, unknown>>>; links(top?: CacheLayer): ReadonlyMap<RecordId, Readonly<Record<string, string \| string[] \| null>>>; knownRecords(): ReadonlySet<RecordId>; forget(recordId: RecordId): void; serialize(top?: CacheLayer): StorageSnapshot; hydrate(snapshot: StorageSnapshot): void; get typeIndex(): ReadonlyMap<string, ReadonlySet<RecordId>>; reset(): void; recordOperation(layer: CacheLayer, operation: ListOperation): void` | cache/storage.ts |
| `ListManager` | class | `class ListManager with constructor(storage: InMemoryStorage, options: ListManagerOptions = {}); register(name: string, spec: ListSpec): void; has(name: string): boolean; spec(name: string): ListSpec \| null; list(name: string): ListHandle; ids(name: string, layer?: CacheLayer): readonly RecordId[]; seed(name: string, ids: readonly RecordId[], layer: CacheLayer): void; snapshot(name: string, mask?: boolean): ListSnapshot \| null; apply(operation: ListOperation, target: RecordId, layer: CacheLayer): void; remove(recordId: RecordId, layer: CacheLayer): void; get names(): readonly string[]; clear(): void` | cache/lists.ts |
| `StaleManager` | class | `class StaleManager with constructor(options: StaleManagerOptions = {}); markRecordStale(recordId: RecordId): void; markFieldStale(recordId: RecordId, field: string): void; markTypeStale(type: string): void; getFieldTime(recordId: RecordId, field: string): number \| null; setFieldTime(recordId: RecordId, field: string, time: number): void; markFresh(recordId: RecordId, field: string, layer: number): void; dropLayer(layer: number): void; refresh(recordId: RecordId \| readonly RecordId[]): void; isStale(recordId: RecordId, field: string, staleTime: number \| 'infinite'): boolean; clear(): void; forget(recordId: RecordId): void; setSnapshotTime(time: number): void; fetchedAt(baseLayer?: number): number` | cache/stale.ts |
| `computeID` | fn | `export function computeID(config: CacheConfig, type: string, data: unknown): string` | cache/keys.ts |
| `computeKey` | fn | `export function computeKey(field: string, args?: Readonly<Record<string, GraphQLValue>>): string` | cache/keys.ts |
| `cursorHandlers` | fn | `export function cursorHandlers(artifact: Artifact, client: Client): { loadNextPage(variables: Variables): Promise<void>; loadPreviousPage(variables: Variables): Promise<void>; nextCursor(variables: Variables): string \| null; previousCursor(variables: Variables): string \| null }` | cache/pages.ts |
| `evaluateKey` | fn | `export function evaluateKey(keyRaw: string, variables: Variables): string` | cache/keys.ts |
| `extractPageInfo` | fn | `export function extractPageInfo(data: unknown, path: readonly string[]): PageInfo` | cache/pages.ts |
| `keyFieldsForType` | fn | `export function keyFieldsForType(config: CacheConfig, type: string): readonly string[]` | cache/keys.ts |
| `CacheConfig` | interface | `interface CacheConfig { readonly keys?: Readonly<Record<string, readonly string[]>>; readonly defaultKeys?: readonly string[]; readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>; readonly staleTime?: number \| 'infinite'; readonly gc?: { readonly maxRecords?: number }; }` | cache.ts |
| `CacheLayer` | interface | `interface CacheLayer { readonly id: number; readonly optimistic: boolean; readonly fields: Map<string, Map<string, unknown>>; readonly links: Map<string, Map<string, string \| string[] \| null>>; readonly deleted: Set<RecordId>; readonly operations: readonly ListOperation[]; }` | cache.ts |
| `CacheMessage` | type | `type CacheMessage = { readonly kind: 'update'; readonly data: unknown } \| { readonly kind: 'refetch'; readonly session?: unknown }` | cache.ts |
| `ConnectionSnapshot` | interface | `interface ConnectionSnapshot { readonly path: readonly string[]; readonly ids: readonly RecordId[]; readonly edges: readonly { readonly cursor: string \| null; readonly id: RecordId }[]; readonly pageInfo: PageInfo; readonly complete: boolean; }` | cache.ts |
| `ListHandle` | interface | `interface ListHandle { readonly name: string; readonly type: string; readonly connection: boolean; insert(recordId: RecordId, position: 'first' \| 'last', options?: { layer?: CacheLayer }): void; remove(recordId: RecordId, options?: { layer?: CacheLayer }): void; toggle(recordId: RecordId, options?: { layer?: CacheLayer }): void; upsert(recordId: RecordId, position: 'first' \| 'last', options?: { layer?: CacheLayer }): void; delete(recordId: RecordId, options?: { layer?: CacheLayer }): void; modify(recordId: RecordId, fields: Readonly<Record<string, unknown>>, options?: { layer?: CacheLayer }): void; ids(): readonly RecordId[]; }` | cache.ts |
| `ListSnapshot` | interface | `interface ListSnapshot { readonly name: string; readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[]; }` | cache.ts |
| `PageInfo` | interface | `interface PageInfo { readonly startCursor: string \| null; readonly endCursor: string \| null; readonly hasNextPage: boolean; readonly hasPreviousPage: boolean; }` | cache.ts |
| `ReadOptions` | interface | `interface ReadOptions { readonly selection: SubscriptionSelection; readonly parent?: RecordId; readonly variables?: Variables; readonly mask?: boolean; readonly loading?: boolean; readonly previous?: unknown; readonly layer?: CacheLayer; }` | cache.ts |
| `ReadResult` | interface | `interface ReadResult<TData> { readonly data: TData \| null; readonly partial: boolean; readonly stale: boolean; readonly hasData: boolean; readonly readFields: readonly string[]; }` | cache.ts |
| `StorageSnapshot` | interface | `interface StorageSnapshot { readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>; readonly links: Readonly<Record<RecordId, Readonly<Record<string, string \| readonly string[] \| null>>>>; }` | cache.ts |
| `SubscriptionSpec` | interface | `interface SubscriptionSpec { readonly key: FragmentKey; readonly rootType: string; readonly selection: SubscriptionSelection; readonly parentID: RecordId; readonly variables: () => Variables; readonly onMessage: (message: CacheMessage) => void; }` | cache.ts |
| `WriteOptions` | interface | `interface WriteOptions { readonly selection: SubscriptionSelection; readonly data: unknown; readonly parent?: RecordId; readonly variables?: Variables; readonly layer?: CacheLayer; readonly applyUpdates?: readonly ('append' \| 'prepend')[]; }` | cache.ts |
| `WriteResult` | interface | `interface WriteResult { readonly records: readonly RecordId[]; readonly fields: readonly string[]; readonly dirty: readonly FragmentKey[]; }` | cache.ts |
| `PageKey` | type | `type PageKey = string` | serialize.ts |
| `SerializedCache` | interface | `interface SerializedCache { readonly v: 1; readonly compiler: string; readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>; readonly links: Readonly<Record<RecordId, Readonly<Record<string, string \| readonly string[] \| null>>>>; readonly lists: Readonly<Record<string, { readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[] }>>; readonly pages: Readonly<Record<PageKey, SerializedPage>>; readonly fetchedAt: number; }` | serialize.ts |
| `SerializedPage` | interface | `interface SerializedPage { readonly path: readonly string[]; readonly ids: readonly RecordId[]; readonly edges: readonly { readonly cursor: string \| null; readonly id: RecordId }[]; readonly pageInfo: PageInfo; readonly complete: boolean; readonly mode: 'SinglePage' \| 'Infinite'; }` | serialize.ts |
| `HoudiniRuntimeErrorOptions` | interface | `interface HoudiniRuntimeErrorOptions { readonly hint?: string; readonly cause?: unknown; }` | errors.ts |

## `@houdini-vue/vue`

The app plugin and the four composables.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `HOUDINI_KEY` | const | `InjectionKey<Client> = Symbol.for('houdini-vue')` | client.ts |
| `HoudiniVue` | const | `{ install(app: App, options: HoudiniVueOptions): void }` | client.ts |
| `createHoudini` | fn | `createHoudini(options: HoudiniOptions): HoudiniApp` | client.ts |
| `useHoudini` | fn | `useHoudini(): Client` | client.ts |
| `useQuery` | fn | `useQuery<A extends Artifact<'query'>>(artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>, options?: UseQueryOptions): QueryHandle<ArtifactData<A>>` | query.ts |
| `useFragment` | fn | `useFragment<A extends Artifact<'fragment'>>(reference: MaybeRefOrGetter<ArtifactKey<A> \| null \| undefined>, artifact: A): FragmentHandle<ArtifactData<A>>` | fragment.ts |
| `useMutation` | fn | `useMutation<A extends Artifact<'mutation'>>(artifact: A): MutationHandle<ArtifactData<A>, ArtifactInput<A>>` | mutation.ts |
| `useSubscription` | fn | `useSubscription<A extends Artifact<'subscription'>>(artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>): SubscriptionHandle<ArtifactData<A>>` | subscription.ts |
| `Pending` | class | `re-exported from @houdini-vue/runtime` | index.ts |
| `PendingValue` | const | `re-exported from @houdini-vue/runtime` | index.ts |
| `isLoaded` | fn | `re-exported from @houdini-vue/runtime` | index.ts |
| `isPending` | fn | `re-exported from @houdini-vue/runtime` | index.ts |
| `fragmentKey` | const | `re-exported from @houdini-vue/runtime` | index.ts |
| `isFragmentRef` | fn | `re-exported from @houdini-vue/runtime` | index.ts |
| `HoudiniApp` | interface | `{ readonly client: Client; readonly plugin: { install(app: App): void }; readonly scope: EffectScope; dispose(): void }` | client.ts |
| `HoudiniOptions` | interface | `{ readonly client?: Client; readonly createClient?: (config: ClientConfig) => Client; readonly fetch?: TransportFn; readonly subscribe?: SubscribeFn; readonly cache?: Cache; readonly plugins?: readonly ClientPlugin[]; readonly cachePolicy?: CachePolicy; readonly keys?: Readonly<Record<string, readonly string[]>>; readonly defaultKeys?: readonly string[]; readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>; readonly hydrate?: SerializedCache }` | client.ts |
| `HoudiniVueOptions` | interface | `{ readonly client: Client }` | client.ts |
| `QueryHandle` | interface | `{ readonly data: ShallowRef<TData \| null>; readonly errors: ShallowRef<readonly GraphQLResponseError[] \| null>; readonly fetching: ComputedRef<boolean>; readonly partial: ComputedRef<boolean>; readonly stale: ComputedRef<boolean>; readonly source: ComputedRef<DataSource \| null>; readonly variables: ShallowRef<Variables \| null>; readonly pageInfo: ComputedRef<PageInfo \| null>; readonly hasNextPage: ComputedRef<boolean>; readonly hasPreviousPage: ComputedRef<boolean>; readonly loadingNextPage: ComputedRef<boolean>; readonly loadingPreviousPage: ComputedRef<boolean>; loadNextPage(): Promise<void>; loadPreviousPage(): Promise<void>; refetch(): Promise<void>; readonly store: DocumentStore<TData> }` | query.ts |
| `UseQueryOptions` | interface | `{ readonly policy?: CachePolicy; readonly enabled?: MaybeRefOrGetter<boolean>; readonly fetchOnMount?: boolean; readonly keepPreviousData?: boolean }` | query.ts |
| `FragmentHandle` | interface | `{ readonly data: ComputedRef<TData \| null>; readonly pending: ComputedRef<boolean> }` | fragment.ts |
| `DeepPartial` | type | `T extends readonly (infer U)[] ? readonly DeepPartial<U>[] : T extends object ? { readonly [K in keyof T]?: DeepPartial<T[K]> } : T` | mutation.ts |
| `MutateOptions` | interface | `{ readonly variables: TInput; readonly optimistic?: DeepPartial<TData>; readonly throwOnError?: boolean }` | mutation.ts |
| `MutationHandle` | interface | `{ mutate(options: MutateOptions<TData, TInput>): Promise<TData \| null>; readonly pending: ComputedRef<boolean>; readonly fetching: ComputedRef<boolean>; readonly errors: ShallowRef<readonly GraphQLResponseError[] \| null>; readonly data: ShallowRef<TData \| null> }` | mutation.ts |
| `SubscriptionHandle` | interface | `{ readonly data: ShallowRef<TData \| null>; readonly errors: ShallowRef<readonly GraphQLResponseError[] \| null>; readonly connected: ShallowRef<boolean>; close(): void }` | subscription.ts |
| `Artifact` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `ArtifactData` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `ArtifactInput` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `ArtifactKey` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `CachePolicy` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `Client` | class | `re-exported from @houdini-vue/runtime` | index.ts |
| `DataSource` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `FragmentRef` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `FragmentReference` | interface | `re-exported from @houdini-vue/runtime` | index.ts |
| `GraphQLResponseError` | interface | `re-exported from @houdini-vue/runtime` | index.ts |
| `LoadedBranchOf` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `LoadingType` | type | `re-exported from @houdini-vue/runtime` | index.ts |
| `PageInfo` | interface | `re-exported from @houdini-vue/runtime` | index.ts |
| `QueryResult` | interface | `re-exported from @houdini-vue/runtime` | index.ts |
| `SerializedCache` | interface | `re-exported from @houdini-vue/runtime` | index.ts |
| `Variables` | type | `re-exported from @houdini-vue/runtime` | index.ts |

## `@houdini-vue/vite`

The Vite plugin, the codegen integration and the analysis seams.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `houdiniVue` | function | `export function houdiniVue(options: HoudiniVuePluginOptions = {}): Plugin[]` | plugin.ts |
| `HoudiniVuePluginOptions` | interface | `{ readonly config?: HoudiniVueConfig; readonly configFile?: string; readonly sfc?: 'auto' \| 'vize' \| 'vue-compiler'; readonly skipCodegen?: boolean }` | options.ts |
| `ARTIFACT_UPDATE_EVENT` | const | `export const ARTIFACT_UPDATE_EVENT = 'houdini-vue:artifact-update'` | names.ts |
| `CODEGEN_PLUGIN_NAME` | const | `export const CODEGEN_PLUGIN_NAME = 'vite:houdini-vue'` | names.ts |
| `TRANSFORM_PLUGIN_NAME` | const | `export const TRANSFORM_PLUGIN_NAME = 'vite:houdini-vue:transform'` | names.ts |
| `VizeSeamError` | class | `export class VizeSeamError extends Error; readonly code = 'HV2004' as const; readonly hint: string \| undefined; constructor(message: string, options: { readonly hint?: string; readonly cause?: unknown } = {}); format(): string` | errors.ts |
| `HOUDINI_VUE_ALIAS` | const | `export const HOUDINI_VUE_ALIAS = '$houdini-vue'` | aliases.ts |
| `houdiniVueAliases` | function | `export function houdiniVueAliases(runtimeDir: string): readonly Alias[]` | aliases.ts |
| `injectAliases` | function | `export function injectAliases(userConfig: UserConfigLike, runtimeDir: string): AliasOptions` | aliases.ts |
| `BLOCK_VIRTUAL_PREFIX` | const | `export const BLOCK_VIRTUAL_PREFIX = '\0houdini-vue:block:'` | virtual.ts |
| `MANIFEST_VIRTUAL_ID` | const | `export const MANIFEST_VIRTUAL_ID = 'virtual:houdini-vue/manifest'` | virtual.ts |
| `MANIFEST_RESOLVED_ID` | const | `export const MANIFEST_RESOLVED_ID = '\0houdini-vue:manifest'` | virtual.ts |
| `blockRequestId` | function | `export function blockRequestId(file: string, index: number): string` | virtual.ts |
| `srcBlockRequestId` | function | `export function srcBlockRequestId(target: string, index: number): string` | virtual.ts |
| `blockVirtualId` | function | `export function blockVirtualId(file: string, index: number, flags: { readonly global?: boolean; readonly src?: boolean } = {}): string` | virtual.ts |
| `parseBlockVirtualId` | function | `export function parseBlockVirtualId(id: string): BlockVirtualId \| undefined` | virtual.ts |
| `parseBlockRequest` | function | `export function parseBlockRequest(id: string): BlockRequest \| undefined` | virtual.ts |
| `splitId` | function | `export function splitId(id: string): { readonly file: string; readonly query: string \| undefined }` | virtual.ts |
| `vizeCompiledFile` | function | `export function vizeCompiledFile(id: string): string \| undefined` (the `.vue` behind Vize's `<abs>.vue.ts?vue&vize` module id) | virtual.ts |
| `BlockRequest` | interface | `{ readonly file: string; readonly index: number; readonly global: boolean; readonly src: boolean }` | virtual.ts |
| `BlockVirtualId` | interface | `{ readonly file: string; readonly index: number; readonly global: boolean; readonly src: boolean }` | virtual.ts |
| `VIZE_NATIVE_SPECIFIER` | const | `export const VIZE_NATIVE_SPECIFIER = '@vizejs/native'` | analyzer.ts |
| `asVizeNativeApi` | function | `export function asVizeNativeApi(module: unknown): VizeNativeApi \| undefined` | analyzer.ts |
| `createVizeAnalyzer` | function | `export function createVizeAnalyzer(api: VizeNativeApi): SfcAnalyzer` | analyzer.ts |
| `createVueAnalyzer` | function | `createVueAnalyzer(): SfcAnalyzer` | analyzer.ts |
| `loadVizeNative` | function | `export async function loadVizeNative(loader: ModuleLoader = defaultLoader): Promise<VizeNativeApi \| undefined>` | analyzer.ts |
| `readVizeVersion` | function | `export async function readVizeVersion(resolveEntry: EntryResolver = defaultEntryResolver): Promise<string \| undefined>` | analyzer.ts |
| `scriptBlocks` | function | `export function scriptBlocks(source: string): readonly SfcScriptBlock[]` | analyzer.ts |
| `selectAnalyzer` | function | `export async function selectAnalyzer(options: SelectAnalyzerOptions): Promise<AnalyzerChoice>` | analyzer.ts |
| `AnalyzerChoice` | interface | `{ readonly analyzer: SfcAnalyzer; readonly vizeVersion: string \| undefined; readonly reason: AnalyzerReason }` | analyzer.ts |
| `AnalyzerReason` | type | `export type AnalyzerReason = 'forced-vize' \| 'forced-vue-compiler' \| 'vize-installed' \| 'vize-not-installed' \| 'vize-not-in-plugin-list' \| 'vize-load-failed'` | analyzer.ts |
| `ModuleLoader` | type | `export type ModuleLoader = (specifier: string) => Promise<unknown>` | analyzer.ts |
| `SelectAnalyzerOptions` | interface | `{ readonly sfc?: 'auto' \| 'vize' \| 'vue-compiler'; readonly hasVizePlugin: boolean; readonly loader?: ModuleLoader; readonly versionLoader?: () => Promise<string \| undefined> }` | analyzer.ts |
| `VizeCustomBlock` | interface | `{ readonly blockType: string; readonly content: string; readonly attrs: readonly { readonly name: string; readonly value: string }[]; readonly index: number; readonly src?: string }` | analyzer.ts |
| `VizeNativeApi` | interface | `{ extractSfcCustomBlocks(source: string, filename: string): readonly VizeCustomBlock[] }` | analyzer.ts |
| `artifactSpecifier` | function | `export function artifactSpecifier(record: ArtifactRecord): string` | indexes.ts |
| `createArtifactIndex` | function | `export function createArtifactIndex(records: readonly ArtifactRecord[]): ArtifactIndex` | indexes.ts |
| `documentNameOf` | function | `export function documentNameOf(text: string): string \| undefined` | indexes.ts |
| `indexFromCodegen` | function | `export function indexFromCodegen(result: CodegenResult): ArtifactIndex` | indexes.ts |
| `indexFromManifest` | function | `export async function indexFromManifest(projectDir: string, runtimeDir: string): Promise<ArtifactIndex>` | indexes.ts |
| `ArtifactIndex` | interface | `{ readonly size: number; readonly records: readonly ArtifactRecord[]; byName(name: string): ArtifactRecord \| undefined; byFile(absolute: string): ArtifactRecord \| undefined }` | indexes.ts |
| `ArtifactRecord` | interface | `{ readonly name: string; readonly artifactFile: string; readonly file?: string; readonly source?: string }` | indexes.ts |
| `SKIP_GENERATE_ENV` | const | `export const SKIP_GENERATE_ENV = 'HOUDINI_VUE_SKIP_GENERATE'` | actions.ts |
| `skipGenerateEnv` | function | `export function skipGenerateEnv(): boolean` | actions.ts |
| `createPluginState` | function | `createPluginState(options: HoudiniVuePluginOptions = {}): PluginState` | state.ts (also re-exported from actions.ts) |
| `isOwnWrite` | function | `export function isOwnWrite(state: PluginState, file: string): boolean` | actions.ts |
| `registerBlocks` | function | `export function registerBlocks(state: PluginState, file: string, analysis: SfcAnalysis): BlockNames` | actions.ts |
| `assertBlocksServed` | function | `export function assertBlocksServed(input: { readonly files: readonly string[]; readonly handled: ReadonlySet<string>; readonly vizeVersion: string \| undefined; }): void` | actions.ts |
| `runConfig` | function | `export async function runConfig(state: PluginState, userConfig: UserConfigLike): Promise<UserConfig>` | actions.ts |
| `runConfigResolved` | function | `export async function runConfigResolved(state: PluginState, config: ResolvedConfigLike): Promise<void>` | actions.ts |
| `runBuildStart` | function | `export async function runBuildStart(state: PluginState, context: ErrorContextLike): Promise<void>` | actions.ts |
| `runConfigureServer` | function | `export async function runConfigureServer(state: PluginState, server: DevServerLike, context: ErrorContextLike): Promise<void>` | actions.ts |
| `runResolveId` | function | `export function runResolveId(state: PluginState, id: string): string \| null` | actions.ts |
| `runLoad` | function | `export async function runLoad(state: PluginState, context: TransformContextLike, id: string): Promise<string \| null>` | actions.ts |
| `runTransform` | function | `export async function runTransform(state: PluginState, context: TransformContextLike, code: string, id: string): Promise<TransformOutput>` | actions.ts |
| `runHotUpdate` | function | `export async function runHotUpdate(state: PluginState, event: HotUpdateLike): Promise<HotUpdateReturn>` | actions.ts |
| `runBuildEnd` | function | `export function runBuildEnd(state: PluginState, moduleIds: Iterable<string>): void` | actions.ts |
| `BlockNames` | interface | `{ readonly byType: ReadonlyMap<number, string \| undefined>; readonly byGlobal: ReadonlyMap<number, string \| undefined> }` | state.ts |
| `PluginState` | interface | `{ readonly options: HoudiniVuePluginOptions; root: string; command: 'build' \| 'serve'; config: ResolvedConfig \| undefined; configError: unknown; analyzer: SfcAnalyzer; analyzerReason: AnalyzerReason; vizeVersion: string \| undefined; hasVizePlugin: boolean; index: ArtifactIndex; blocks: Map<string, BlockNames>; hashes: Map<string, string>; gqlBlockFiles: Set<string>; handled: Set<string>; documentFiles: Map<string, Set<string>>; ownWrites: Map<string, number>; warn: ((message: string) => void) \| undefined; server: DevServerLike \| undefined; runner: HmrRunner \| undefined }` | state.ts |
| `createHmrRunner` | function | `export function createHmrRunner(options: HmrRunnerOptions): HmrRunner` | hmr.ts |
| `ChangedArtifact` | interface | `{ readonly path: string; readonly name: string; readonly hash: string }` | hmr.ts |
| `HmrEvent` | interface | `{ readonly file: string; readonly type: HmrEventType }` | hmr.ts |
| `HmrRunner` | interface | `{ ownership(file: string): Promise<Ownership>; enqueue(event: HmrEvent): void; flush(): Promise<void>; readonly pending: number }` | hmr.ts |
| `Ownership` | type | `export type Ownership = 'generated' \| 'owned' \| 'other'` | hmr.ts |
| `rewriteFile` | function | `export function rewriteFile(source: string, options: RewriteOptions): RewriteResult` | rewrite.ts |
| `blockRequestFor` | function | `export function blockRequestFor(file: string, block: SfcCustomBlock, index: ArtifactIndex): BlockImport \| undefined` | rewrite.ts |
| `BlockImport` | interface | `{ readonly name: string; readonly specifier: string }` | rewrite.ts |
| `RewriteBlock` | interface | `{ readonly index: number; readonly name: string \| undefined; readonly empty: boolean }` | rewrite.ts |
| `RewriteDocument` | interface | `{ readonly name: string; readonly local: string; readonly surface: DocumentSurface; readonly blockIndex: number \| undefined }` | rewrite.ts |
| `RewriteResult` | interface | `{ readonly code: string; readonly changed: boolean; readonly documents: readonly RewriteDocument[]; readonly blocks: readonly RewriteBlock[]; readonly map: SourceMap \| undefined }` | rewrite.ts |
| `scanBlock` | function | `export function scanBlock(args: ScanBlockArgs): BlockScan` | scan.ts |
| `BlockScan` | interface | `{ readonly ranges: readonly DocumentRange[]; readonly imports: readonly ImportRange[]; readonly diagnostics: readonly Diagnostic[] }` | scan.ts |
| `DocumentRange` | interface | `{ readonly start: number; readonly end: number; readonly text: string; readonly kind: 'tag' \| 'call'; readonly form: 'template' \| 'string' }` | scan.ts |
| `formatCompileError` | function | `export function formatCompileError(error: CompileError): string` | codegen.ts |
| `formatDiagnosticList` | function | `export function formatDiagnosticList(diagnostics: readonly Diagnostic[]): string` | codegen.ts |
| `runCodegen` | function | `export async function runCodegen(options: CodegenOptions): Promise<CodegenRun>` | codegen.ts |
| `CodegenRun` | interface | `{ readonly result: CodegenResult; readonly index: ArtifactIndex; readonly gqlBlockFiles: readonly string[]; readonly blocks: BlockRegistry }` | codegen.ts |
| `warnOnPluginOrder` | function | `export function warnOnPluginOrder(plugins: readonly { readonly name: string }[], warn: (message: string) => void): void` | options.ts |

## `@houdini-vue/cli`

The `houdini-vue` executable and its programmatic surface.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `EXIT_CODES` | const | `export const EXIT_CODES = { success: 0, compileError: 1, configError: 2, schemaError: 3, internalError: 4 } as const` | exit-codes.ts |
| `ExitCode` | type | `export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES]` | exit-codes.ts |
| `exitMessage` | function | `export function exitMessage(code: ExitCode): string` | exit-codes.ts |
| `parseArgs` | function | `export function parseArgs(argv: readonly string[]): ParseResult` | args.ts |
| `CommandName` | type | `export type CommandName = 'generate' \| 'check' \| 'init'` | args.ts |
| `GenerateArgs` | interface | `{ readonly command: 'generate'; readonly configFile: string \| undefined; readonly watch: boolean; readonly force: boolean; readonly silent: boolean }` | args.ts |
| `CheckArgs` | interface | `{ readonly command: 'check'; readonly configFile: string \| undefined }` | args.ts |
| `InitArgs` | interface | `{ readonly command: 'init'; readonly dryRun: boolean }` | args.ts |
| `ParsedArgs` | type | `export type ParsedArgs = GenerateArgs \| CheckArgs \| InitArgs` | args.ts |
| `ParseResult` | type | `export type ParseResult = { readonly kind: 'command'; readonly args: ParsedArgs } \| { readonly kind: 'help'; readonly command: CommandName \| undefined } \| { readonly kind: 'version' } \| { readonly kind: 'usage-error'; readonly command: CommandName \| undefined; readonly message: string }` | args.ts |
| `main` | function | `export async function main(argv: readonly string[], io: CliIo = {}, options: RunOptions = {}): Promise<ExitCode>` | main.ts |
| `run` | const | `export const run = main;` | main.ts |
| `RunOptions` | interface | `{ readonly signal?: AbortSignal \| undefined }` | main.ts |
| `CliIo` | interface | `{ readonly cwd?: string; readonly stdout?: (line: string) => void; readonly stderr?: (line: string) => void }` | io.ts |
| `formatCliDiagnostic` | function | `export function formatCliDiagnostic(diagnostic: Diagnostic): string` | diagnostics-output.ts |
| `formatCliDiagnostics` | function | `export function formatCliDiagnostics(diagnostics: readonly Diagnostic[]): readonly string[]` | diagnostics-output.ts |
| `createPipelineLock` | function | `export function createPipelineLock(): PipelineLock` | pipeline.ts |
| `PipelineLock` | interface | `{ run<T>(task: () => Promise<T>): Promise<T> }` | pipeline.ts |
| `WATCH_DEBOUNCE_MS` | const | `export const WATCH_DEBOUNCE_MS = 50` | watch.ts |
| `watchDirectory` | function | `export function watchDirectory(options: WatchOptions): WatchSession` | watch.ts |
| `WatchFactory` | type | `export type WatchFactory = (directory: string, listener: (filename: string \| null) => void) => WatchHandle` | watch.ts |
| `WatchHandle` | interface | `{ close(): void }` | watch.ts |
| `WatchOptions` | interface | `{ readonly directory: string; readonly onChange: (files: readonly string[]) => void \| Promise<void>; readonly debounceMs?: number; readonly ignore?: (relativePath: string) => boolean; readonly signal?: AbortSignal \| undefined; readonly createWatcher?: WatchFactory }` | watch.ts |
| `WatchSession` | interface | `{ readonly closed: Promise<void>; close(): void }` | watch.ts |
| `cliVersion` | function | `export function cliVersion(): string` | version.ts |

## `@houdini-vue/router`

Placeholder on this branch. See [router.md](router.md) for the planned API.

| Export | Kind | Signature | File |
| --- | --- | --- | --- |
| `PlaceholderRouteStore` | interface | `{ readonly name: string; keys(): readonly string[] }` | src/index.ts |
| `RouteLoader` | interface | `{ readonly name: string; load(): PlaceholderRouteStore }` | src/index.ts |
| `createRouteLoader` | fn | `createRouteLoader(name: string): RouteLoader` | src/index.ts |

## Related pages

- [getting-started.md](getting-started.md) for usage.
- [errors.md](errors.md) for the diagnostic and error taxonomy.
- [limitations.md](limitations.md) for what is declared but not wired.
