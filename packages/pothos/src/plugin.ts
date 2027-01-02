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
  type GraphQLSchema,
} from 'graphql';

import type { FlammeResolveQueryConfig, FlammeScalarOptions, FlammeTypeOptions } from './types.js';

declare global {
  export namespace PothosSchemaTypes {
    interface Plugins<Types extends SchemaTypes> {
      flamme: PothosFlammePlugin<Types>;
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

function parseResolveQuery(value: unknown): string | FlammeResolveQueryConfig | undefined {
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
  return {
    field: value['field'],
    ...(typeof value['arg'] === 'string' ? { arg: value['arg'] } : {}),
    ...(typeof value['key'] === 'string' ? { key: value['key'] } : {}),
    ...(typeof value['batchField'] === 'string' ? { batchField: value['batchField'] } : {}),
    ...(typeof value['batchArg'] === 'string' ? { batchArg: value['batchArg'] } : {}),
  };
}

/** Parses `FlammeTypeOptions` from Pothos options or `type.extensions.flamme`. */
export function parseTypeOptionsRecord(
  value: unknown,
  validateTypeName?: string,
): FlammeTypeOptions | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const rawKeys = value['keys'];
  let keys: string[] | undefined;
  if (Array.isArray(rawKeys)) {
    keys = [];
    for (const key of rawKeys) {
      if (typeof key !== 'string' || key.trim().length === 0) {
        if (validateTypeName !== undefined) {
          throw new PothosSchemaError(
            `Flamme keys on type "${validateTypeName}" must be non-empty field names.`,
          );
        }
        continue;
      }
      keys.push(key);
    }
  }
  const merge = typeof value['merge'] === 'boolean' ? value['merge'] : undefined;
  if (validateTypeName !== undefined && merge === true && keys !== undefined && keys.length > 0) {
    throw new PothosSchemaError(
      `Type "${validateTypeName}" cannot set both flamme.keys and flamme.merge: true.`,
    );
  }
  const resolveQuery = parseResolveQuery(value['resolveQuery']);
  if (
    (keys === undefined || keys.length === 0) &&
    merge === undefined &&
    resolveQuery === undefined
  ) {
    return undefined;
  }
  return {
    ...(keys !== undefined && keys.length > 0 ? { keys } : {}),
    ...(merge !== undefined ? { merge } : {}),
    ...(resolveQuery !== undefined ? { resolveQuery } : {}),
  };
}

/** Parses `FlammeScalarOptions` from Pothos options or `type.extensions.flamme`. */
export function parseScalarOptionsRecord(
  value: unknown,
  validateScalarName?: string,
): FlammeScalarOptions | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const type = value['type'];
  if (typeof type !== 'string' || type.trim().length === 0) {
    if (validateScalarName !== undefined) {
      throw new PothosSchemaError(
        `Flamme scalar "${validateScalarName}" must declare a non-empty TypeScript "type".`,
      );
    }
    return undefined;
  }
  return {
    type,
    ...(typeof value['module'] === 'string' ? { module: value['module'] } : {}),
    ...(typeof value['default'] === 'boolean' ? { default: value['default'] } : {}),
  };
}

/** Pothos plugin collecting and validating Flamme metadata during `builder.toSchema()`. */
export class PothosFlammePlugin<Types extends SchemaTypes> extends BasePlugin<Types> {
  override onTypeConfig(typeConfig: PothosTypeConfig): PothosTypeConfig {
    const rawFlamme = isRecord(typeConfig.pothosOptions)
      ? typeConfig.pothosOptions['flamme']
      : undefined;
    if (rawFlamme === undefined) {
      return typeConfig;
    }
    const normalized =
      typeConfig.graphqlKind === 'Object' || typeConfig.graphqlKind === 'Interface'
        ? parseTypeOptionsRecord(rawFlamme, typeConfig.name)
        : typeConfig.graphqlKind === 'Scalar'
          ? parseScalarOptionsRecord(rawFlamme, typeConfig.name)
          : undefined;
    if (normalized === undefined) {
      return typeConfig;
    }
    return {
      ...typeConfig,
      extensions: {
        ...typeConfig.extensions,
        flamme: normalized,
      },
    };
  }

  override afterBuild(schema: GraphQLSchema): GraphQLSchema {
    const queryFields = schema.getQueryType()?.getFields();

    for (const [name, type] of Object.entries(schema.getTypeMap())) {
      if (name.startsWith('__') || (!isObjectType(type) && !isInterfaceType(type))) {
        continue;
      }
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
        if (
          typeof meta.resolveQuery !== 'string' &&
          meta.resolveQuery.batchField !== undefined &&
          queryFields[meta.resolveQuery.batchField] === undefined
        ) {
          throw new PothosSchemaError(
            `Flamme resolveQuery.batchField "${meta.resolveQuery.batchField}" on type "${name}" does not exist on Query.`,
          );
        }
      }
    }

    return schema;
  }
}

SchemaBuilder.registerPlugin(pluginName, PothosFlammePlugin);
