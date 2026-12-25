/**
 * Deterministic Rust IR test fixture generator (`flamme fixture` and `flamme mcp`).
 *
 * Delegates compilation and selection-tree materialization to the Rust compiler
 * (`crates/flamme-core/src/fixture.rs`), producing JSON payloads that satisfy
 * `@flamme-graphql/runtime/testing` (`createMockClient` and `mockFragment`) unedited.
 */

import { clientConfig, clientsOf, isMultiClient, type ResolvedConfig } from './config.js';
import type { ArtifactKind } from './contract.js';
import {
  SchemaError,
  createDiagnostic,
  errorMessage,
  sortDiagnostics,
  type Diagnostic,
} from './diagnostics.js';
import { compareNames } from './naming.js';
import { loadNativeModule, missingCompilerMessage } from './native.js';
import { nativeConfig } from './rust-backend.js';
import { readSchemaSourceForCompiler } from './schema.js';

/** Metadata for one custom scalar materialized in a generated fixture. */
export interface CustomScalarFixture {
  readonly name: string;
  readonly tsType?: string;
  readonly example: unknown;
}

/** Detail returned when `--type` does not match any valid concrete type for the target document. */
export interface InvalidTypeDetail {
  readonly requested: string;
  readonly abstractType: string;
  readonly possibleTypes: readonly string[];
}

/** Deterministic fixture generated for one compiled operation or fragment. */
export interface DocumentFixture {
  readonly name: string;
  readonly kind: ArtifactKind;
  readonly rootType: string;
  readonly seed: number;
  readonly data: Record<string, unknown>;
  readonly variables?: Record<string, unknown>;
  readonly customScalars: readonly CustomScalarFixture[];
  readonly selectedTypes: Readonly<Record<string, string>>;
}

/** Options accepted by {@link generateDocumentFixture}. */
export interface DocumentFixtureOptions {
  /** When `true`, resolve only fragment definitions matching `name`. */
  readonly fragment?: boolean | undefined;
  /** Optional concrete object type override for abstract union/interface selections. */
  readonly type?: string | undefined;
  /** Deterministic PRNG seed (non-negative integer, defaults to `1`). */
  readonly seed?: number | undefined;
  /** Explicit client label when already scoped to one client. */
  readonly client?: string | undefined;
}

/** Result returned by {@link generateDocumentFixture}. */
export interface DocumentFixtureResult {
  readonly fixture?: DocumentFixture;
  readonly available: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
  readonly invalidType?: InvalidTypeDetail;
  readonly client?: string;
}

interface NativeFixtureResponse {
  readonly fixture?: DocumentFixture;
  readonly available: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
  readonly invalidType?: InvalidTypeDetail;
  readonly client?: string;
}

async function generateClientFixture(
  config: ResolvedConfig,
  name: string,
  options: DocumentFixtureOptions,
  clientName: string | undefined,
): Promise<NativeFixtureResponse> {
  const native = loadNativeModule();
  if (native === undefined || typeof native.generateFixture !== 'function') {
    throw new SchemaError(missingCompilerMessage());
  }
  let schema: { readonly sdl: string; readonly file: string };
  try {
    schema = await readSchemaSourceForCompiler(config);
  } catch (error) {
    return {
      ...(clientName === undefined ? {} : { client: clientName }),
      available: [],
      diagnostics: [
        createDiagnostic({
          code: 'FLM2002',
          severity: 'error',
          message: errorMessage(error),
          location: { file: config.schemaPath ?? '<schema>', line: 1, column: 1, length: 1 },
        }),
      ],
    };
  }
  const request = {
    config: nativeConfig(config),
    schema: { sdl: schema.sdl, file: schema.file },
    name,
    fragment: options.fragment === true,
    ...(options.type === undefined ? {} : { typeName: options.type }),
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(clientName === undefined ? {} : { client: clientName }),
  };
  const response: NativeFixtureResponse = JSON.parse(
    native.generateFixture(JSON.stringify(request)),
  );
  return response;
}

/**
 * Generates a deterministic JSON test fixture for one compiled operation or fragment without
 * writing generated files.
 */
export async function generateDocumentFixture(
  config: ResolvedConfig,
  name: string,
  options: DocumentFixtureOptions = {},
): Promise<DocumentFixtureResult> {
  if (!isMultiClient(config)) {
    const response = await generateClientFixture(config, name, options, options.client);
    return {
      ...(response.fixture === undefined ? {} : { fixture: response.fixture }),
      available: response.available,
      diagnostics: sortDiagnostics(response.diagnostics),
      ...(response.invalidType === undefined ? {} : { invalidType: response.invalidType }),
      ...(options.client === undefined ? {} : { client: options.client }),
    };
  }

  const declaredClients = clientsOf(config);
  const responses = await Promise.all(
    declaredClients.map((client) =>
      generateClientFixture(clientConfig(config, client.name), name, options, client.name),
    ),
  );
  const diagnostics: Diagnostic[] = [];
  const availableSet = new Set<string>();
  let matched: NativeFixtureResponse | undefined;
  let invalidTypeMatch: NativeFixtureResponse | undefined;

  for (const response of responses) {
    diagnostics.push(...response.diagnostics);
    for (const entry of response.available) {
      availableSet.add(entry);
    }
    if (matched === undefined && response.fixture !== undefined) {
      matched = response;
    }
    if (invalidTypeMatch === undefined && response.invalidType !== undefined) {
      invalidTypeMatch = response;
    }
  }

  const chosen = matched ?? invalidTypeMatch;
  return {
    ...(chosen?.fixture === undefined ? {} : { fixture: chosen.fixture }),
    available: [...availableSet].toSorted(compareNames),
    diagnostics: sortDiagnostics(diagnostics),
    ...(chosen?.invalidType === undefined ? {} : { invalidType: chosen.invalidType }),
    ...(chosen?.client === undefined ? {} : { client: chosen.client }),
  };
}
