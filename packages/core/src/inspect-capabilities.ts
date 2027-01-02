/**
 * On-demand runtime capability attribution (`flamme inspect --capabilities`, `FLM-319`).
 *
 * Combines compiled IR inspection with {@link scanProjectRuntimeCapabilities} so developers and
 * agents can see exactly which `FLAMME_CAP_*` subsystems are enabled vs pruned in browser
 * production builds, and which file, document, directive, or config entry triggered each one.
 */
import { relative } from 'node:path';

import {
  clientConfig,
  clientsOf,
  findConfigFile,
  isMultiClient,
  type ResolvedConfig,
} from './config.js';
import type { SubscriptionSelection } from './contract.js';
import type { Diagnostic } from './diagnostics.js';
import { compileDocuments, generate } from './generate.js';
import type { IrDocument } from './ir.js';
import { compareNames } from './naming.js';
import { toPosix } from './offsets.js';
import {
  EMPTY_PROJECT_RUNTIME_CAPABILITIES,
  RUNTIME_CAPABILITY_DEFINES,
  mergeProjectRuntimeCapabilities,
  parseRuntimeCapabilities,
  resolveEffectiveBuildCapabilities,
  scanProjectRuntimeCapabilities,
  type BuildRuntimeCapabilities,
  type CapabilityAttribution,
  type ProjectRuntimeCapabilities,
} from './runtime-capabilities.js';
import type { SchemaIndex } from './schema.js';

/** One row in the `flamme inspect --capabilities` report. */
export interface CapabilityInspectionEntry {
  readonly capability: keyof BuildRuntimeCapabilities;
  readonly define: string;
  readonly enabled: boolean;
  readonly cause?: CapabilityAttribution;
}

/** Full result returned by {@link inspectRuntimeCapabilities}. */
export interface CapabilitiesInspectionReport {
  readonly usesVirtualRuntime: boolean;
  readonly virtualRuntimeFile?: string;
  readonly enabledCount: number;
  readonly prunedCount: number;
  readonly capabilities: readonly CapabilityInspectionEntry[];
  readonly diagnostics: readonly Diagnostic[];
}

function namedInputType(typeStr: string): string {
  return typeStr.replaceAll(/[[\]!]/gu, '');
}

function configFileLabel(config: ResolvedConfig): string {
  const found = findConfigFile(config.projectDir);
  if (found === undefined) {
    return 'flamme.config.ts';
  }
  const rel = toPosix(relative(config.projectDir, found));
  return rel.length > 0 ? rel : 'flamme.config.ts';
}

function recordCause(
  causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>,
  key: keyof BuildRuntimeCapabilities,
  attribution: CapabilityAttribution,
): void {
  if (causes[key] === undefined) {
    causes[key] = attribution;
  }
}

function hasRefetchableDirective(doc: IrDocument): boolean {
  for (const def of doc.ast.definitions) {
    if (def.kind === 'FragmentDefinition' && def.directives !== undefined) {
      if (def.directives.some((dir) => dir.name.value === 'refetchable')) {
        return true;
      }
    }
  }
  return false;
}

