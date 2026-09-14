/**
 * Schema loading and indexing (`spec/spec.md` §9.1, §4.5.1). `SchemaIndex` is the
 * compiler's read-only view of the schema and the argument of the `schema` plugin
 * hook; the embedded-type rule (D4) is decided here, once per schema type.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

import {
  Kind,
  buildClientSchema,
  buildSchema,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
  isUnionType,
  printSchema,
  type GraphQLNamedType,
  type GraphQLOutputType,
  type GraphQLSchema,
  type GraphQLType,
  type IntrospectionQuery,
} from 'graphql';

import type { ScalarConfig, TypeConfig } from './config.js';
import { SchemaError, createDiagnostic, errorMessage, type Diagnostic } from './diagnostics.js';
import { toPosix } from './offsets.js';

/** The directive and enum definitions the compiler adds to the user's schema (§7). */
export const SCHEMA_DIRECTIVE_DEFINITIONS: readonly string[] = [
  'directive @loading(count: Int, cascade: Boolean) on QUERY | MUTATION | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD',
  'directive @paginate(mode: PaginateMode, name: String) on FIELD',
  'directive @list(name: String!, connection: Boolean) on FIELD',
  'directive @key(fields: [String!]!) on OBJECT | INTERFACE',
  'directive @mask_enable on FRAGMENT_SPREAD',
  'directive @mask_disable on FRAGMENT_SPREAD',
  'directive @cache(policy: CachePolicy, partial: Boolean) on QUERY | MUTATION | SUBSCRIPTION',
  'directive @dedupe(cancelFirst: Boolean, match: DedupeMatchMode) on QUERY | MUTATION',
  'directive @prepend on FRAGMENT_SPREAD',
  'directive @append on FRAGMENT_SPREAD',
  // §7.10: `@listTarget(name:)` pins a generated list operation to a named list instead of the one
  // its spread name implies. Declared with the argument so `graphql.validate` accepts the document
  // and an editor completes the name.
  'directive @listTarget(name: String!) on FRAGMENT_SPREAD',
  // §7.14: `@optimisticKey` marks the field that will hold a created record's server id, so an
  // optimistic insert can be written under a generated id and remapped on confirmation.
  'directive @optimisticKey on FIELD',
  'directive @required on FIELD | FRAGMENT_SPREAD',
  // §4: `@when`/`@when_not` carry arbitrary filter key/value pairs matched against the `@list`
  // field's own arguments, so no fixed argument list can be declared (Houdini declares none and
  // reads them dynamically, `selection.go:1572-1606`).
  'directive @when on FRAGMENT_SPREAD',
  'directive @when_not on FRAGMENT_SPREAD',
  // §4: `@allLists` applies a list operation to every cached instance of the list.
  'directive @allLists on FRAGMENT_SPREAD',
  // §5: `@listID(value:)` names the opaque id an `@includeListID` field exposes.
  'directive @listID(value: ID!) on FRAGMENT_SPREAD',
  // §5: `@includeListID` exposes an opaque `__id` on the list value.
  'directive @includeListID on FIELD',
  // §7.13: `@defer`/`@stream` are real GraphQL directives, so they stay in `raw` and the server
  // applies them. Declaring them here is what makes `graphql.validate` accept a document using one
  // (an unknown directive is FLM1007) and what lets an editor complete their arguments.
  'directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT',
  'directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD',
  'enum PaginateMode { SinglePage Infinite }',
  'enum CachePolicy { CacheOrNetwork NetworkOnly CacheAndNetwork CacheOnly }',
  'enum DedupeMatchMode { variables all }',
];

/**
 * The `@key` declaration used while *indexing*. It is `repeatable` so a schema
 * with two `@key` directives still builds and the compiler can report FLM1015
 * ("declare the key fields once") instead of a generic SDL error. The emitted
 * `schema.graphql` uses the spec's non-repeatable declaration (§7.5).
 */
export const INDEX_KEY_DIRECTIVE =
  'directive @key(fields: [String!]!) repeatable on OBJECT | INTERFACE';

