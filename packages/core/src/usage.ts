/**
 * Schema-coordinate usage index (`flamme usage` and `flamme mcp`).
 *
 * Delegates all GraphQL AST indexing and Query root overlap analysis to the Rust
 * compiler (`crates/flamme-core/src/usage.rs`), keeping CLI, MCP, impact analysis,
 * and `flamme-lsp` on one shared index.
 */

import { clientOwnershipDiagnostics, documentCandidatesOf } from './clients.js';
import {
  clientConfig,
  clientsOf,
  formatSchemaPath,
  isMultiClient,
  type ResolvedConfig,
} from './config.js';
import type { ArtifactKind } from './contract.js';
import {
  SchemaError,
  createDiagnostic,
  errorMessage,
  sortDiagnostics,
  type Diagnostic,
} from './diagnostics.js';
import { loadNativeModule, missingCompilerMessage } from './native.js';
import { nativeConfig } from './rust-backend.js';
import { readSchemaSourceForCompiler } from './schema.js';

const UNUSED_COORDINATES_NOTE =
  'Unselected by analyzed documents; not globally safe to delete (external clients or dynamic inputs may still use these coordinates).';

/** Schema parent type kind reported by `analyzeSchemaUsage`. */
export type UsageTypeKind = 'object' | 'interface' | 'union' | 'enum' | 'input';

/** Member kind of one schema coordinate entry. */
export type UsageMemberKind = 'field' | 'inputField' | 'enumValue' | 'unionMember';

/** Whether a same-client Query root overlap is exact or conditional on runtime variables. */
export type OverlapEquality = 'exact' | 'conditional';

/** One direct authored reference site for a schema coordinate. */
export interface UsageSite {
  readonly document: string;
  readonly kind: ArtifactKind;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly alias?: string;
  readonly operations: readonly string[];
}

/** Usage record for one schema coordinate (`Type.field`, `Enum.VALUE`, `Input.field`, `Union.Member`). */
export interface UsageEntry {
  readonly coordinate: string;
  readonly parentType: string;
  readonly parentKind: UsageTypeKind;
  readonly name: string;
  readonly memberKind: UsageMemberKind;
  readonly type: string;
  readonly deprecated: boolean;
  readonly deprecationReason?: string;
  readonly used: boolean;
  readonly aliases: readonly string[];
  readonly operations: readonly string[];
  readonly sites: readonly UsageSite[];
  readonly client?: string;
}

/** One Query root selection participating in a same-client root-field overlap. */
export interface RootFieldSelectionSite {
  readonly operation: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly alias?: string;
  readonly args: string;
  readonly hasVariables: boolean;
}

/** Non-failing same-client Query root-field overlap. */
export interface RootFieldOverlap {
  readonly field: string;
  readonly equality: OverlapEquality;
  readonly canonicalArgs: string;
  readonly operations: readonly RootFieldSelectionSite[];
  readonly client?: string;
}

/** Options accepted by {@link analyzeSchemaUsage}. */
export interface SchemaUsageOptions {
  /** Optional type name (`Species`) or coordinate (`Species.name`) filter. */
  readonly type?: string | undefined;
  /** When `true`, return only coordinates with zero authored references. */
  readonly unused?: boolean | undefined;
  /** When `true`, include non-failing same-client Query root-field overlaps. */
  readonly overlaps?: boolean | undefined;
  /** Explicit client label when already scoped to one client. */
  readonly client?: string | undefined;
}

/** Result returned by {@link analyzeSchemaUsage}. */
export interface SchemaUsageReport {
  readonly client?: string;
  readonly clients?: readonly string[];
  readonly documents: number;
  readonly unusedOnly: boolean;
  readonly unusedNote?: string;
  readonly entries: readonly UsageEntry[];
  readonly overlaps?: readonly RootFieldOverlap[];
  readonly diagnostics: readonly Diagnostic[];
  readonly typeFilterMatched: boolean;
  readonly availableTypes: readonly string[];
}

interface NativeUsageResponse {
  readonly client?: string;
  readonly documents: number;
  readonly entries: readonly UsageEntry[];
  readonly overlaps?: readonly RootFieldOverlap[];
  readonly diagnostics: readonly Diagnostic[];
  readonly typeFilterMatched: boolean;
  readonly availableTypes: readonly string[];
}

