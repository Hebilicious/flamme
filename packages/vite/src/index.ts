/**
 * `@houdini-vue/vite` — the Vite plugin and codegen integration
 * (`spec/spec.md` §10). `houdiniVue()` returns the two plugins; the analysis
 * helpers are exported so the same seams can be exercised by tests and by
 * consumers who need the ids.
 */

export { houdiniVue, type HoudiniVuePluginOptions } from './plugin.js';
export { ARTIFACT_UPDATE_EVENT, CODEGEN_PLUGIN_NAME, TRANSFORM_PLUGIN_NAME } from './names.js';
export { VizeSeamError } from './errors.js';
export { HOUDINI_VUE_ALIAS, houdiniVueAliases, injectAliases } from './aliases.js';
export {
  BLOCK_VIRTUAL_PREFIX,
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  blockRequestId,
  blockVirtualId,
  parseBlockRequest,
  parseBlockVirtualId,
  splitId,
  srcBlockRequestId,
  vizeCompiledFile,
  type BlockRequest,
  type BlockVirtualId,
} from './virtual.js';
export {
  VIZE_NATIVE_SPECIFIER,
  asVizeNativeApi,
  createVizeAnalyzer,
  createVueAnalyzer,
  loadVizeNative,
  readVizeVersion,
  scriptBlocks,
  selectAnalyzer,
  type AnalyzerChoice,
  type AnalyzerReason,
  type ModuleLoader,
  type SelectAnalyzerOptions,
  type VizeCustomBlock,
  type VizeNativeApi,
} from './analyzer.js';
export {
  artifactSpecifier,
  createArtifactIndex,
  documentNameOf,
  indexFromCodegen,
  indexFromManifest,
  type ArtifactIndex,
  type ArtifactRecord,
} from './indexes.js';
export {
  SKIP_GENERATE_ENV,
  assertBlocksServed,
  createPluginState,
  isOwnWrite,
  registerBlocks,
  runBuildEnd,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runHotUpdate,
  runLoad,
  runResolveId,
  runTransform,
  skipGenerateEnv,
} from './actions.js';
export { type BlockNames, type PluginState } from './state.js';
export {
  createHmrRunner,
  type ChangedArtifact,
  type HmrEvent,
  type HmrRunner,
  type Ownership,
} from './hmr.js';
export {
  rewriteFile,
  blockRequestFor,
  type BlockImport,
  type RewriteBlock,
  type RewriteDocument,
  type RewriteResult,
} from './rewrite.js';
export { scanBlock, type BlockScan, type DocumentRange } from './scan.js';
export { formatCompileError, formatDiagnosticList, runCodegen, type CodegenRun } from './codegen.js';
export { warnOnPluginOrder } from './options.js';