/** The compiler's read-only view of the schema (§9.1). */
export interface SchemaIndex {
  /** The executable schema, with the compiler's directive definitions merged in. */
  readonly schema: GraphQLSchema;
  /** `possibleTypes` per composite type: `{ Species: ['Species'] }`. */
  readonly possibleTypes: Readonly<Record<string, readonly string[]>>;
  /** Key fields per composite type, merged from schema `@key` and `config.types`. */
  readonly keyFields: Readonly<Record<string, readonly string[]>>;
  /** The key fields used for a type: schema `@key`, then `config.types`, then `defaultKeys`. */
  keyFieldsForType(type: string): readonly string[];
  /** `true` when the type has no available key field and is therefore stored inline. */
  isEmbedded(type: string): boolean;
  /** Enum name → its values, for `graphql/enums.ts`. */
  readonly enums: Readonly<Record<string, readonly string[]>>;
  /** Input object name → field name → type string, for `graphql/inputs.ts`. */
  readonly inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** `sha256` of the SDL the index was built from; the `schemaHash` in `manifest.json`. */
  readonly hash: string;
  /** The user's SDL, verbatim, before the compiler's directive definitions were merged. */
  readonly sdl: string;
  /** The SDL the index was actually built from (user SDL plus merged directives). */
  readonly indexSdl: string;
  /** Key fields that came from the schema's `@key` directive, before config defaults. */
  readonly schemaKeyFields: Readonly<Record<string, readonly string[]>>;
  /** `true` when the user's schema already defines `@key`, so it is not re-declared. */
  readonly hasKeyDirective: boolean;
  /** Schema-level diagnostics (`FLM1015`, and `FLM2002` reported as an error). */
  readonly diagnostics: readonly Diagnostic[];
  /** The named GraphQL type, or `undefined` when the schema has no such type. */
  namedType(name: string): GraphQLNamedType | undefined;
  /** The declared type of a field, or `undefined` when either type or field is unknown. */
  fieldType(type: string, field: string): GraphQLOutputType | undefined;
}

/** Options accepted by `buildSchemaIndex`. */
export interface SchemaIndexOptions {
  /** Custom scalar mapping; only `type` is needed for indexing. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  /** Per-type key configuration. */
  readonly types?: Readonly<Record<string, TypeConfig>>;
  /** Fallback key fields. Default `['id']`. */
  readonly defaultKeys?: readonly string[];
}

/** The compact GraphQL type string used everywhere in the artifact (`[Species!]!`). */
export function typeRefString(type: GraphQLType): string {
  return String(type);
}

/** The named (unwrapped) type of a field. */
export function namedTypeOf(type: GraphQLType): GraphQLNamedType {
  return getNamedType(type);
}

/** Number of list levels in a type (`[Species!]!` → 1). */
export function listDepth(type: GraphQLType): number {
  let depth = 0;
  let current: GraphQLType = type;
  while (isListType(current) || isNonNullType(current)) {
    if (isListType(current)) {
      depth += 1;
    }
    current = current.ofType;
  }
  return depth;
}

/** `true` when the outermost modifier is not `!`. */
export function isNullableType(type: GraphQLType): boolean {
  return !isNonNullType(type);
}

/** True when the SDL already declares the named directive. */
export function hasDirectiveDefinition(sdl: string, name: string): boolean {
  return new RegExp(`(^|\\n)\\s*directive\\s+@${name}\\b`).test(sdl);
}

/** Adds only the compiler's directive/enum definitions the schema does not already declare. */
export function mergeDirectiveDefinitions(sdl: string): string {
  const text = sdl.endsWith('\n') ? sdl : `${sdl}\n`;
  const missing = SCHEMA_DIRECTIVE_DEFINITIONS.filter((definition) => {
    const match = /(?:directive\s+@|enum\s+)(\w+)/.exec(definition);
    const name = match?.[1] ?? '';
    const declaration = definition.startsWith('directive')
      ? hasDirectiveDefinition(text, name)
      : new RegExp(`(^|\\n)\\s*enum\\s+${name}\\b`).test(text);
    return name.length > 0 && !declaration;
  });
  if (missing.length === 0) {
    return text;
  }
  return `${text}\n${missing.join('\n')}\n`;
}

