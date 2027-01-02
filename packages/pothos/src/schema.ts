/**
 * Deterministic `@key`-preserving SDL printing, hash-gated atomic schema writing, and
 * `FlammeConfig` extraction for Pothos `GraphQLSchema` instances.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import {
  isInterfaceType,
  isObjectType,
  isScalarType,
  lexicographicSortSchema,
  printSchema,
  type GraphQLSchema,
} from 'graphql';

import { parseScalarOptionsRecord, parseTypeOptionsRecord } from './plugin.js';
import type {
  ExtractedFlammeConfig,
  FlammeScalarOptions,
  FlammeTypeOptions,
  PrintFlammeSchemaOptions,
  WriteFlammeSchemaOptions,
  WriteFlammeSchemaResult,
} from './types.js';

const KEY_DIRECTIVE_DECLARATION = 'directive @key(fields: [String!]!) on OBJECT | INTERFACE';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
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

function extractKeysFromType(type: unknown): readonly string[] | undefined {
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
      const parsed = parseDirectiveFieldsArg(directives['key']);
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
        directive['name']['value'] !== 'key' ||
        !Array.isArray(directive['arguments'])
      ) {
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

/**
 * Extracts `types` (`keys`, `merge`, `resolveQuery`) and `scalars` metadata registered with
 * `FlammePlugin` from a built `GraphQLSchema` for direct use in `flamme.config.ts`.
 */
export function extractFlammeConfig(schema: GraphQLSchema): ExtractedFlammeConfig {
  const types: Record<string, FlammeTypeOptions> = {};
  const scalars: Record<string, FlammeScalarOptions> = {};
  const schemaExt = isRecord(schema.extensions) ? schema.extensions['flamme'] : undefined;

  if (isRecord(schemaExt)) {
    const extTypes = schemaExt['types'];
    if (isRecord(extTypes)) {
      for (const [name, value] of Object.entries(extTypes)) {
        const parsed = parseTypeOptionsRecord(value);
        if (parsed !== undefined) {
          types[name] = parsed;
        }
      }
    }
    const extScalars = schemaExt['scalars'];
    if (isRecord(extScalars)) {
      for (const [name, value] of Object.entries(extScalars)) {
        const parsed = parseScalarOptionsRecord(value);
        if (parsed !== undefined) {
          scalars[name] = parsed;
        }
      }
    }
  }

  for (const [name, type] of Object.entries(schema.getTypeMap())) {
    if (name.startsWith('__')) {
      continue;
    }
    if ((isObjectType(type) || isInterfaceType(type)) && types[name] === undefined) {
      const parsed = isRecord(type.extensions)
        ? parseTypeOptionsRecord(type.extensions['flamme'])
        : undefined;
      if (parsed !== undefined) {
        types[name] = parsed;
      }
    } else if (isScalarType(type) && scalars[name] === undefined) {
      const parsed = isRecord(type.extensions)
        ? parseScalarOptionsRecord(type.extensions['flamme'])
        : undefined;
      if (parsed !== undefined) {
        scalars[name] = parsed;
      }
    }
  }

  return { types, scalars };
}

/**
 * Prints a deterministic SDL string from a Pothos `GraphQLSchema`, preserving `@key(fields: [...])`
 * directives that `graphql`'s `printSchema()` otherwise drops.
 */
export function printFlammeSchema(
  schema: GraphQLSchema,
  options: PrintFlammeSchemaOptions = {},
): string {
  const sort = options.sort ?? true;
  const includeKeyDirective = options.includeKeyDirective ?? true;
  const prepared = sort ? lexicographicSortSchema(schema) : schema;
  const baseSdl = printSchema(prepared);

  const keyMap = new Map<string, readonly string[]>();
  for (const [name, type] of Object.entries(prepared.getTypeMap())) {
    if (name.startsWith('__')) {
      continue;
    }
    if (!isObjectType(type) && !isInterfaceType(type)) {
      continue;
    }
    const keys = extractKeysFromType(type);
    if (keys !== undefined && keys.length > 0) {
      keyMap.set(name, keys);
    }
  }

  let sdl = baseSdl;
  if (keyMap.size > 0) {
    sdl = baseSdl.replace(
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
    if (includeKeyDirective && !/^\s*directive\s+@key\b/mu.test(sdl)) {
      sdl = `${KEY_DIRECTIVE_DECLARATION}\n\n${sdl}`;
    }
  }

  return sdl.endsWith('\n') ? sdl : `${sdl}\n`;
}

/**
 * Synchronously writes deterministic SDL from `schema` to `filePath` using atomic temp-file rename,
 * skipping disk writes when the file already matches the new SDL's SHA-256 hash.
 */
export function writeFlammeSchemaSync(
  schema: GraphQLSchema,
  filePath: string,
  options: WriteFlammeSchemaOptions = {},
): WriteFlammeSchemaResult {
  const absPath = resolve(filePath);
  const sdl = printFlammeSchema(schema, options);
  const hash = sha256Hex(sdl);
  let previous: string | null = null;
  if (existsSync(absPath)) {
    previous = readFileSync(absPath, 'utf8');
  }
  const changed = previous === null || sha256Hex(previous) !== hash;
  if (!changed || options.check === true) {
    return { path: absPath, written: false, changed, hash, sdl };
  }
  const parent = dirname(absPath);
  mkdirSync(parent, { recursive: true });
  const tempPath = `${absPath}.flamme-${String(process.pid)}-${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tempPath, sdl, 'utf8');
    renameSync(tempPath, absPath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      throw error;
    }
    throw error;
  }
  return { path: absPath, written: true, changed: true, hash, sdl };
}

/**
 * Asynchronously writes deterministic SDL from `schema` to `filePath` using atomic temp-file
 * rename, skipping disk writes when the file already matches the new SDL's SHA-256 hash.
 */
export async function writeFlammeSchema(
  schema: GraphQLSchema,
  filePath: string,
  options: WriteFlammeSchemaOptions = {},
): Promise<WriteFlammeSchemaResult> {
  const absPath = resolve(filePath);
  const sdl = printFlammeSchema(schema, options);
  const hash = sha256Hex(sdl);
  let previous: string | null = null;
  try {
    previous = await readFile(absPath, 'utf8');
  } catch {
    previous = null;
  }
  const isAborted = (): boolean => options.signal?.aborted === true;
  const changed = previous === null || sha256Hex(previous) !== hash;
  if (!changed || options.check === true || isAborted()) {
    return { path: absPath, written: false, changed, hash, sdl };
  }
  const parent = dirname(absPath);
  await mkdir(parent, { recursive: true });
  if (isAborted()) {
    return { path: absPath, written: false, changed, hash, sdl };
  }
  const tempPath = `${absPath}.flamme-${String(process.pid)}-${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tempPath, sdl, 'utf8');
    if (isAborted()) {
      await unlink(tempPath);
      return { path: absPath, written: false, changed, hash, sdl };
    }
    await rename(tempPath, absPath);
  } catch (error) {
    try {
      await unlink(tempPath);
    } catch {
      throw error;
    }
    throw error;
  }
  return { path: absPath, written: true, changed: true, hash, sdl };
}