function scanSelectionAttributions(
  selection: SubscriptionSelection,
  schema: SchemaIndex,
  file: string,
  document: string,
  causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>,
): void {
  if (selection.abstractFields !== undefined && Object.keys(selection.abstractFields).length > 0) {
    recordCause(causes, 'abstract', {
      source: 'compiler',
      file,
      document,
      reason: 'abstract selection (interface/union)',
    });
    for (const branch of Object.values(selection.abstractFields)) {
      scanSelectionAttributions(branch, schema, file, document, causes);
    }
  }
  if (
    selection.fragmentAliases !== undefined &&
    Object.keys(selection.fragmentAliases).length > 0
  ) {
    const firstAlias = Object.keys(selection.fragmentAliases)[0]!;
    recordCause(causes, 'fragmentAliases', {
      source: 'compiler',
      file,
      document,
      reason: `@as fragment alias (${firstAlias})`,
    });
    recordCause(causes, 'fragments', {
      source: 'compiler',
      file,
      document,
      reason: `@as fragment alias (${firstAlias})`,
    });
    for (const alias of Object.values(selection.fragmentAliases)) {
      if (alias.loading === true) {
        recordCause(causes, 'loading', {
          source: 'compiler',
          file,
          document,
          reason: '@loading on fragment alias',
        });
      }
      if (alias.directives !== undefined && alias.directives.length > 0) {
        recordCause(causes, 'directives', {
          source: 'compiler',
          file,
          document,
          reason: `@${alias.directives[0]!.name} directive`,
        });
      }
    }
  }
  if (selection.fragments !== undefined) {
    for (const [name, spread] of Object.entries(selection.fragments)) {
      recordCause(causes, 'fragments', {
        source: 'compiler',
        file,
        document,
        reason: `fragment spread (...${name})`,
      });
      if (spread.loading === true) {
        recordCause(causes, 'loading', {
          source: 'compiler',
          file,
          document,
          reason: `@loading on ...${name}`,
        });
      }
      if (spread.defer !== undefined) {
        recordCause(causes, 'defer', {
          source: 'compiler',
          file,
          document,
          reason: `@defer on ...${name}`,
        });
      }
      if (spread.directives !== undefined && spread.directives.length > 0) {
        recordCause(causes, 'directives', {
          source: 'compiler',
          file,
          document,
          reason: `@${spread.directives[0]!.name} on ...${name}`,
        });
      } else if (spread.when !== undefined && Object.keys(spread.when).length > 0) {
        recordCause(causes, 'directives', {
          source: 'compiler',
          file,
          document,
          reason: `@when on ...${name}`,
        });
      }
    }
  }
  if (selection.fields !== undefined) {
    for (const [name, field] of Object.entries(selection.fields)) {
      if (field.loading !== undefined) {
        recordCause(causes, 'loading', {
          source: 'compiler',
          file,
          document,
          reason: `@loading on ${name}`,
        });
      }
      if (field.defer !== undefined) {
        recordCause(causes, 'defer', {
          source: 'compiler',
          file,
          document,
          reason: `@defer/@stream on ${name}`,
        });
      }
      if (field.required === true || field.abstractHasRequired === true) {
        recordCause(causes, 'required', {
          source: 'compiler',
          file,
          document,
          reason: `@required on ${name}`,
        });
      }
      if (
        field.list !== undefined ||
        (field.operations !== undefined && field.operations.length > 0)
      ) {
        recordCause(causes, 'lists', {
          source: 'compiler',
          file,
          document,
          reason:
            field.list !== undefined
              ? `@list(name: "${field.list.name}") on ${name}`
              : `list operation on ${name}`,
        });
      }
      if (
        field.pagination !== undefined ||
        (field.updates !== undefined && field.updates.length > 0)
      ) {
        recordCause(causes, 'paginate', {
          source: 'compiler',
          file,
          document,
          reason: `@paginate on ${name}`,
        });
      }
      if (field.optimisticKey === true) {
        recordCause(causes, 'optimistic', {
          source: 'compiler',
          file,
          document,
          reason: `@optimisticKey on ${name}`,
        });
      }
      if (field.abstract === true) {
        recordCause(causes, 'abstract', {
          source: 'compiler',
          file,
          document,
          reason: `abstract field ${name}`,
        });
      }
      if (field.directives !== undefined) {
        const cond = field.directives.find(
          (entry) =>
            entry.name === 'include' ||
            entry.name === 'skip' ||
            entry.name === 'when' ||
            entry.name === 'when_not',
        );
        if (cond !== undefined) {
          recordCause(causes, 'directives', {
            source: 'compiler',
            file,
            document,
            reason: `@${cond.name} on ${name}`,
          });
        }
      }
      if (field.selection !== undefined) {
        if (schema.isEmbedded(field.type)) {
          recordCause(causes, 'embeddedMerge', {
            source: 'compiler',
            file,
            document,
            reason: `embedded object selection (${field.type})`,
          });
        }
        scanSelectionAttributions(field.selection, schema, file, document, causes);
      }
      if (field.abstractFields !== undefined && Object.keys(field.abstractFields).length > 0) {
        recordCause(causes, 'abstract', {
          source: 'compiler',
          file,
          document,
          reason: `abstract field ${name}`,
        });
        for (const branch of Object.values(field.abstractFields)) {
          scanSelectionAttributions(branch, schema, file, document, causes);
        }
      }
    }
  }
}