function schemaKeysOf(
  type: GraphQLNamedType,
  diagnostics: Diagnostic[],
  file: string,
): readonly string[] {
  const directives =
    type.astNode?.directives?.filter((directive) => directive.name.value === 'key') ?? [];
  if (directives.length === 0) {
    return [];
  }
  const line = type.astNode?.loc?.startToken.line ?? 1;
  const column = type.astNode?.loc?.startToken.column ?? 1;
  if (directives.length > 1) {
    diagnostics.push(
      createDiagnostic({
        code: 'FLM1015',
        severity: 'error',
        message: `Type "${type.name}" has more than one @key directive; declare the key fields once.`,
        location: { file, line, column, length: type.name.length },
      }),
    );
    return [];
  }
  const argument = directives[0]?.arguments?.find((entry) => entry.name.value === 'fields');
  const value = argument?.value;
  if (value?.kind === Kind.LIST) {
    return value.values.flatMap((entry) => (entry.kind === Kind.STRING ? [entry.value] : []));
  }
  if (value?.kind === Kind.STRING) {
    return value.value.split(/[\s,]+/).filter((entry) => entry.length > 0);
  }
  throw new SchemaError(
    `@key on type "${type.name}" must take a list of field names or a whitespace-separated ` +
      `string; use \`types: { ${type.name}: { keys: [...] } }\` in flamme.config.ts instead.`,
  );
}

/**
 * Builds a `SchemaIndex` from SDL. `@key` support follows §7.5: the schema
 * directive wins over `config.types`, which wins over `defaultKeys`, and every
 * candidate list is filtered to fields the type actually declares, so a
 * configured key the schema cannot satisfy leaves the type embedded (the
 * verified no-op of `SpeciesMove: { keys: ['name'] }`).
 */
export function buildSchemaIndex(
  sdl: string,
  options: SchemaIndexOptions = {},
  file = 'schema.graphql',
): SchemaIndex {
  const diagnostics: Diagnostic[] = [];
  const indexSdl = indexSdlFor(sdl);
  let schema: GraphQLSchema;
  try {
    schema = buildSchema(indexSdl);
  } catch (error) {
    throw new SchemaError(`Invalid schema: ${errorMessage(error)}`);
  }

  const schemaKeyFields: Record<string, readonly string[]> = {};
  const keyFields: Record<string, readonly string[]> = {};
  const defaultKeys = options.defaultKeys ?? ['id'];
  const configured = options.types ?? {};

  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith('__') || (!isObjectType(type) && !isInterfaceType(type))) {
      continue;
    }
    const fromSchema = schemaKeysOf(type, diagnostics, file);
    schemaKeyFields[type.name] = fromSchema;
    const fields = type.getFields();
    const leaf = (name: string): boolean => {
      const field = fields[name];
      return field !== undefined && isLeafType(getNamedType(field.type));
    };
    // A schema `@key` naming a field the type cannot offer is FLM1015 and is dropped;
    // a configured key naming a composite field stays, so a selection can report
    // FLM1005 ("configured with keys the selection cannot provide"). Default keys
    // are always filtered to leaf fields, which is what keeps a type embedded.
    if (fromSchema.some((name) => !leaf(name))) {
      diagnostics.push(
        createDiagnostic({
          code: 'FLM1015',
          severity: 'error',
          message: `@key on type "${type.name}" names ${fromSchema
            .filter((name) => !leaf(name))
            .map((name) => `"${name}"`)
            .join(', ')}, which is not a scalar field of the type.`,
          location: {
            file,
            line: type.astNode?.loc?.startToken.line ?? 1,
            column: type.astNode?.loc?.startToken.column ?? 1,
            length: type.name.length,
          },
        }),
      );
    }
    const schemaLeaf = fromSchema.filter(leaf);
    const configuredKeys = configured[type.name]?.keys;
    const candidate =
      schemaLeaf.length > 0
        ? schemaLeaf
        : configuredKeys !== undefined
          ? configuredKeys.filter((name) => fields[name] !== undefined)
          : defaultKeys.filter(leaf);
    if (candidate.length > 0) {
      keyFields[type.name] = candidate;
    }
  }

  const possibleTypes: Record<string, readonly string[]> = {};
  const enums: Record<string, readonly string[]> = {};
  const inputTypes: Record<string, Readonly<Record<string, string>>> = {};
  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith('__')) {
      continue;
    }
    if (isObjectType(type)) {
      possibleTypes[type.name] = [type.name];
    } else if (isInterfaceType(type) || isUnionType(type)) {
      possibleTypes[type.name] = schema.getPossibleTypes(type).map((entry) => entry.name);
    } else if (isEnumType(type)) {
      enums[type.name] = type.getValues().map((entry) => entry.name);
    } else if (isInputObjectType(type)) {
      const fields: Record<string, string> = {};
      for (const [name, field] of Object.entries(type.getFields())) {
        fields[name] = typeRefString(field.type);
      }
      inputTypes[type.name] = fields;
    }
  }

  return {
    schema,
    possibleTypes,
    keyFields,
    schemaKeyFields,
    enums,
    inputTypes,
    sdl,
    indexSdl,
    hasKeyDirective: hasDirectiveDefinition(sdl, 'key'),
    diagnostics,
    hash: createHash('sha256')
      .update(Buffer.from(mergeDirectiveDefinitions(sdl), 'utf8'))
      .digest('hex'),
    keyFieldsForType(type: string): readonly string[] {
      return keyFields[type] ?? [];
    },
    isEmbedded(type: string): boolean {
      return (keyFields[type] ?? []).length === 0;
    },
    namedType(name: string): GraphQLNamedType | undefined {
      return schema.getType(name);
    },
    fieldType(type: string, field: string): GraphQLOutputType | undefined {
      const named = schema.getType(type);
      if (named === undefined || (!isObjectType(named) && !isInterfaceType(named))) {
        return undefined;
      }
      return named.getFields()[field]?.type;
    },
  };
}

