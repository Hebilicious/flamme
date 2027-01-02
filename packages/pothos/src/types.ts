/**
 * Public option and result types for `@flamme-graphql/pothos`.
 */

/** Root `Query` entity-resolution metadata matching Flamme's `types.<Type>.resolveQuery`. */
export interface FlammeResolveQueryConfig {
  /** Root `Query` field name resolving one record of this type (e.g. `'user'`). */
  readonly field: string;
  /** Argument name on `field`. Defaults to `key` or the type's first key field. */
  readonly arg?: string;
  /** Key field on the type read from cache. Defaults to the type's first key field (`'id'`). */
  readonly key?: string;
  /** Optional list-returning root `Query` field for batched resolution (e.g. `'usersBySlug'`). */
  readonly batchField?: string;
  /** Argument name on `batchField` accepting a list of keys. Defaults to `'ids'`. */
  readonly batchArg?: string;
}

/** Flamme cache-key, embedded-merge, and entity-resolution options attached to a Pothos type. */
export interface FlammeTypeOptions {
  /** Cache key fields emitted as `@key(fields: [...])` in the printed SDL. */
  readonly keys?: readonly string[];
  /** Opts an unkeyed embedded value object into field-level cache merging without warnings. */
  readonly merge?: boolean;
  /** Root `Query` resolver metadata for schemas without Relay `Query.node(id: ID!)`. */
  readonly resolveQuery?: string | FlammeResolveQueryConfig;
}

/** Flamme TypeScript type metadata attached to a Pothos custom scalar. */
export interface FlammeScalarOptions {
  /** TypeScript type name for the scalar (e.g. `'Date'` or `'bigint'`). */
  readonly type: string;
  /** Module specifier to import `type` from (e.g. `'decimal.js'`). */
  readonly module?: string;
  /** Import `type` as a default export. */
  readonly default?: boolean;
}

/** Builder-level options for `FlammePlugin`. */
export interface FlammePluginOptions {
  /** Default cache key fields assumed when a type omits explicit `flamme.keys`. */
  readonly defaultKeys?: readonly string[];
}

/** Normalized Flamme metadata recorded on `schema.extensions.flamme`. */
export interface FlammeSchemaMetadata {
  readonly types: Readonly<Record<string, FlammeTypeOptions>>;
  readonly scalars: Readonly<Record<string, FlammeScalarOptions>>;
}

/** Options for {@link printFlammeSchema}. */
export interface PrintFlammeSchemaOptions {
  /** Lexicographically sort the schema before printing for deterministic diffs. Defaults to `true`. */
  readonly sort?: boolean;
  /** Prepend `directive @key(fields: [String!]!) on OBJECT | INTERFACE` when `@key` is emitted. Defaults to `true`. */
  readonly includeKeyDirective?: boolean;
}

/** Options for {@link writeFlammeSchema} and {@link writeFlammeSchemaSync}. */
export interface WriteFlammeSchemaOptions extends PrintFlammeSchemaOptions {
  /** When `true`, compares without writing so CI can detect schema drift. Defaults to `false`. */
  readonly check?: boolean;
}

/** Outcome of {@link writeFlammeSchema} or {@link writeFlammeSchemaSync}. */
export interface WriteFlammeSchemaResult {
  /** Resolved absolute path to the schema file. */
  readonly path: string;
  /** `true` when the file was written on disk; `false` when unchanged or `check: true`. */
  readonly written: boolean;
  /** `true` when the printed SDL differs from the file previously on disk (or the file was missing). */
  readonly changed: boolean;
  /** Lowercase SHA-256 hex digest of the printed SDL. */
  readonly hash: string;
  /** Deterministic SDL text printed from the schema. */
  readonly sdl: string;
}

/** Subset of `FlammeConfig` extracted directly from a Pothos schema. */
export interface ExtractedFlammeConfig {
  readonly types: Readonly<Record<string, FlammeTypeOptions>>;
  readonly scalars: Readonly<Record<string, FlammeScalarOptions>>;
}
