/**
 * The compiler plugin surface (`apps/docs/content/plugins.md`): the host, the authoring
 * helper, the default plugin list and the built-in plugins themselves.
 */

export {
  PLUGIN_ERROR_CODE,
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
  type RouteDocumentInput,
  type RouteDocumentResult,
} from './host.js';
export { defaultPlugins, type DefaultPluginsOptions } from './defaults.js';
export { artifactsPlugin } from './artifacts.js';
export { propsPlugin } from './props.js';
export { schemaPlugin } from './schema.js';
export { tsconfigPlugin } from './tsconfig.js';
export { runtimePlugin, type RuntimePluginOptions } from './runtime.js';
export { persistedPlugin } from './persisted.js';