/**
 * The SDL the index is built from: the user's schema plus the compiler's
 * definitions, with `@key` declared repeatable so FLM1015 can be reported.
 */
export function indexSdlFor(sdl: string): string {
  if (hasDirectiveDefinition(sdl, 'key')) {
    return mergeDirectiveDefinitions(sdl);
  }
  const merged = mergeDirectiveDefinitions(sdl);
  return merged.replace(
    'directive @key(fields: [String!]!) on OBJECT | INTERFACE',
    INDEX_KEY_DIRECTIVE,
  );
}

/** The schema source a config object points at. */
export interface SchemaSource {
  /** Path to the SDL file, relative to `projectDir` or absolute. */
  readonly schemaPath?: string;
  /** Introspection JSON file path, an introspection object, or SDL text. */
  readonly schema?: string | Readonly<Record<string, unknown>>;
  /** Introspection endpoint. */
  readonly url?: string;
  /** Headers for the introspection request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Used to resolve relative paths. */
  readonly projectDir: string;
}

/** How long an introspection request may take before it is aborted (E4). */
export const INTROSPECTION_TIMEOUT_MS = 30_000;

/** The standard introspection query used when `url` is the schema source. */
export const INTROSPECTION_QUERY = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types { ...FullType }
    directives { name locations args { ...InputValue } }
  }
}
fragment FullType on __Type {
  kind name
  fields(includeDeprecated: true) { name args { ...InputValue } type { ...TypeRef } }
  inputFields { ...InputValue }
  interfaces { ...TypeRef }
  enumValues(includeDeprecated: true) { name }
  possibleTypes { ...TypeRef }
}
fragment InputValue on __InputValue { name type { ...TypeRef } defaultValue }
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } }
}
`;

/**
 * Loads the schema from the configured source: an SDL file, an introspection
 * JSON file/object, an in-memory SDL string, or an introspection URL. Precedence
 * is `schemaPath` → `schema` → `url`; the PoC config sets `schemaPath` and `url`
 * together, so a present file wins instead of being an error.
 */
export async function loadSchema(
  source: SchemaSource,
  options: SchemaIndexOptions = {},
): Promise<SchemaIndex> {
  const { sdl, file } = await readSchemaSource(source);
  return buildSchemaIndex(sdl, options, file);
}

/**
 * The schema source the native compiler receives: the SDL text and the file it came
 * from. The reading, the introspection request and the graphql-js `printSchema` for
 * an introspection payload stay here (`packages/core/src/rust-backend.ts` is the
 * caller); the native side builds the index from the SDL.
 */
export async function readSchemaSourceForCompiler(
  source: SchemaSource,
): Promise<{ readonly sdl: string; readonly file: string }> {
  return readSchemaSource(source);
}

async function readSchemaSource(
  source: SchemaSource,
): Promise<{ readonly sdl: string; readonly file: string }> {
  const root = source.projectDir;
  const absolute = (path: string): string => (isAbsolute(path) ? path : resolve(root, path));

  if (source.schemaPath !== undefined) {
    const path = absolute(source.schemaPath);
    try {
      return { sdl: await readFile(path, 'utf8'), file: toPosix(path) };
    } catch (error) {
      throw new SchemaError(`Cannot read schema file "${toPosix(path)}": ${errorMessage(error)}`);
    }
  }
  if (typeof source.schema === 'string') {
    const looksLikeSdl =
      /^\s*(schema|type|interface|union|enum|input|scalar|directive|extend)\b/m.test(source.schema);
    if (!looksLikeSdl) {
      const path = absolute(source.schema);
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        throw new SchemaError(`Cannot read schema file "${toPosix(path)}": ${errorMessage(error)}`);
      }
      // A JSON file is an introspection result, not SDL.
      if (text.trimStart().startsWith('{')) {
        return fromIntrospection(parseJson(text, toPosix(path)), toPosix(path));
      }
      return { sdl: text, file: toPosix(path) };
    }
    return { sdl: source.schema, file: '<inline>' };
  }
  if (typeof source.schema === 'object' && source.schema !== null) {
    return fromIntrospection(source.schema, '<introspection>');
  }
  if (source.url !== undefined) {
    let response: Response;
    try {
      // An endpoint that accepts the connection and never answers must not hang the
      // build forever: the fetch carries an abort timeout (E4).
      response = await fetch(source.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...source.headers },
        body: JSON.stringify({ query: INTROSPECTION_QUERY }),
        signal: AbortSignal.timeout(INTROSPECTION_TIMEOUT_MS),
      });
    } catch (error) {
      throw new SchemaError(
        `Cannot introspect "${source.url}": ${errorMessage(error)} (timeout ${INTROSPECTION_TIMEOUT_MS} ms).`,
      );
    }
    if (!response.ok) {
      throw new SchemaError(`Cannot introspect "${source.url}": HTTP ${response.status}.`);
    }
    const payload: unknown = await response.json();
    return fromIntrospection(payload, source.url);
  }
  throw new SchemaError('No schema source configured.');
}

/** True for a plain object. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/**
 * True for a payload that carries the introspection shape `buildClientSchema`
 * needs: an object with a `__schema` object holding `types` and root type names.
 * The deeper structure is graphql-js's contract, and it throws on garbage.
 */
function isIntrospectionPayload(value: unknown): value is IntrospectionQuery {
  if (!isRecord(value)) {
    return false;
  }
  const schema: unknown = Reflect.get(value, '__schema');
  return isRecord(schema) && 'types' in schema && 'queryType' in schema;
}

/** Parses introspection JSON, reporting a `SchemaError` for malformed input. */
function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new SchemaError(`Cannot parse "${file}" as JSON: ${errorMessage(error)}`);
  }
}

function fromIntrospection(
  payload: unknown,
  file: string,
): { readonly sdl: string; readonly file: string } {
  const inner: unknown = isRecord(payload) ? (payload['data'] ?? payload) : payload;
  if (!isIntrospectionPayload(inner)) {
    throw new SchemaError(`Introspection payload from "${file}" has no __schema field.`);
  }
  try {
    const schema = buildClientSchema(inner);
    return { sdl: printSchema(schema), file };
  } catch (error) {
    throw new SchemaError(`Invalid introspection payload from "${file}": ${errorMessage(error)}`);
  }
}
