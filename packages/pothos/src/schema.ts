/**
 * Deterministic `@key`-preserving SDL printing, hash-gated atomic schema writing, and
 * `FlammeConfig` extraction for Pothos `GraphQLSchema` instances.
 */

import { createHash, randomBytes } from 'node:crypto';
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

/**
 * Extracts `types` (`keys`, `merge`, `resolveQuery`) and `scalars` metadata registered with
 * `FlammePlugin` from a built `GraphQLSchema` for direct use in `flamme.config.ts`.
 */
export function extractFlammeConfig(schema: GraphQLSchema): ExtractedFlammeConfig {
  const types: Record<string, FlammeTypeOptions> = {};
  const scalars: Record<string, FlammeScalarOptions> = {};

  for (const [name, type] of Object.entries(schema.getTypeMap())) {
    if (name.startsWith('__') || !isRecord(type.extensions)) {
      continue;
    }
    if (isObjectType(type) || isInterfaceType(type)) {
      const parsed = parseTypeOptionsRecord(type.extensions['flamme']);
      if (parsed !== undefined) {
        types[name] = parsed;
      }
    } else if (isScalarType(type)) {
      const parsed = parseScalarOptionsRecord(type.extensions['flamme']);
      if (parsed !== undefined) {
        scalars[name] = parsed;
      }
    }
  }

  return { types, scalars };
}

/**
 * Prints a deterministic lexicographically sorted SDL string from a Pothos `GraphQLSchema`,
 * preserving `@key(fields: [...])` directives that `graphql`'s `printSchema()` otherwise drops.
 */
export function printFlammeSchema(schema: GraphQLSchema): string {
  const prepared = lexicographicSortSchema(schema);
  const baseSdl = printSchema(prepared);

  const keyMap = new Map<string, readonly string[]>();
  for (const [name, type] of Object.entries(prepared.getTypeMap())) {
    if (name.startsWith('__') || (!isObjectType(type) && !isInterfaceType(type))) {
      continue;
    }
    const parsed = isRecord(type.extensions)
      ? parseTypeOptionsRecord(type.extensions['flamme'])
      : undefined;
    const keys = parsed?.keys?.filter((entry) => entry !== '__typename');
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
    if (!/^\s*directive\s+@key\b/mu.test(sdl)) {
      sdl = `${KEY_DIRECTIVE_DECLARATION}\n\n${sdl}`;
    }
  }

  return sdl.endsWith('\n') ? sdl : `${sdl}\n`;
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
  const sdl = printFlammeSchema(schema);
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
