/**
 * Pothos plugin registering `flamme` metadata on object, interface, and scalar definitions and
 * validating key fields and `resolveQuery` targets when `builder.toSchema()` runs.
 */

import SchemaBuilder, {
  BasePlugin,
  PothosSchemaError,
  type InterfaceParam,
  type PothosTypeConfig,
  type SchemaTypes,
} from '@pothos/core';
import {
  getNamedType,
  isInterfaceType,
  isLeafType,
  isObjectType,
  isScalarType,
  type GraphQLSchema,
} from 'graphql';

import type {
  FlammePluginOptions,
  FlammeResolveQueryConfig,
  FlammeScalarOptions,
  FlammeSchemaMetadata,
  FlammeTypeOptions,
} from './types.js';

declare global {
  export namespace PothosSchemaTypes {
    interface Plugins<Types extends SchemaTypes> {
      flamme: PothosFlammePlugin<Types>;
    }

    interface SchemaBuilderOptions<Types extends SchemaTypes> {
      flamme?: FlammePluginOptions;
    }

    interface ObjectTypeOptions<Types extends SchemaTypes = SchemaTypes, Shape = unknown> {
      flamme?: FlammeTypeOptions;
    }

    interface InterfaceTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      Shape = unknown,
      Interfaces extends InterfaceParam<Types>[] = InterfaceParam<Types>[],
      ResolveType = unknown,
    > {
      flamme?: FlammeTypeOptions;
    }

    interface ScalarTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      ScalarInputShape = unknown,
      ScalarOutputShape = unknown,
    > {
      flamme?: FlammeScalarOptions;
    }
  }
}

/** Registered Pothos plugin name (`plugins: [FlammePlugin]`). */
export const pluginName = 'flamme' as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses and validates a `resolveQuery` metadata value from Pothos options or schema extensions. */
export function parseResolveQuery(value: unknown): string | FlammeResolveQueryConfig | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  if (
    !isRecord(value) ||
    typeof value['field'] !== 'string' ||
    value['field'].trim().length === 0
  ) {
    return undefined;
  }
  const arg = typeof value['arg'] === 'string' ? value['arg'] : undefined;
  const key = typeof value['key'] === 'string' ? value['key'] : undefined;
  const batchField = typeof value['batchField'] === 'string' ? value['batchField'] : undefined;
  const batchArg = typeof value['batchArg'] === 'string' ? value['batchArg'] : undefined;
  return {
    field: value['field'],
    ...(arg !== undefined ? { arg } : {}),
    ...(key !== undefined ? { key } : {}),
    ...(batchField !== undefined ? { batchField } : {}),
    ...(batchArg !== undefined ? { batchArg } : {}),
  };
}

/** Parses a `FlammeTypeOptions` payload from Pothos options or schema extensions. */
export function parseTypeOptionsRecord(value: unknown): FlammeTypeOptions | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const keys = Array.isArray(value['keys'])
    ? value['keys'].filter((entry): entry is string => typeof entry === 'string')
    : undefined;
  const merge = typeof value['merge'] === 'boolean' ? value['merge'] : undefined;
  const resolveQuery = parseResolveQuery(value['resolveQuery']);
  if (keys === undefined && merge === undefined && resolveQuery === undefined) {
    return undefined;
  }
  return {
    ...(keys !== undefined && keys.length > 0 ? { keys } : {}),
    ...(merge !== undefined ? { merge } : {}),
    ...(resolveQuery !== undefined ? { resolveQuery } : {}),
  };
}

/** Parses a `FlammeScalarOptions` payload from Pothos options or schema extensions. */
export function parseScalarOptionsRecord(value: unknown): FlammeScalarOptions | undefined {
  if (!isRecord(value) || typeof value['type'] !== 'string') {
    return undefined;
  }
  return {
    type: value['type'],
    ...(typeof value['module'] === 'string' ? { module: value['module'] } : {}),
    ...(typeof value['default'] === 'boolean' ? { default: value['default'] } : {}),
  };
}

function normalizeTypeOptions(typeName: string, raw: unknown): FlammeTypeOptions | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const rawKeys = raw['keys'];
  let keys: string[] | undefined;
  if (Array.isArray(rawKeys)) {
    keys = [];
    for (const key of rawKeys) {
      if (typeof key !== 'string' || key.trim().length === 0) {
        throw new PothosSchemaError(
          `Flamme keys on type "${typeName}" must be non-empty field names.`,
        );
      }
      keys.push(key);
    }
  }
  const merge = typeof raw['merge'] === 'boolean' ? raw['merge'] : undefined;
  if (merge === true && keys !== undefined && keys.length > 0) {
    throw new PothosSchemaError(
      `Type "${typeName}" cannot set both flamme.keys and flamme.merge: true.`,
    );
  }
  const resolveQuery = parseResolveQuery(raw['resolveQuery']);
  return {
    ...(keys !== undefined && keys.length > 0 ? { keys } : {}),
    ...(merge !== undefined ? { merge } : {}),
    ...(resolveQuery !== undefined ? { resolveQuery } : {}),
  };
}

