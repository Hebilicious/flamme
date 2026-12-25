/**
 * Schema-to-schema impact analysis (`flamme impact` and `flamme mcp`).
 *
 * Compares the workspace's current schema against a proposed next schema (SDL file,
 * introspection JSON, inline SDL, or GraphQL URL) and optional deployed `persisted.json`
 * manifests, delegating AST diffing, baseline usage tracking, and plain GraphQL
 * validation to the Rust compiler (`crates/flamme-core/src/impact.rs`).
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

import { ConfigError, isMultiClient, type ResolvedConfig } from './config.js';
import type { ArtifactKind } from './contract.js';
import {
  ManifestError,
  SchemaError,
  errorMessage,
  sortDiagnostics,
  type Diagnostic,
} from './diagnostics.js';
import { loadNativeModule, missingCompilerMessage } from './native.js';
import { toPosix } from './offsets.js';
import { nativeConfig } from './rust-backend.js';
import { readSchemaSourceForCompiler } from './schema.js';

/** Classified severity of one schema change. */
export type ImpactSeverity = 'breaking' | 'risk' | 'deprecated' | 'safe';

/** Minimum severity threshold that causes `analyzeSchemaImpact` to report `ok: false`. */
export type ImpactFailOn = 'breaking' | 'risk' | 'deprecated' | 'none';

/** One authored source site affected by a schema change. */
export interface AffectedSourceSite {
  readonly document: string;
  readonly kind: ArtifactKind;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly operations: readonly string[];
  readonly errors: readonly string[];
}

/** One deployed manifest operation affected by a schema change. */
export interface AffectedDeployedOperation {
  readonly manifest: string;
  readonly operation: string;
  readonly id?: string;
  readonly deployedOnly: boolean;
  readonly errors: readonly string[];
}

/** One schema change with its affected workspace source sites and deployed operations. */
export interface ImpactChange {
  readonly severity: ImpactSeverity;
  readonly kind: string;
  readonly coordinate: string;
  readonly message: string;
  readonly affectedSource: readonly AffectedSourceSite[];
  readonly affectedDeployed: readonly AffectedDeployedOperation[];
}

/** Aggregate counts for one schema impact run. */
export interface ImpactSummary {
  readonly breaking: number;
  readonly risk: number;
  readonly deprecated: number;
  readonly safe: number;
  readonly sourceDocuments: number;
  readonly deployedOperations: number;
  readonly deployedOnlyOperations: number;
}

/** Options accepted by {@link analyzeSchemaImpact}. */
export interface SchemaImpactOptions {
  /** Proposed next schema: SDL file path, introspection JSON path, inline SDL, or HTTP(S) URL. */
  readonly nextSchema: string;
  /** Optional deployed `persisted.json` manifest paths to validate with plain GraphQL rules. */
  readonly manifests?: readonly string[] | undefined;
  /** Threshold at or above which `ok` becomes `false`. Defaults to `'breaking'`. */
  readonly failOn?: ImpactFailOn | undefined;
  /** Explicit client label when already scoped to one client. */
  readonly client?: string | undefined;
  /** Working directory for resolving relative `nextSchema` and `manifests` paths. */
  readonly cwd?: string | undefined;
}

/** Result returned by {@link analyzeSchemaImpact}. */
export interface SchemaImpactReport {
  readonly ok: boolean;
  readonly failOn: ImpactFailOn;
  readonly client?: string;
  readonly summary: ImpactSummary;
  readonly changes: readonly ImpactChange[];
  readonly diagnostics: readonly Diagnostic[];
}

interface NativeImpactResponse extends SchemaImpactReport {
  readonly manifestError?: string;
}

/** True when `nextUrl` shares the exact HTTP(S) origin of `configuredUrl`. */
function sameOrigin(nextUrl: string, configuredUrl: string | undefined): boolean {
  if (configuredUrl === undefined) {
    return false;
  }
  try {
    return new URL(nextUrl).origin === new URL(configuredUrl).origin;
  } catch {
    return false;
  }
}

/** Loads the proposed next schema from a URL, SDL/introspection file path, or inline SDL. */
async function readNextSchemaSource(
  config: ResolvedConfig,
  nextSchema: string,
  baseDir: string,
): Promise<{ readonly sdl: string; readonly file: string }> {
  if (/^https?:\/\//i.test(nextSchema)) {
    const reuseHeaders = config.headers !== undefined && sameOrigin(nextSchema, config.url);
    return readSchemaSourceForCompiler({
      projectDir: baseDir,
      url: nextSchema,
      ...(reuseHeaders ? { headers: config.headers } : {}),
    });
  }
  return readSchemaSourceForCompiler({
    projectDir: baseDir,
    schema: nextSchema,
  });
}

/** Reads every supplied `persisted.json` manifest path into UTF-8 payloads. */
async function readManifestInputs(
  paths: readonly string[],
  baseDir: string,
): Promise<readonly { readonly path: string; readonly contents: string }[]> {
  return Promise.all(
    paths.map(async (manifestPath) => {
      const absolute = isAbsolute(manifestPath) ? manifestPath : resolve(baseDir, manifestPath);
      try {
        const contents = await readFile(absolute, 'utf8');
        return { path: toPosix(manifestPath), contents };
      } catch (error) {
        throw new ManifestError(
          `Cannot read manifest "${toPosix(manifestPath)}": ${errorMessage(error)}`,
        );
      }
    }),
  );
}

/**
 * Compares the workspace's current schema against a proposed next schema and optional
 * deployed `persisted.json` manifests without writing generated files.
 */
export async function analyzeSchemaImpact(
  config: ResolvedConfig,
  options: SchemaImpactOptions,
): Promise<SchemaImpactReport> {
  if (isMultiClient(config)) {
    throw new ConfigError(
      'FLM2001',
      'Schema impact analysis requires --client <name> in a multi-client project so the proposed schema targets one endpoint.',
    );
  }
  const native = loadNativeModule();
  if (native === undefined || typeof native.analyzeImpact !== 'function') {
    throw new SchemaError(missingCompilerMessage());
  }
  const baseDir = options.cwd ?? config.projectDir;
  const [currentSchema, nextSchema, manifests] = await Promise.all([
    readSchemaSourceForCompiler(config),
    readNextSchemaSource(config, options.nextSchema, baseDir),
    readManifestInputs(options.manifests ?? [], baseDir),
  ]);
  const request = {
    config: nativeConfig(config),
    currentSchema: { sdl: currentSchema.sdl, file: currentSchema.file },
    nextSchema: { sdl: nextSchema.sdl, file: nextSchema.file },
    manifests,
    failOn: options.failOn ?? 'breaking',
    ...(options.client === undefined ? {} : { client: options.client }),
  };
  const response: NativeImpactResponse = JSON.parse(native.analyzeImpact(JSON.stringify(request)));
  if (response.manifestError !== undefined) {
    throw new ManifestError(response.manifestError);
  }
  return {
    ok: response.ok,
    failOn: response.failOn,
    ...(response.client === undefined ? {} : { client: response.client }),
    summary: response.summary,
    changes: response.changes,
    diagnostics: sortDiagnostics(response.diagnostics),
  };
}
