/**
 * Lazy loader for the peer `graphql` package so the native Rust compiler path
 * never pays `graphql` module startup unless an AST, plugin hook, or
 * introspection payload actually needs it.
 */

import { createRequire } from 'node:module';

import type * as GraphQL from 'graphql';
import type { DocumentNode } from 'graphql';

const require = createRequire(import.meta.url);

let cached: typeof GraphQL | undefined;

/** Loads `graphql` on first use and caches the module namespace. */
export function loadGraphQL(): typeof GraphQL {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node require has no module-specific return type
  cached ??= require('graphql') as typeof GraphQL;
  return cached;
}

type CompatParseOptions = NonNullable<Parameters<typeof GraphQL.parse>[1]> & {
  readonly allowLegacyFragmentVariables?: boolean;
  readonly experimentalFragmentVariables?: boolean;
};

const PARSE_OPTIONS: CompatParseOptions = {
  experimentalFragmentArguments: true,
  allowLegacyFragmentVariables: true,
  experimentalFragmentVariables: true,
};

/** Parses one GraphQL document with fragment arguments enabled, loading `graphql` lazily. */
export function parseGraphQL(source: string): DocumentNode {
  return loadGraphQL().parse(source, PARSE_OPTIONS);
}
