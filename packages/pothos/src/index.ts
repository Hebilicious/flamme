/**
 * `@flamme-graphql/pothos` — Pothos GraphQL plugin and deterministic schema sync utilities for
 * Flamme.
 */

export { pluginName as default, PothosFlammePlugin } from './plugin.js';
export { extractFlammeConfig, printFlammeSchema, writeFlammeSchema } from './schema.js';
export type {
  ExtractedFlammeConfig,
  FlammeResolveQueryConfig,
  FlammeScalarOptions,
  FlammeTypeOptions,
  WriteFlammeSchemaOptions,
  WriteFlammeSchemaResult,
} from './types.js';
