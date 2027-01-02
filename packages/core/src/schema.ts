/**
 * Schema sourcing and the read-only schema surface (`spec/spec.md` §4.2).
 *
 * The compiler is Rust: it indexes the SDL, validates against it and emits from it.
 * What stays in TypeScript is the part that is not compilation: resolving the
 * configured source (an SDL file, an introspection JSON file or object, a URL),
 * printing an introspection payload to SDL, and the {@link SchemaIndex} view the
 * read-only inspectors read from the native response.
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

import type { GraphQLSchema, IntrospectionQuery } from 'graphql';

import type { ScalarConfig, TypeConfig } from './config.js';
import { SchemaError, errorMessage } from './diagnostics.js';
import { matchesGlob, walkFiles } from './glob.js';
import { toPosix } from './offsets.js';

/** Where a project's schema comes from. */
export interface SchemaSource {
  /** Project root the relative paths resolve against. */
  readonly projectDir: string;
  /** Path, glob pattern, or list of paths/globs to SDL files or an introspection JSON file. */
  readonly schemaPath?: string | readonly string[];
  /** Inline SDL text, an executable `GraphQLSchema`, or an introspection result. */
  readonly schema?: unknown;
  /** GraphQL endpoint to introspect. */
  readonly url?: string;
  /** Extra headers for the introspection request. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * The schema index as the read-only inspectors read it.
 *
 * The native compiler builds the real index inside Rust; this is the subset it
 * sends back (`IrSchema` in `crates/flamme-core/src/request.rs`): key fields, the
 * possible types, the enum and input-object maps and the SDL. `flamme explain` and
 * `flamme refs` read key fields and nothing else.
 */
export interface SchemaIndex {
  /** `possibleTypes` per composite type: `{ Species: ['Species'] }`. */
  readonly possibleTypes: Readonly<Record<string, readonly string[]>>;
  /** Key fields per composite type, merged from schema `@key` and `config.types`. */
  readonly keyFields: Readonly<Record<string, readonly string[]>>;
  /** The key fields used for a type: schema `@key`, then `config.types`, then `defaultKeys`. */
  keyFieldsForType(type: string): readonly string[];
  /** `true` when the type has no available key field and is therefore stored inline. */
  isEmbedded(type: string): boolean;
  /** Enum name → its values. */
  readonly enums: Readonly<Record<string, readonly string[]>>;
  /** Input object name → field name → type string. */
  readonly inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** `sha256` of the SDL the index was built from; the `schemaHash` in `manifest.json`. */
  readonly hash: string;
  /** The user's SDL, verbatim. */
  readonly sdl: string;
}

/** Options carried through the native request; kept for the public shape. */
export interface SchemaIndexOptions {
  /** Custom scalar mapping; only `type` is needed for indexing. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>;
  /** Per-type key configuration. */
  readonly types?: Readonly<Record<string, TypeConfig>>;
  /** Fallback key fields. Default `['id']`. */
  readonly defaultKeys?: readonly string[];
}

/** Timeout for the introspection request, in milliseconds (E4). */
const INTROSPECTION_TIMEOUT_MS = 10_000;

/** The introspection query an SDL-less project sends (`graphql`'s `getIntrospectionQuery`). */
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
  fields(includeDeprecated: true) { name args { ...InputValue } type { ...TypeRef } isDeprecated deprecationReason }
  inputFields { ...InputValue }
  interfaces { ...TypeRef }
  enumValues(includeDeprecated: true) { name isDeprecated deprecationReason }
  possibleTypes { ...TypeRef }
}
fragment InputValue on __InputValue { name type { ...TypeRef } defaultValue }
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } }
}
`;

/**
 * The schema source the native compiler receives: the SDL text and the file it came
 * from. The native side builds the index from the SDL.
 */
export async function readSchemaSourceForCompiler(
  source: SchemaSource,
): Promise<{ readonly sdl: string; readonly file: string; readonly files?: readonly string[] }> {
  return readSchemaSource(source);
}

/** True when a `schemaPath` entry contains glob syntax (`*`, `?`, or `{`). */
function isGlobPattern(pattern: string): boolean {
  return /[*?{]/u.test(pattern);
}

/** Splits a glob pattern into its static directory prefix and remaining relative glob. */
function splitGlobPrefix(pattern: string): { readonly prefix: string; readonly glob: string } {
  const segments = toPosix(pattern).split('/');
  const firstGlob = segments.findIndex(isGlobPattern);
  if (firstGlob <= 0) {
    return { prefix: '.', glob: toPosix(pattern) };
  }
  const prefix = segments.slice(0, firstGlob).join('/') || '/';
  const glob = segments.slice(firstGlob).join('/');
  return { prefix, glob };
}

/** True when `targetPosix` matches one positive `schemaPath` entry (literal or glob). */
function matchesSchemaEntry(projectDir: string, entry: string, targetPosix: string): boolean {
  if (!isGlobPattern(entry)) {
    const abs = toPosix(isAbsolute(entry) ? entry : resolve(projectDir, entry));
    return targetPosix === abs;
  }
  const { prefix, glob } = splitGlobPrefix(entry);
  const walkRoot = isAbsolute(prefix) ? prefix : resolve(projectDir, prefix);
  const rel = toPosix(relative(walkRoot, targetPosix));
  return !rel.startsWith('..') && rel !== '' && matchesGlob(glob, rel);
}

/** True when `filePath` matches `schemaPath` (literal path, glob, or array with `!` exclusions). */
export function matchesSchemaPath(
  projectDir: string,
  schemaPath: string | readonly string[],
  filePath: string,
): boolean {
  const target = toPosix(isAbsolute(filePath) ? filePath : resolve(projectDir, filePath));
  const entries = typeof schemaPath === 'string' ? [schemaPath] : schemaPath;
  let matched = false;
  for (const rawEntry of entries) {
    const negated = rawEntry.startsWith('!');
    const entry = negated ? rawEntry.slice(1) : rawEntry;
    if (matchesSchemaEntry(projectDir, entry, target)) {
      matched = !negated;
    }
  }
  return matched;
}

/** Resolves a single path, glob pattern, or array of paths/globs (with optional `!` exclusions) into ordered absolute file paths. */
export async function resolveSchemaFiles(
  projectDir: string,
  schemaPath: string | readonly string[],
): Promise<readonly string[]> {
  const entries = typeof schemaPath === 'string' ? [schemaPath] : schemaPath;
  const expanded = await Promise.all(
    entries.map(async (rawEntry) => {
      if (rawEntry.startsWith('!') || !isGlobPattern(rawEntry)) {
        return { rawEntry, matched: undefined };
      }
      const { prefix, glob } = splitGlobPrefix(rawEntry);
      const walkRoot = isAbsolute(prefix) ? prefix : resolve(projectDir, prefix);
      const matched = await walkFiles(walkRoot, [glob], []);
      return { rawEntry, matched };
    }),
  );
  let resolved: string[] = [];
  const seen = new Set<string>();
  const add = (abs: string): void => {
    const key = toPosix(abs);
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(abs);
    }
  };
  for (const { rawEntry, matched } of expanded) {
    if (rawEntry.startsWith('!')) {
      const negated = rawEntry.slice(1);
      resolved = resolved.filter((candidate) => {
        const key = toPosix(candidate);
        if (matchesSchemaEntry(projectDir, negated, key)) {
          seen.delete(key);
          return false;
        }
        return true;
      });
      continue;
    }
    if (matched === undefined) {
      add(isAbsolute(rawEntry) ? rawEntry : resolve(projectDir, rawEntry));
      continue;
    }
    if (matched.length === 0) {
      throw new SchemaError(`Schema glob "${rawEntry}" matched no files.`);
    }
    for (const file of matched) {
      add(file.absolute);
    }
  }
  if (resolved.length === 0) {
    throw new SchemaError('Schema path matched no files.');
  }
  return resolved;
}

async function readSchemaSource(
  source: SchemaSource,
): Promise<{ readonly sdl: string; readonly file: string; readonly files?: readonly string[] }> {
  const root = source.projectDir;
  const absolute = (path: string): string => (isAbsolute(path) ? path : resolve(root, path));

  if (source.schemaPath !== undefined) {
    const paths = await resolveSchemaFiles(root, source.schemaPath);
    const texts = await Promise.all(
      paths.map(async (path) => {
        try {
          return await readFile(path, 'utf8');
        } catch (error) {
          throw new SchemaError(
            `Cannot read schema file "${toPosix(path)}": ${errorMessage(error)}`,
          );
        }
      }),
    );
    const posixFiles = paths.map(toPosix);
    if (texts.length === 1 && texts[0]!.trimStart().startsWith('{')) {
      const introspected = await fromIntrospection(
        parseJson(texts[0]!, posixFiles[0]!),
        posixFiles[0]!,
      );
      return { ...introspected, files: posixFiles };
    }
    return {
      sdl: texts.join('\n\n'),
      file: posixFiles[0]!,
      files: posixFiles,
    };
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
      if (text.trimStart().startsWith('{')) {
        return fromIntrospection(parseJson(text, toPosix(path)), toPosix(path));
      }
      return { sdl: text, file: toPosix(path) };
    }
    return { sdl: source.schema, file: '<inline>' };
  }
  if (typeof source.schema === 'object' && source.schema !== null) {
    return fromSchemaObject(source.schema);
  }
  if (source.url !== undefined) {
    let response: Response;
    try {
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

async function fromSchemaObject(
  payload: object,
): Promise<{ readonly sdl: string; readonly file: string }> {
  const { isSchema, printSchema } = await import('graphql');
  if (isSchema(payload)) {
    return { sdl: printSchemaPreservingKeys(payload, printSchema), file: '<schema>' };
  }
  return fromIntrospection(payload, '<introspection>');
}

/**
 * Prints an executable `GraphQLSchema` to SDL while preserving `@key` directives carried on
 * `type.extensions.flamme.keys` (from `@flamme-graphql/pothos`), `type.extensions.directives`,
 * or `type.astNode.directives`, which `graphql`'s `printSchema` otherwise drops.
 */
function printSchemaPreservingKeys(
  schema: GraphQLSchema,
  print: (schema: GraphQLSchema) => string,
): string {
  const baseSdl = print(schema);
  const keyMap = new Map<string, readonly string[]>();
  for (const [name, type] of Object.entries(schema.getTypeMap())) {
    if (name.startsWith('__')) {
      continue;
    }
    const keys = extractKeysFromGraphQLType(type);
    if (keys !== undefined && keys.length > 0) {
      keyMap.set(name, keys);
    }
  }
  if (keyMap.size === 0) {
    return baseSdl;
  }
  const hasKeyDirectiveDecl = /^\s*directive\s+@key\b/mu.test(baseSdl);
  const annotated = baseSdl.replace(
    /^((?:type|interface)\s+([A-Za-z_][A-Za-z0-9_]*)\b[^\n{]*?)(\s*\{)/gmu,
    (match, header: string, typeName: string, brace: string) => {
      const keys = keyMap.get(typeName);
      if (keys === undefined || /@key\b/u.test(header)) {
        return match;
      }
      const fieldsLiteral = keys.map((field) => JSON.stringify(field)).join(', ');
      return `${header} @key(fields: [${fieldsLiteral}])${brace}`;
    },
  );
  if (hasKeyDirectiveDecl) {
    return annotated;
  }
  return `directive @key(fields: [String!]!) on OBJECT | INTERFACE\n\n${annotated}`;
}

function extractKeysFromGraphQLType(type: unknown): readonly string[] | undefined {
  if (!isRecord(type)) {
    return undefined;
  }
  const extensions = type['extensions'];
  if (isRecord(extensions)) {
    const flamme = extensions['flamme'];
    if (isRecord(flamme) && Array.isArray(flamme['keys'])) {
      const keys = flamme['keys'].filter(
        (entry): entry is string => typeof entry === 'string' && entry !== '__typename',
      );
      if (keys.length > 0) {
        return keys;
      }
    }
    const directives = extensions['directives'];
    if (isRecord(directives)) {
      const keyDirective = directives['key'];
      const parsed = parseDirectiveFieldsArg(keyDirective);
      if (parsed !== undefined) {
        return parsed;
      }
    }
  }
  const astNode = type['astNode'];
  if (isRecord(astNode) && Array.isArray(astNode['directives'])) {
    for (const directive of astNode['directives']) {
      if (
        !isRecord(directive) ||
        !isRecord(directive['name']) ||
        directive['name']['value'] !== 'key'
      ) {
        continue;
      }
      if (!Array.isArray(directive['arguments'])) {
        continue;
      }
      for (const arg of directive['arguments']) {
        if (!isRecord(arg) || !isRecord(arg['name']) || arg['name']['value'] !== 'fields') {
          continue;
        }
        const value = arg['value'];
        if (isRecord(value) && value['kind'] === 'ListValue' && Array.isArray(value['values'])) {
          const keys = value['values']
            .filter(
              (entry): entry is Record<string, unknown> =>
                isRecord(entry) && typeof entry['value'] === 'string',
            )
            .map((entry) => String(entry['value']));
          if (keys.length > 0) {
            return keys;
          }
        }
        if (
          isRecord(value) &&
          value['kind'] === 'StringValue' &&
          typeof value['value'] === 'string'
        ) {
          const keys = value['value'].split(/[\s,]+/u).filter((entry) => entry.length > 0);
          if (keys.length > 0) {
            return keys;
          }
        }
      }
    }
  }
  return undefined;
}

function parseDirectiveFieldsArg(value: unknown): readonly string[] | undefined {
  const entry = Array.isArray(value) ? value[0] : value;
  if (!isRecord(entry)) {
    return undefined;
  }
  const fields = entry['fields'];
  if (Array.isArray(fields)) {
    const keys = fields.filter((item): item is string => typeof item === 'string');
    return keys.length > 0 ? keys : undefined;
  }
  if (typeof fields === 'string') {
    const keys = fields.split(/[\s,]+/u).filter((item) => item.length > 0);
    return keys.length > 0 ? keys : undefined;
  }
  return undefined;
}

async function fromIntrospection(
  payload: unknown,
  file: string,
): Promise<{ readonly sdl: string; readonly file: string }> {
  const inner: unknown = isRecord(payload) ? (payload['data'] ?? payload) : payload;
  if (!isIntrospectionPayload(inner)) {
    throw new SchemaError(`Introspection payload from "${file}" has no __schema field.`);
  }
  try {
    const { DEFAULT_DEPRECATION_REASON, buildClientSchema, printSchema } = await import('graphql');
    const normalized = normalizeIntrospectionDeprecations(inner, DEFAULT_DEPRECATION_REASON);
    const schema = buildClientSchema(normalized);
    return { sdl: printSchema(schema), file };
  } catch (error) {
    throw new SchemaError(`Invalid introspection payload from "${file}": ${errorMessage(error)}`);
  }
}

/**
 * Fills in `DEFAULT_DEPRECATION_REASON` when an introspection field or enum value sets
 * `isDeprecated: true` with a null or omitted `deprecationReason`, because `buildClientSchema`
 * ignores `isDeprecated` when `deprecationReason` is nullish.
 */
function normalizeIntrospectionDeprecations(
  query: IntrospectionQuery,
  defaultReason: string,
): IntrospectionQuery {
  const schema = query['__schema'];
  if (!Array.isArray(schema.types)) {
    return query;
  }
  const types = [];
  for (const type of schema.types) {
    if ((type.kind === 'OBJECT' || type.kind === 'INTERFACE') && Array.isArray(type.fields)) {
      const fields = [];
      for (const field of type.fields) {
        fields.push(
          field.isDeprecated
            ? { ...field, deprecationReason: field.deprecationReason ?? defaultReason }
            : field,
        );
      }
      types.push({ ...type, fields });
    } else if (type.kind === 'ENUM' && Array.isArray(type.enumValues)) {
      const enumValues = [];
      for (const value of type.enumValues) {
        enumValues.push(
          value.isDeprecated
            ? { ...value, deprecationReason: value.deprecationReason ?? defaultReason }
            : value,
        );
      }
      types.push({ ...type, enumValues });
    } else {
      types.push(type);
    }
  }
  return { ...query, __schema: { ...schema, types } };
}
