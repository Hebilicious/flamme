/**
 * `@flamme-graphql/pothos` — Pothos GraphQL plugin and deterministic schema sync utilities for
 * Flamme.
 */

export { pluginName as default, pluginName as FlammePlugin, PothosFlammePlugin } from './plugin.js';
export {
  extractFlammeConfig,
  printFlammeSchema,
  writeFlammeSchema,
  writeFlammeSchemaSync,
} from './schema.js';
export type {
  ExtractedFlammeConfig,
  FlammePluginOptions,
  FlammeResolveQueryConfig,
  FlammeScalarOptions,
  FlammeSchemaMetadata,
  FlammeTypeOptions,
  PrintFlammeSchemaOptions,
  WriteFlammeSchemaOptions,
  WriteFlammeSchemaResult,
} from './types.js';
