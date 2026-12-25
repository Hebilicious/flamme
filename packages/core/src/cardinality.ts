/**
 * Static list-cardinality analysis (`flamme explain` and `flamme diff`).
 *
 * Delegates AST walking and honest bound classification (`literal`, `default`,
 * `variable`, `unbounded`) to the Rust compiler (`crates/flamme-core/src/cardinality.rs`).
 */

import { SchemaError } from './diagnostics.js';
import { loadNativeModule, missingCompilerMessage } from './native.js';

/** Honest static bound classification for a list or Relay connection field. */
export type CardinalityBoundKind = 'literal' | 'default' | 'variable' | 'unbounded';

/** Static upper bound on one list selection or multiplied nested list path. */
export interface CardinalityBound {
  readonly kind: CardinalityBoundKind;
  readonly value?: number;
  readonly argument?: string;
  readonly variable?: string;
}

/** One list or Relay connection field analyzed inside a document. */
export interface CardinalityEntry {
  readonly path: readonly string[];
  readonly fieldType: string;
  readonly connection: boolean;
  readonly depth: number;
  readonly ownBound: CardinalityBound;
  readonly effectiveBound: CardinalityBound;
}

/** Aggregate static list-cardinality summary for one GraphQL operation or fragment. */
export interface DocumentCardinality {
  readonly lists: readonly CardinalityEntry[];
  readonly maxDepth: number;
  readonly worstBound?: CardinalityBound;
  readonly literalCount: number;
  readonly defaultCount: number;
  readonly variableCount: number;
  readonly unboundedCount: number;
}

/** Options accepted by {@link analyzeDocumentCardinality}. */
export interface DocumentCardinalityOptions {
  /** Optional target operation or fragment name inside `documentRaw`. */
  readonly documentName?: string | undefined;
  /** Optional fallback integer variable defaults (e.g. from fragment `input.defaults`). */
  readonly variableDefaults?: Readonly<Record<string, number>> | undefined;
}

/**
 * Computes static list-cardinality bounds for one GraphQL operation or fragment
 * against `schemaSdl` using the Rust compiler.
 */
export function analyzeDocumentCardinality(
  schemaSdl: string,
  documentRaw: string,
  options: DocumentCardinalityOptions = {},
): DocumentCardinality {
  const native = loadNativeModule();
  if (native === undefined || typeof native.analyzeCardinality !== 'function') {
    throw new SchemaError(missingCompilerMessage());
  }
  const request = {
    schemaSdl,
    documentRaw,
    ...(options.documentName === undefined ? {} : { documentName: options.documentName }),
    variableDefaults: options.variableDefaults ?? {},
  };
  const response: DocumentCardinality = JSON.parse(
    native.analyzeCardinality(JSON.stringify(request)),
  );
  return response;
}