function scanDocumentAttributions(
  documents: readonly IrDocument[],
  schema: SchemaIndex,
  config: ResolvedConfig,
  causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>>,
): { firstFragment?: { readonly file: string; readonly document: string } } {
  const cfgFile = configFileLabel(config);
  let firstFragment: { readonly file: string; readonly document: string } | undefined;

  for (const [scalarName, scalar] of Object.entries(config.scalars).toSorted((a, b) =>
    compareNames(a[0], b[0]),
  )) {
    if (scalar.marshal !== undefined || scalar.unmarshal !== undefined) {
      recordCause(causes, 'scalars', {
        source: 'config',
        file: cfgFile,
        reason: `custom scalar codec (${scalarName})`,
      });
    }
  }
  for (const [typeName, typeCfg] of Object.entries(config.types).toSorted((a, b) =>
    compareNames(a[0], b[0]),
  )) {
    if (typeCfg.merge === true) {
      recordCause(causes, 'embeddedMerge', {
        source: 'config',
        file: cfgFile,
        reason: `types.${typeName}.merge`,
      });
    }
  }
  if (isMultiClient(config) || config.clientName !== undefined) {
    recordCause(causes, 'multiClient', {
      source: 'config',
      file: cfgFile,
      reason: 'multi-client config (clients)',
    });
  }

  const ordered = [...documents].toSorted(
    (left, right) => compareNames(left.source, right.source) || compareNames(left.name, right.name),
  );
  for (const doc of ordered) {
    const file = doc.source;
    const name = doc.name;
    if (doc.kind === 'fragment') {
      firstFragment ??= { file, document: name };
      recordCause(causes, 'fragments', {
        source: 'compiler',
        file,
        document: name,
        reason: `fragment ${name}`,
      });
      if (hasRefetchableDirective(doc)) {
        recordCause(causes, 'refetch', {
          source: 'compiler',
          file,
          document: name,
          reason: `@refetchable on ${name}`,
        });
      }
    }
    if (doc.fragmentSelections.size > 0) {
      recordCause(causes, 'fragments', {
        source: 'compiler',
        file,
        document: name,
        reason: `fragment spread in ${name}`,
      });
    }
    if (doc.kind === 'subscription') {
      recordCause(causes, 'subscriptions', {
        source: 'compiler',
        file,
        document: name,
        reason: `subscription ${name}`,
      });
    }
    if (doc.enableLoadingState !== undefined) {
      recordCause(causes, 'loading', {
        source: 'compiler',
        file,
        document: name,
        reason: `@loading (${doc.enableLoadingState})`,
      });
    }
    if (doc.deferred !== undefined && doc.deferred.length > 0) {
      const hasClientDefer = doc.deferred.some((spec) => spec.client === true);
      recordCause(causes, 'defer', {
        source: 'compiler',
        file,
        document: name,
        reason: hasClientDefer
          ? 'client-mode @defer'
          : `@defer/@stream (${doc.deferred[0]!.label})`,
      });
      if (hasClientDefer) {
        recordCause(causes, 'refetch', {
          source: 'compiler',
          file,
          document: name,
          reason: 'client-mode @defer refetch companion',
        });
      }
    }
    if (doc.lists.length > 0) {
      recordCause(causes, 'lists', {
        source: 'compiler',
        file,
        document: name,
        reason: `@list(name: "${doc.lists[0]!}")`,
      });
    }
    if (
      doc.paginated.length > 0 ||
      doc.refetch !== undefined ||
      doc.paginationCompanion !== undefined
    ) {
      recordCause(causes, 'paginate', {
        source: 'compiler',
        file,
        document: name,
        reason: '@paginate directive',
      });
    }
    if (doc.optimisticKeys === true) {
      recordCause(causes, 'optimistic', {
        source: 'compiler',
        file,
        document: name,
        reason: '@optimisticKey directive',
      });
      recordCause(causes, 'optimisticLayers', {
        source: 'compiler',
        file,
        document: name,
        reason: '@optimisticKey directive',
      });
    }
    const hasUploadField =
      Object.values(doc.input.fields).some((ty) => namedInputType(ty) === 'Upload') ||
      Object.values(doc.input.types).some((fields) =>
        Object.values(fields).some((ty) => namedInputType(ty) === 'Upload'),
      );
    if (hasUploadField) {
      recordCause(causes, 'uploads', {
        source: 'compiler',
        file,
        document: name,
        reason: 'Upload input scalar',
      });
    }
    scanSelectionAttributions(doc.selection, schema, file, name, causes);
    for (const selection of doc.fragmentSelections.values()) {
      scanSelectionAttributions(selection, schema, file, name, causes);
    }
  }
  return firstFragment === undefined ? {} : { firstFragment };
}