/** Runs the Rust usage analyzer for one resolved client config. */
async function analyzeClientUsage(
  config: ResolvedConfig,
  options: SchemaUsageOptions,
  clientName: string | undefined,
): Promise<NativeUsageResponse> {
  const native = loadNativeModule();
  if (native === undefined || typeof native.analyzeUsage !== 'function') {
    throw new SchemaError(missingCompilerMessage());
  }
  let schema: { readonly sdl: string; readonly file: string };
  try {
    schema = await readSchemaSourceForCompiler(config);
  } catch (error) {
    return {
      ...(clientName === undefined ? {} : { client: clientName }),
      documents: 0,
      entries: [],
      ...(options.overlaps === true ? { overlaps: [] } : {}),
      diagnostics: [
        createDiagnostic({
          code: 'FLM2002',
          severity: 'error',
          message: errorMessage(error),
          location: {
            file: formatSchemaPath(config.schemaPath) ?? '<schema>',
            line: 1,
            column: 1,
            length: 1,
          },
        }),
      ],
      typeFilterMatched: true,
      availableTypes: [],
    };
  }
  const request = {
    config: nativeConfig(config),
    schema: { sdl: schema.sdl, file: schema.file },
    ...(options.type === undefined ? {} : { typeFilter: options.type }),
    unusedOnly: options.unused === true,
    includeOverlaps: options.overlaps === true,
    ...(clientName === undefined ? {} : { client: clientName }),
  };
  const response: NativeUsageResponse = JSON.parse(native.analyzeUsage(JSON.stringify(request)));
  return response;
}

/**
 * Analyzes authored GraphQL usage of every schema coordinate across a single-client
 * or multi-client project without writing generated files.
 */
export async function analyzeSchemaUsage(
  config: ResolvedConfig,
  options: SchemaUsageOptions = {},
): Promise<SchemaUsageReport> {
  const unusedOnly = options.unused === true;
  const includeOverlaps = options.overlaps === true;

  if (!isMultiClient(config)) {
    const response = await analyzeClientUsage(config, options, options.client);
    return {
      ...(options.client === undefined ? {} : { client: options.client }),
      documents: response.documents,
      unusedOnly,
      ...(unusedOnly ? { unusedNote: UNUSED_COORDINATES_NOTE } : {}),
      entries: response.entries,
      ...(includeOverlaps ? { overlaps: response.overlaps ?? [] } : {}),
      diagnostics: sortDiagnostics(response.diagnostics),
      typeFilterMatched: response.typeFilterMatched,
      availableTypes: response.availableTypes,
    };
  }

  const declaredClients = clientsOf(config);
  const clientNames = declaredClients.map((entry) => entry.name);
  const responses = await Promise.all(
    declaredClients.map((client) =>
      analyzeClientUsage(clientConfig(config, client.name), options, client.name),
    ),
  );
  const entries: UsageEntry[] = [];
  const overlaps: RootFieldOverlap[] = [];
  const diagnostics: Diagnostic[] = [];
  const availableTypeSet = new Set<string>();
  const siteFiles = new Set<string>();
  let documents = 0;
  let typeFilterMatched = options.type === undefined;

  for (const response of responses) {
    documents += response.documents;
    entries.push(...response.entries);
    for (const entry of response.entries) {
      for (const site of entry.sites) {
        siteFiles.add(site.file);
      }
    }
    if (includeOverlaps && response.overlaps !== undefined) {
      overlaps.push(...response.overlaps);
    }
    diagnostics.push(...response.diagnostics);
    if (response.typeFilterMatched) {
      typeFilterMatched = true;
    }
    for (const typeName of response.availableTypes) {
      availableTypeSet.add(typeName);
    }
  }

  const candidates = await documentCandidatesOf(config, [...siteFiles]);
  diagnostics.push(...clientOwnershipDiagnostics(config, candidates));

  return {
    clients: clientNames,
    documents,
    unusedOnly,
    ...(unusedOnly ? { unusedNote: UNUSED_COORDINATES_NOTE } : {}),
    entries,
    ...(includeOverlaps ? { overlaps } : {}),
    diagnostics: sortDiagnostics(diagnostics),
    typeFilterMatched,
    availableTypes: [...availableTypeSet].toSorted(),
  };
}
