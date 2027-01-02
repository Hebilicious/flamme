/**
 * `@flamme-graphql/core` — the framework-agnostic GraphQL compiler: config, schema,
 * extraction, validation, IR and the generated tree (`spec/spec.md` §2.1).
 */

export {
  DEFAULT_DOCUMENT_EXTENSIONS,
  DEFAULT_INCLUDE,
  DEFAULT_RUNTIME_DIR,
  ConfigError,
  clientConfig,
  clientsOf,
  defineConfig,
  documentExtensionsOf,
  documentFileNames,
  findConfigFile,
  hasDocumentExtension,
  isMultiClient,
  loadConfig,
  resolveConfig,
  runtimeDirRelative,
  type CacheMode,
  type ClientConfig,
  type FlammeConfig,
  type LoadConfigOptions,
  type ResolvedClientConfig,
  type ResolvedConfig,
  type ResolveQueryConfig,
  type RoutingConfig,
  type ScalarCodecFn,
  type ScalarConfig,
  type TypeConfig,
} from './config.js';
export {
  createCompilerHost,
  definePlugin,
  type CompilerHook,
  type CompilerHost,
  type CompilerHostOptions,
  type CompilerPlugin,
  type CompilerRunOptions,
  type DiagnosticSink,
  type EmitBag,
  type EmitContext,
  type PluginContext,
  type RouteDocument,
  type RouteDocumentClient,
  type RouteDocumentInput,
  type RouteDocumentResult,
} from './plugins/index.js';
export {
  CompileError,
  EmitError,
  GitError,
  ManifestError,
  SchemaError,
  createDiagnostic,
  formatDiagnostic,
  formatDiagnostics,
  hasErrors,
  sortDiagnostics,
  type Diagnostic,
  type DiagnosticFix,
  type DiagnosticSeverity,
  type RelatedInformation,
  type SourceLocation,
  type TextFixEdit,
} from './diagnostics.js';
export {
  INTROSPECTION_QUERY,
  matchesSchemaPath,
  readSchemaSourceForCompiler,
  type SchemaIndex,
  type SchemaIndexOptions,
  type SchemaSource,
} from './schema.js';
export {
  extractProject,
  scanCode,
  type DocumentSurface,
  type ExtractOptions,
  type ExtractResult,
  type RawDocument,
} from './extract.js';
export {
  analyzeVueSfc,
  createVueAnalyzer,
  type SfcAnalysis,
  type SfcAnalyzer,
  type SfcAnalyzerName,
  type SfcFragmentBlock,
  type SfcScriptBlock,
} from './sfc.js';
export { LAYOUT_MODULE_FILE, PAGE_MODULE_FILE, resolvePageModule } from './page-module.js';
export { type IrDocument } from './ir.js';
export { COMPILER_VERSION as version, emitTsconfig } from './generated.js';
export {
  RUNTIME_CAPABILITY_DEFINES,
  hasRuntimeModuleImport,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
  resolveEffectiveBuildCapabilities,
  scanProjectRuntimeCapabilities,
  type BuildRuntimeCapabilities,
  type CapabilityAttribution,
  type ProjectRuntimeCapabilities,
  type ScannedSourceCapabilities,
} from './runtime-capabilities.js';
export {
  inspectRuntimeCapabilities,
  type CapabilitiesInspectionReport,
  type CapabilityInspectionEntry,
} from './inspect-capabilities.js';
export {
  declarationSidecarPath,
  emitDeclarations,
  emitProjectDeclaration,
  renderDeclarations,
  type DeclarationsResult,
} from './declarations.js';
export {
  compileDocuments,
  compileProject,
  emitProject,
  generate,
  type CodegenResult,
  type CompiledArtifact,
  type CompiledProject,
  type GenerateOptions,
} from './generate.js';
export {
  explainDocumentOf,
  findReferences,
  type DocumentExplanation,
  type ExplainKey,
  type ExplainList,
  type ExplainResult,
  type ExplainSelection,
  type ExplainVariable,
  type FragmentDefinitionSite,
  type FragmentReferences,
  type FragmentSpreadSite,
  type ReferencesResult,
} from './inspect.js';
export {
  analyzeSchemaUsage,
  type OverlapEquality,
  type RootFieldOverlap,
  type RootFieldSelectionSite,
  type SchemaUsageOptions,
  type SchemaUsageReport,
  type UsageEntry,
  type UsageMemberKind,
  type UsageSite,
  type UsageTypeKind,
} from './usage.js';
export {
  analyzeSchemaImpact,
  type AffectedDeployedOperation,
  type AffectedSourceSite,
  type ImpactChange,
  type ImpactFailOn,
  type ImpactSeverity,
  type ImpactSummary,
  type SchemaImpactOptions,
  type SchemaImpactReport,
} from './impact.js';
export {
  analyzeDocumentCardinality,
  type CardinalityBound,
  type CardinalityBoundKind,
  type CardinalityEntry,
  type DocumentCardinality,
  type DocumentCardinalityOptions,
} from './cardinality.js';
export {
  analyzeOperationsDiff,
  type DiffBaseSource,
  type DiffFailOn,
  type DiffOperationEntry,
  type DiffOperationStatus,
  type OperationsDiffOptions,
  type OperationsDiffReport,
  type OperationsDiffSummary,
} from './diff.js';
export {
  generateDocumentFixture,
  type CustomScalarFixture,
  type DocumentFixture,
  type DocumentFixtureOptions,
  type DocumentFixtureResult,
  type InvalidTypeDetail,
} from './fixture.js';
export {
  fragmentImportViolation,
  resolveFragmentOwner,
  resolveFragmentOwnerFromDisk,
  type FragmentOwnershipMode,
} from './fragment-ownership.js';
export { base36, fnv1a32 } from './naming.js';
export { hashDocument } from './hash.js';
export { toPosix } from './offsets.js';
export { matchesAny, walkFiles } from './glob.js';
export type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  DirectiveSpec,
  FieldSpec,
  FragmentSpec,
  GraphQLValue,
  InputObject,
  ListOperation,
  ListSpec,
  LoadingSpec,
  PaginationSpec,
  RefetchSpec,
  SubscriptionSelection,
} from './contract.js';
export {
  loadNativeModule,
  missingCompilerMessage,
  nativeModuleBuilt,
  nativeModulePath,
  type NativeModule,
} from './native.js';
export { nativeConfig } from './rust-backend.js';