function normalizeScalarOptions(scalarName: string, raw: unknown): FlammeScalarOptions | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const type = raw['type'];
  if (typeof type !== 'string' || type.trim().length === 0) {
    throw new PothosSchemaError(
      `Flamme scalar "${scalarName}" must declare a non-empty TypeScript "type".`,
    );
  }
  return {
    type,
    ...(typeof raw['module'] === 'string' ? { module: raw['module'] } : {}),
    ...(typeof raw['default'] === 'boolean' ? { default: raw['default'] } : {}),
  };
}

/** Pothos plugin collecting and validating Flamme metadata during `builder.toSchema()`. */
export class PothosFlammePlugin<Types extends SchemaTypes> extends BasePlugin<Types> {
  override onTypeConfig(typeConfig: PothosTypeConfig): PothosTypeConfig {
    if (typeConfig.graphqlKind === 'Object' || typeConfig.graphqlKind === 'Interface') {
      const rawFlamme = isRecord(typeConfig.pothosOptions)
        ? typeConfig.pothosOptions['flamme']
        : undefined;
      if (rawFlamme !== undefined) {
        const normalized = normalizeTypeOptions(typeConfig.name, rawFlamme);
        if (normalized !== undefined) {
          return {
            ...typeConfig,
            extensions: {
              ...typeConfig.extensions,
              flamme: normalized,
            },
          };
        }
      }
    }
    if (typeConfig.graphqlKind === 'Scalar') {
      const rawFlamme = isRecord(typeConfig.pothosOptions)
        ? typeConfig.pothosOptions['flamme']
        : undefined;
      if (rawFlamme !== undefined) {
        const normalized = normalizeScalarOptions(typeConfig.name, rawFlamme);
        if (normalized !== undefined) {
          return {
            ...typeConfig,
            extensions: {
              ...typeConfig.extensions,
              flamme: normalized,
            },
          };
        }
      }
    }
    return typeConfig;
  }

  override afterBuild(schema: GraphQLSchema): GraphQLSchema {
    const types: Record<string, FlammeTypeOptions> = {};
    const scalars: Record<string, FlammeScalarOptions> = {};
    const queryFields = schema.getQueryType()?.getFields();

    for (const [name, type] of Object.entries(schema.getTypeMap())) {
      if (name.startsWith('__')) {
        continue;
      }
      if (isObjectType(type) || isInterfaceType(type)) {
        const meta = isRecord(type.extensions)
          ? parseTypeOptionsRecord(type.extensions['flamme'])
          : undefined;
        if (meta === undefined) {
          continue;
        }
        const fields = type.getFields();
        if (meta.keys !== undefined) {
          for (const key of meta.keys) {
            if (key === '__typename') {
              continue;
            }
            const field = fields[key];
            if (field === undefined) {
              throw new PothosSchemaError(
                `Flamme key "${key}" on type "${name}" does not exist on that GraphQL type.`,
              );
            }
            const named = getNamedType(field.type);
            if (!isLeafType(named)) {
              throw new PothosSchemaError(
                `Flamme key "${key}" on type "${name}" must be a scalar or enum field, got "${named.name}".`,
              );
            }
          }
        }
        if (meta.resolveQuery !== undefined && queryFields !== undefined) {
          const queryFieldName =
            typeof meta.resolveQuery === 'string' ? meta.resolveQuery : meta.resolveQuery.field;
          if (queryFields[queryFieldName] === undefined) {
            throw new PothosSchemaError(
              `Flamme resolveQuery "${queryFieldName}" on type "${name}" does not exist on Query.`,
            );
          }
          if (typeof meta.resolveQuery !== 'string' && meta.resolveQuery.batchField !== undefined) {
            if (queryFields[meta.resolveQuery.batchField] === undefined) {
              throw new PothosSchemaError(
                `Flamme resolveQuery.batchField "${meta.resolveQuery.batchField}" on type "${name}" does not exist on Query.`,
              );
            }
          }
        }
        types[name] = meta;
      } else if (isScalarType(type)) {
        const meta = isRecord(type.extensions)
          ? parseScalarOptionsRecord(type.extensions['flamme'])
          : undefined;
        if (meta !== undefined) {
          scalars[name] = meta;
        }
      }
    }

    const metadata: FlammeSchemaMetadata = { types, scalars };
    schema.extensions = {
      ...schema.extensions,
      flamme: metadata,
    };
    return schema;
  }
}

SchemaBuilder.registerPlugin(pluginName, PothosFlammePlugin);