/**
 * Inspects which runtime capabilities are enabled vs pruned for `config` and attributes the
 * first file, document, directive, or config entry that caused each enabled capability.
 */
export async function inspectRuntimeCapabilities(
  config: ResolvedConfig,
): Promise<CapabilitiesInspectionReport> {
  const causes: Partial<Record<keyof BuildRuntimeCapabilities, CapabilityAttribution>> = {};
  const diagnostics: Diagnostic[] = [];
  const emittedManifests: ProjectRuntimeCapabilities[] = [];
  let firstFragment: { readonly file: string; readonly document: string } | undefined;

  const scopes = isMultiClient(config)
    ? clientsOf(config).map((entry) => clientConfig(config, entry.name))
    : [config];

  const compiledList = await Promise.all(
    scopes.map((scoped) => compileDocuments(scoped).then((compiled) => ({ scoped, compiled }))),
  );
  for (const { scoped, compiled } of compiledList) {
    diagnostics.push(...compiled.diagnostics);
    if (compiled.schema !== undefined) {
      const found = scanDocumentAttributions(compiled.documents, compiled.schema, scoped, causes);
      firstFragment ??= found.firstFragment;
    }
  }

  const hasCompileErrors = diagnostics.some((entry) => entry.severity === 'error');
  if (!hasCompileErrors) {
    const emitted = await generate(config, { memory: true });
    for (const [relPath, content] of emitted.files ?? []) {
      if (relPath === 'runtime/index.ts' || relPath.endsWith('/runtime/index.ts')) {
        const parsed = parseRuntimeCapabilities(content);
        if (parsed !== undefined) {
          emittedManifests.push(parsed);
        }
      }
    }
  }

  const mergedCompilerCaps =
    emittedManifests.length > 0
      ? mergeProjectRuntimeCapabilities(emittedManifests)
      : EMPTY_PROJECT_RUNTIME_CAPABILITIES;
  if (mergedCompilerCaps.refetch && causes.refetch === undefined && firstFragment !== undefined) {
    recordCause(causes, 'refetch', {
      source: 'compiler',
      file: firstFragment.file,
      document: firstFragment.document,
      reason: 'missing-field / fragment refetch companion',
    });
  }

  const scanned = await scanProjectRuntimeCapabilities(config);
  for (const [key] of RUNTIME_CAPABILITY_DEFINES) {
    const attribution = scanned.causes[key];
    if (attribution !== undefined) {
      recordCause(causes, key, attribution);
    }
  }

  const effective = resolveEffectiveBuildCapabilities(mergedCompilerCaps, scanned);
  const capabilities: CapabilityInspectionEntry[] = [];
  for (const [capability, define] of RUNTIME_CAPABILITY_DEFINES) {
    const cause = causes[capability];
    const detected = effective[capability] || cause !== undefined;
    const enabled = !scanned.usesVirtualRuntime || detected;
    capabilities.push(
      cause === undefined
        ? { capability, define, enabled }
        : { capability, define, enabled, cause },
    );
  }
  const enabledCount = capabilities.filter((entry) => entry.enabled).length;

  return {
    usesVirtualRuntime: scanned.usesVirtualRuntime,
    ...(scanned.virtualRuntimeFile === undefined
      ? {}
      : { virtualRuntimeFile: scanned.virtualRuntimeFile }),
    enabledCount,
    prunedCount: capabilities.length - enabledCount,
    capabilities,
    diagnostics,
  };
}
