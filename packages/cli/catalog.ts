/**
 * Authoritative AcidCat catalog definition for `@flamme-graphql/cli`.
 *
 * Run with `node --experimental-strip-types catalog.ts` to emit
 * `src/acidcatgen/flamme.acidcat.json` and regenerate `src/acidcatgen/catalog.ts`.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Catalog } from '@acid-cat/catalog';

/** Builds the canonical Flamme CLI/MCP AcidCat catalog. */
export function buildFlammeCatalog(): Catalog {
  const catalog = new Catalog({
    title: 'Flamme',
    description: 'GraphQL compiler, diagnostics, and inspection tools for Vue.',
  });

  catalog.target('cli', {
    surfaces: ['cli'],
    description: 'The flamme command line.',
    options: {
      cli: {
        flagCase: 'kebab',
        aliases: {
          generate: { capability: 'project.generate' },
          check: { capability: 'project.check' },
          typecheck: { capability: 'project.typecheck' },
          fix: { capability: 'project.fix' },
          explain: { capability: 'document.explain', arguments: ['name'] },
          fixture: { capability: 'document.fixture', arguments: ['name'] },
          refs: { capability: 'fragment.refs', arguments: ['fragment'] },
          usage: { capability: 'schema.usage', arguments: ['type'] },
          impact: { capability: 'schema.impact', arguments: ['nextSchema'] },
          diff: { capability: 'operations.diff' },
          inspect: { capability: 'project.inspect' },
          init: { capability: 'project.init' },
          lsp: { capability: 'lsp.serve' },
          mcp: { capability: 'mcp.serve' },
        },
      },
    },
  });

  catalog.target('mcp', {
    surfaces: ['mcp'],
    description: 'The MCP server served by flamme mcp for coding agents.',
    options: {
      mcp: {
        skills: ['flamme'],
      },
    },
  });

  const diagnostic = catalog.type('Diagnostic', {
    type: 'object',
    additionalProperties: false,
    required: ['code', 'severity', 'message', 'file', 'line', 'column', 'hint'],
    properties: {
      code: { type: 'string', description: 'Flamme diagnostic code.' },
      severity: { enum: ['error', 'warning', 'info'] },
      message: { type: 'string' },
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      hint: { type: ['string', 'null'] },
      client: { type: ['string', 'null'] },
    },
  });

  const artifactKind = catalog.type('ArtifactKind', {
    enum: ['query', 'mutation', 'subscription', 'fragment'],
  });

  const explainKey = catalog.type('ExplainKey', {
    type: 'object',
    additionalProperties: false,
    required: ['path', 'type', 'fields', 'injected'],
    properties: {
      path: { type: 'array', items: { type: 'string' } },
      type: { type: 'string' },
      fields: { type: 'array', items: { type: 'string' } },
      injected: { type: 'boolean' },
    },
  });

  const explainList = catalog.type('ExplainList', {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'type', 'connection'],
    properties: {
      name: { type: 'string' },
      type: { type: 'string' },
      connection: { type: 'boolean' },
    },
  });

  const explainVariable = catalog.type('ExplainVariable', {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'type', 'hasDefault'],
    properties: {
      name: { type: 'string' },
      type: { type: 'string' },
      hasDefault: { type: 'boolean' },
    },
  });

  const loadingSpec = catalog.type('LoadingSpec', {
    type: 'object',
    required: ['kind'],
    properties: {
      kind: { enum: ['value', 'continue'] },
      list: {
        type: 'object',
        required: ['depth', 'count'],
        properties: {
          depth: { type: 'integer', minimum: 0 },
          count: { type: 'integer' },
        },
      },
    },
  });

  const listSpec = catalog.type('ListSpec', {
    type: 'object',
    required: ['name', 'connection', 'type'],
    properties: {
      name: { type: 'string' },
      connection: { type: 'boolean' },
      type: { type: 'string' },
      includeListID: { type: 'boolean' },
      insert: { enum: ['boundary', 'visible'] },
    },
  });

  const refetchProperties = {
    path: { type: 'array', items: { type: 'string' } },
    method: { enum: ['cursor', 'offset'] },
    mode: { enum: ['SinglePage', 'Infinite'] },
    pageSize: { type: 'integer' },
    embedded: { type: 'boolean' },
    targetType: { type: 'string' },
    paginated: { type: 'boolean' },
    direction: { enum: ['forward', 'backward', 'both'] },
  } as const;

  const refetchSpec = catalog.type('RefetchSpec', {
    type: 'object',
    required: Object.keys(refetchProperties),
    properties: refetchProperties,
  });

  const paginationSpec = catalog.type('PaginationSpec', {
    type: 'object',
    required: [...Object.keys(refetchProperties), 'supportsForward', 'supportsBackward'],
    properties: {
      ...refetchProperties,
      supportsForward: { type: 'boolean' },
      supportsBackward: { type: 'boolean' },
      cursorType: { type: 'string' },
    },
  });

  const graphqlFields = {
    type: 'object',
    additionalProperties: { $ref: '#/$defs/GraphQLValue' },
  } as const;

  catalog.type('GraphQLValue', {
    oneOf: [
      {
        type: 'object',
        required: ['kind', 'name'],
        properties: { kind: { const: 'Variable' }, name: { type: 'string' } },
      },
      {
        type: 'object',
        required: ['kind', 'value'],
        properties: {
          kind: { enum: ['IntValue', 'FloatValue', 'StringValue', 'EnumValue'] },
          value: { type: 'string' },
        },
      },
      {
        type: 'object',
        required: ['kind', 'value'],
        properties: { kind: { const: 'BooleanValue' }, value: { type: 'boolean' } },
      },
      {
        type: 'object',
        required: ['kind'],
        properties: { kind: { const: 'NullValue' } },
      },
      {
        type: 'object',
        required: ['kind', 'values'],
        properties: {
          kind: { const: 'ListValue' },
          values: { type: 'array', items: { $ref: '#/$defs/GraphQLValue' } },
        },
      },
      {
        type: 'object',
        required: ['kind', 'fields'],
        properties: {
          kind: { const: 'ObjectValue' },
          fields: graphqlFields,
        },
      },
    ],
  });

  const explainSelection = catalog.type('ExplainSelection', {
    type: 'object',
    required: ['key', 'kind', 'type', 'modifiers', 'visible', 'nullable'],
    properties: {
      key: { type: 'string' },
      kind: { enum: ['field', 'fragment', 'inline'] },
      type: { type: 'string' },
      modifiers: { type: 'string' },
      visible: { type: 'boolean' },
      nullable: { type: 'boolean' },
      isKey: { type: 'boolean' },
      fragment: { type: 'string' },
      inlined: { type: 'boolean' },
      arguments: graphqlFields,
      loading: loadingSpec,
      list: listSpec,
      pagination: paginationSpec,
      updates: { type: 'array', items: { enum: ['append', 'prepend'] } },
      fields: { type: 'array', items: { $ref: '#/$defs/ExplainSelection' } },
    },
  });

  const cardinalityBound = catalog.type('CardinalityBound', {
    type: 'object',
    additionalProperties: false,
    required: ['kind'],
    properties: {
      kind: { enum: ['literal', 'default', 'variable', 'unbounded'] },
      value: { type: 'integer', minimum: 0 },
      argument: { type: 'string' },
      variable: { type: 'string' },
    },
  });

  const cardinalityEntry = catalog.type('CardinalityEntry', {
    type: 'object',
    additionalProperties: false,
    required: ['path', 'fieldType', 'connection', 'depth', 'ownBound', 'effectiveBound'],
    properties: {
      path: { type: 'array', items: { type: 'string' } },
      fieldType: { type: 'string' },
      connection: { type: 'boolean' },
      depth: { type: 'integer', minimum: 1 },
      ownBound: cardinalityBound,
      effectiveBound: cardinalityBound,
    },
  });

  const documentCardinality = catalog.type('DocumentCardinality', {
    type: 'object',
    additionalProperties: false,
    required: [
      'lists',
      'maxDepth',
      'literalCount',
      'defaultCount',
      'variableCount',
      'unboundedCount',
    ],
    properties: {
      lists: { type: 'array', items: cardinalityEntry },
      maxDepth: { type: 'integer', minimum: 0 },
      worstBound: cardinalityBound,
      literalCount: { type: 'integer', minimum: 0 },
      defaultCount: { type: 'integer', minimum: 0 },
      variableCount: { type: 'integer', minimum: 0 },
      unboundedCount: { type: 'integer', minimum: 0 },
    },
  });

  const documentExplanation = catalog.type('DocumentExplanation', {
    type: 'object',
    required: [
      'name',
      'kind',
      'rootType',
      'hash',
      'source',
      'raw',
      'selection',
      'keys',
      'lists',
      'paginated',
      'variables',
      'cardinality',
      'types',
    ],
    properties: {
      name: { type: 'string' },
      kind: artifactKind,
      rootType: { type: 'string' },
      hash: { type: 'string' },
      source: { type: 'string' },
      raw: { type: 'string' },
      selection: { type: 'array', items: explainSelection },
      keys: { type: 'array', items: explainKey },
      loading: { enum: ['local', 'global'] },
      policy: {
        enum: ['CacheOrNetwork', 'CacheAndNetwork', 'NetworkOnly', 'CacheOnly'],
      },
      partial: { type: 'boolean' },
      lists: { type: 'array', items: explainList },
      paginated: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      refetch: refetchSpec,
      variables: { type: 'array', items: explainVariable },
      cardinality: documentCardinality,
      types: { type: 'array', items: { type: 'string' } },
    },
  });

  const fragmentDefinitionSite = catalog.type('FragmentDefinitionSite', {
    type: 'object',
    additionalProperties: false,
    required: ['file', 'line', 'column', 'onType'],
    properties: {
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      onType: { type: 'string' },
    },
  });

  const fragmentSpreadSite = catalog.type('FragmentSpreadSite', {
    type: 'object',
    additionalProperties: false,
    required: ['document', 'kind', 'file', 'line', 'column'],
    properties: {
      document: { type: 'string' },
      kind: artifactKind,
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
    },
  });

  const usageSite = catalog.type('UsageSite', {
    type: 'object',
    additionalProperties: false,
    required: ['document', 'kind', 'file', 'line', 'column', 'operations'],
    properties: {
      document: { type: 'string' },
      kind: artifactKind,
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      alias: { type: 'string' },
      operations: { type: 'array', items: { type: 'string' } },
    },
  });

  const usageEntry = catalog.type('UsageEntry', {
    type: 'object',
    additionalProperties: false,
    required: [
      'coordinate',
      'parentType',
      'parentKind',
      'name',
      'memberKind',
      'type',
      'deprecated',
      'used',
      'aliases',
      'operations',
      'sites',
    ],
    properties: {
      coordinate: { type: 'string' },
      parentType: { type: 'string' },
      parentKind: { enum: ['object', 'interface', 'union', 'enum', 'input'] },
      name: { type: 'string' },
      memberKind: { enum: ['field', 'inputField', 'enumValue', 'unionMember'] },
      type: { type: 'string' },
      deprecated: { type: 'boolean' },
      deprecationReason: { type: 'string' },
      used: { type: 'boolean' },
      aliases: { type: 'array', items: { type: 'string' } },
      operations: { type: 'array', items: { type: 'string' } },
      sites: { type: 'array', items: usageSite },
      client: { type: 'string' },
    },
  });

  const rootFieldSelectionSite = catalog.type('RootFieldSelectionSite', {
    type: 'object',
    additionalProperties: false,
    required: ['operation', 'file', 'line', 'column', 'args', 'hasVariables'],
    properties: {
      operation: { type: 'string' },
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      alias: { type: 'string' },
      args: { type: 'string' },
      hasVariables: { type: 'boolean' },
    },
  });

  const rootFieldOverlap = catalog.type('RootFieldOverlap', {
    type: 'object',
    additionalProperties: false,
    required: ['field', 'equality', 'canonicalArgs', 'operations'],
    properties: {
      field: { type: 'string' },
      equality: { enum: ['exact', 'conditional'] },
      canonicalArgs: { type: 'string' },
      operations: { type: 'array', items: rootFieldSelectionSite },
      client: { type: 'string' },
    },
  });

  const affectedSourceSite = catalog.type('AffectedSourceSite', {
    type: 'object',
    additionalProperties: false,
    required: ['document', 'kind', 'file', 'line', 'column', 'operations', 'errors'],
    properties: {
      document: { type: 'string' },
      kind: artifactKind,
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      operations: { type: 'array', items: { type: 'string' } },
      errors: { type: 'array', items: { type: 'string' } },
    },
  });

  const affectedDeployedOperation = catalog.type('AffectedDeployedOperation', {
    type: 'object',
    additionalProperties: false,
    required: ['manifest', 'operation', 'deployedOnly', 'errors'],
    properties: {
      manifest: { type: 'string' },
      operation: { type: 'string' },
      id: { type: 'string' },
      deployedOnly: { type: 'boolean' },
      errors: { type: 'array', items: { type: 'string' } },
    },
  });

  const impactChange = catalog.type('ImpactChange', {
    type: 'object',
    additionalProperties: false,
    required: ['severity', 'kind', 'coordinate', 'message', 'affectedSource', 'affectedDeployed'],
    properties: {
      severity: { enum: ['breaking', 'risk', 'deprecated', 'safe'] },
      kind: { type: 'string' },
      coordinate: { type: 'string' },
      message: { type: 'string' },
      affectedSource: { type: 'array', items: affectedSourceSite },
      affectedDeployed: { type: 'array', items: affectedDeployedOperation },
    },
  });

  const impactSummary = catalog.type('ImpactSummary', {
    type: 'object',
    additionalProperties: false,
    required: [
      'breaking',
      'risk',
      'deprecated',
      'safe',
      'sourceDocuments',
      'deployedOperations',
      'deployedOnlyOperations',
    ],
    properties: {
      breaking: { type: 'integer', minimum: 0 },
      risk: { type: 'integer', minimum: 0 },
      deprecated: { type: 'integer', minimum: 0 },
      safe: { type: 'integer', minimum: 0 },
      sourceDocuments: { type: 'integer', minimum: 0 },
      deployedOperations: { type: 'integer', minimum: 0 },
      deployedOnlyOperations: { type: 'integer', minimum: 0 },
    },
  });

  const diffOperationEntry = catalog.type('DiffOperationEntry', {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'kind', 'status'],
    properties: {
      name: { type: 'string' },
      kind: artifactKind,
      status: { enum: ['added', 'removed', 'changed'] },
      beforeCardinality: documentCardinality,
      afterCardinality: documentCardinality,
      regression: { type: 'string' },
    },
  });

  const operationsDiffSummary = catalog.type('OperationsDiffSummary', {
    type: 'object',
    additionalProperties: false,
    required: ['added', 'removed', 'changed', 'unchanged', 'renamed', 'regressions', 'unbounded'],
    properties: {
      added: { type: 'integer', minimum: 0 },
      removed: { type: 'integer', minimum: 0 },
      changed: { type: 'integer', minimum: 0 },
      unchanged: { type: 'integer', minimum: 0 },
      renamed: { type: 'integer', minimum: 0 },
      regressions: { type: 'integer', minimum: 0 },
      unbounded: { type: 'integer', minimum: 0 },
    },
  });

  const initChange = catalog.type('InitChange', {
    type: 'object',
    additionalProperties: false,
    required: ['path', 'kind'],
    properties: {
      path: { type: 'string' },
      kind: { enum: ['create', 'update'] },
      diff: { type: 'array', items: { type: 'string' } },
    },
  });

  const fixEdit = catalog.type('FixEdit', {
    type: 'object',
    additionalProperties: false,
    required: ['file', 'startLine', 'startColumn', 'endLine', 'endColumn', 'newText'],
    properties: {
      file: { type: 'string' },
      startLine: { type: 'integer', minimum: 0 },
      startColumn: { type: 'integer', minimum: 0 },
      endLine: { type: 'integer', minimum: 0 },
      endColumn: { type: 'integer', minimum: 0 },
      newText: { type: 'string' },
    },
  });

  const appliedFix = catalog.type('AppliedFix', {
    type: 'object',
    additionalProperties: false,
    required: ['code', 'title', 'file', 'edits'],
    properties: {
      code: { type: 'string' },
      title: { type: 'string' },
      file: { type: 'string' },
      edits: { type: 'array', items: fixEdit },
    },
  });

  const fixConflictError = catalog.type('FixConflictError', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'FixConflictError' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const configError = catalog.type('ConfigError', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'ConfigError' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const schemaError = catalog.type('SchemaError', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'SchemaError' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const manifestError = catalog.type('ManifestError', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'ManifestError' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const gitError = catalog.type('GitError', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'GitError' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const compileFailed = catalog.type('CompileFailed', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'message', 'diagnostics'],
    properties: {
      _tag: { const: 'CompileFailed' },
      message: { type: 'string' },
      diagnostics: { type: 'array', items: diagnostic },
    },
  });

  const notFound = catalog.type('NotFound', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'kind', 'name', 'available'],
    properties: {
      _tag: { const: 'NotFound' },
      kind: { enum: ['document', 'fragment', 'type'] },
      name: { type: 'string' },
      available: { type: 'array', items: { type: 'string' } },
    },
  });

  const nativeUnavailable = catalog.type('NativeUnavailable', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'NativeUnavailable' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const typeScriptUnavailable = catalog.type('TypeScriptUnavailable', {
    type: 'object',
    additionalProperties: false,
    required: ['_tag', 'code', 'message'],
    properties: {
      _tag: { const: 'TypeScriptUnavailable' },
      code: { type: 'string' },
      message: { type: 'string' },
    },
  });

  const tsDiagnostic = catalog.type('TsDiagnostic', {
    type: 'object',
    additionalProperties: false,
    required: ['code', 'category', 'source', 'message'],
    properties: {
      code: { type: 'integer' },
      category: { enum: ['error', 'warning', 'suggestion', 'message'] },
      source: { type: 'string' },
      message: { type: 'string' },
      file: { type: 'string' },
      line: { type: 'integer', minimum: 1 },
      column: { type: 'integer', minimum: 1 },
      project: { type: 'string' },
    },
  });

  const skippedFragment = catalog.type('SkippedFragment', {
    type: 'object',
    additionalProperties: false,
    required: ['fragment', 'file', 'owner', 'reason'],
    properties: {
      fragment: { type: 'string' },
      file: { type: 'string' },
      owner: { type: 'string' },
      reason: { type: 'string' },
    },
  });

  const unreadFieldsSummary = catalog.type('UnreadFieldsSummary', {
    type: 'object',
    additionalProperties: false,
    required: [
      'enabled',
      'skipped',
      'fragmentsAnalyzed',
      'fragmentsSkipped',
      'warnings',
      'suppressed',
    ],
    properties: {
      enabled: { type: 'boolean' },
      skipped: { type: 'boolean' },
      skipReason: { type: 'string' },
      fragmentsAnalyzed: { type: 'integer', minimum: 0 },
      fragmentsSkipped: { type: 'integer', minimum: 0 },
      skippedFragments: { type: 'array', items: skippedFragment },
      warnings: { type: 'integer', minimum: 0 },
      suppressed: { type: 'integer', minimum: 0 },
    },
  });

  const configProp = {
    type: 'string',
    minLength: 1,
    description: 'Use an explicit config file instead of searching.',
  } as const;

  const clientProp = {
    type: 'string',
    minLength: 1,
    description: 'Scope the command to one client of a multi-client project.',
  } as const;

  catalog.capability('project.check', {
    description: 'Validate GraphQL documents and schema without writing generated files.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        config: configProp,
        client: clientProp,
        persisted: {
          type: 'boolean',
          description: 'Fail when a committed persisted-query manifest is missing or stale.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'documents', 'diagnostics'],
      properties: {
        ok: { type: 'boolean' },
        documents: { type: 'integer', minimum: 0 },
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
        clients: { type: 'array', items: { type: 'string' } },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
    },
  });

  catalog.capability('project.typecheck', {
    description:
      'Run TypeScript 7.1 --noEmit diagnostics and default-on FLM1079 unread-fragment-field warnings in one shared session.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description:
            'Tsconfig file or directory path(s) to check (repeatable; shorthand -p on CLI). Defaults to tsconfig.json and auto-expands solution-style references.',
        },
        noUnreadFields: {
          type: 'boolean',
          description: 'Skip unread fragment field analysis and run TypeScript diagnostics only.',
        },
        unreadFieldsOnly: {
          type: 'boolean',
          description:
            'Skip TypeScript compiler diagnostics and run unread fragment field analysis only.',
        },
        includeKeys: {
          type: 'boolean',
          description:
            'Also report FLM1080 info diagnostics for unread explicit cache-key and __typename selections.',
        },
        failOn: {
          enum: ['error', 'warning'],
          description:
            'Minimum diagnostic severity that returns a negative verdict (exit 1). Defaults to error.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'failOn', 'projects', 'tsDiagnostics', 'diagnostics', 'unreadFields'],
      properties: {
        ok: { type: 'boolean' },
        failOn: { enum: ['error', 'warning'] },
        projects: { type: 'array', items: { type: 'string' } },
        tsDiagnostics: { type: 'array', items: tsDiagnostic },
        diagnostics: { type: 'array', items: diagnostic },
        unreadFields: unreadFieldsSummary,
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      TypeScriptUnavailable: typeScriptUnavailable,
    },
  });

  catalog.capability('project.fix', {
    description:
      'Apply proven-safe, AST-span-backed diagnostic quick fixes atomically across project source files.',
    audience: ['cli', 'mcp'],
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        config: configProp,
        client: clientProp,
        dryRun: {
          type: 'boolean',
          description: 'Plan safe fixes and report edits without writing any files.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['dryRun', 'applied', 'filesChanged', 'diagnostics'],
      properties: {
        dryRun: { type: 'boolean' },
        applied: { type: 'array', items: appliedFix },
        filesChanged: { type: 'array', items: { type: 'string' } },
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      FixConflictError: fixConflictError,
    },
  });

  catalog.capability('project.generate', {
    description: 'Compile GraphQL documents and write generated artifacts or declarations.',
    audience: ['cli', 'mcp'],
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        config: configProp,
        client: {
          type: 'string',
          minLength: 1,
          description:
            'Report one client of a multi-client project while still writing the full tree.',
        },
        force: {
          type: 'boolean',
          description: 'Clear the generated directory and rewrite every file.',
        },
        persisted: {
          type: 'boolean',
          description: 'Also write and register persisted.json.',
        },
        declarations: {
          type: 'boolean',
          description: 'Emit *.d.gql.ts / *.d.graphql.ts sidecars and .flamme/project.d.ts.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['written', 'diagnostics'],
      properties: {
        written: { type: 'array', items: { type: 'string' } },
        declarations: { type: 'boolean' },
        diagnostics: { type: 'array', items: diagnostic },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
    },
  });

  catalog.capability('document.explain', {
    description:
      'Inspect a compiled GraphQL operation or fragment, including its hash, keys, types, and wire document.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          minLength: 1,
          description: 'Document or fragment name to inspect.',
        },
        fragment: {
          type: 'boolean',
          description: 'Inspect a fragment instead of an operation.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['document', 'diagnostics'],
      properties: {
        document: documentExplanation,
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
      NotFound: notFound,
    },
  });

  const customScalarFixture = catalog.type('CustomScalarFixture', {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'example'],
    properties: {
      name: { type: 'string' },
      tsType: { type: 'string' },
      example: {},
    },
  });

  catalog.capability('document.fixture', {
    description:
      'Generate a deterministic JSON test fixture from the compiled IR of an operation or fragment for @flamme-graphql/runtime/testing.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: {
          type: 'string',
          minLength: 1,
          description: 'Operation or fragment name to generate a fixture for.',
        },
        fragment: {
          type: 'boolean',
          description: 'Resolve only fragment definitions matching name.',
        },
        type: {
          type: 'string',
          minLength: 1,
          description:
            'Concrete object type name to pick for abstract union or interface selections.',
        },
        seed: {
          type: 'integer',
          minimum: 0,
          description: 'Deterministic PRNG seed (defaults to 1).',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: [
        'name',
        'kind',
        'rootType',
        'seed',
        'data',
        'customScalars',
        'selectedTypes',
        'diagnostics',
      ],
      properties: {
        name: { type: 'string' },
        kind: artifactKind,
        rootType: { type: 'string' },
        seed: { type: 'integer', minimum: 0 },
        data: { type: 'object', additionalProperties: true },
        variables: { type: 'object', additionalProperties: true },
        customScalars: { type: 'array', items: customScalarFixture },
        selectedTypes: { type: 'object', additionalProperties: { type: 'string' } },
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
      NotFound: notFound,
    },
  });

  catalog.capability('fragment.refs', {
    description: 'Find the definition and every spread site of a GraphQL fragment.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['fragment'],
      properties: {
        fragment: {
          type: 'string',
          minLength: 1,
          description: 'Fragment name to find spreaders of.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['fragment', 'definition', 'references', 'diagnostics'],
      properties: {
        fragment: { type: 'string' },
        definition: fragmentDefinitionSite,
        references: { type: 'array', items: fragmentSpreadSite },
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
      NotFound: notFound,
    },
  });

  catalog.capability('schema.usage', {
    description:
      'Index authored GraphQL usage of schema types, fields, enums, inputs, and unions, plus optional same-client Query root overlaps.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        type: {
          type: 'string',
          minLength: 1,
          description:
            'Optional schema type name (e.g. Species) or coordinate (e.g. Species.name) to filter by.',
        },
        unused: {
          type: 'boolean',
          description:
            'Return only coordinates unselected by analyzed documents (not a global safe-to-delete proof).',
        },
        overlaps: {
          type: 'boolean',
          description:
            'Include non-failing same-client Query root-field overlaps with canonicalized arguments.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['documents', 'unusedOnly', 'entries', 'diagnostics'],
      properties: {
        client: { type: 'string' },
        clients: { type: 'array', items: { type: 'string' } },
        documents: { type: 'integer', minimum: 0 },
        unusedOnly: { type: 'boolean' },
        unusedNote: { type: 'string' },
        entries: { type: 'array', items: usageEntry },
        overlaps: { type: 'array', items: rootFieldOverlap },
        diagnostics: { type: 'array', items: diagnostic },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
      NotFound: notFound,
    },
  });

  catalog.capability('schema.impact', {
    description:
      'Compare the current workspace schema against a proposed next schema and optional deployed persisted.json manifests.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['nextSchema'],
      properties: {
        nextSchema: {
          type: 'string',
          minLength: 1,
          description:
            'Proposed next schema as an SDL file path, introspection JSON path, inline SDL, or GraphQL URL.',
        },
        manifest: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description:
            'Deployed persisted.json manifest path(s) to validate against the proposed schema (repeatable).',
        },
        failOn: {
          enum: ['breaking', 'risk', 'deprecated', 'none'],
          description:
            'Minimum severity that produces a negative verdict (exit 1). Defaults to breaking.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'failOn', 'summary', 'changes', 'diagnostics'],
      properties: {
        ok: { type: 'boolean' },
        failOn: { enum: ['breaking', 'risk', 'deprecated', 'none'] },
        client: { type: 'string' },
        summary: impactSummary,
        changes: { type: 'array', items: impactChange },
        diagnostics: { type: 'array', items: diagnostic },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      ManifestError: manifestError,
    },
  });

  catalog.capability('operations.diff', {
    description:
      'Compare current compiled operations against a git merge-base (in-memory compile or base persisted.json) and report static list-cardinality regressions.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        base: {
          type: 'string',
          minLength: 1,
          description:
            'Git ref to compare against (defaults to origin/main, main, origin/master, or master).',
        },
        markdown: {
          type: 'boolean',
          description: 'Include a PR-comment-ready Markdown summary table.',
        },
        failOn: {
          enum: ['none', 'regression', 'unbounded', 'removed', 'any'],
          description:
            'Condition that returns an AcidCat negative verdict (exit 1). Defaults to none.',
        },
        config: configProp,
        client: clientProp,
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: [
        'ok',
        'baseRef',
        'mergeBase',
        'baseSource',
        'failOn',
        'summary',
        'operations',
        'diagnostics',
      ],
      properties: {
        ok: { type: 'boolean' },
        baseRef: { type: 'string' },
        mergeBase: { type: 'string' },
        baseSource: { enum: ['persisted', 'compiled'] },
        failOn: { enum: ['none', 'regression', 'unbounded', 'removed', 'any'] },
        client: { type: 'string' },
        summary: operationsDiffSummary,
        operations: { type: 'array', items: diffOperationEntry },
        markdown: { type: 'string' },
        diagnostics: { type: 'array', items: diagnostic },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      GitError: gitError,
      CompileFailed: compileFailed,
    },
  });

  const capabilityAttribution = catalog.type('CapabilityAttribution', {
    type: 'object',
    additionalProperties: false,
    required: ['source', 'file', 'reason'],
    properties: {
      source: { enum: ['compiler', 'config', 'source', 'dependency'] },
      file: { type: 'string' },
      document: { type: 'string' },
      reason: { type: 'string' },
    },
  });

  const capabilityInspectionEntry = catalog.type('CapabilityInspectionEntry', {
    type: 'object',
    additionalProperties: false,
    required: ['capability', 'define', 'enabled'],
    properties: {
      capability: { type: 'string' },
      define: { type: 'string' },
      enabled: { type: 'boolean' },
      cause: capabilityAttribution,
    },
  });

  catalog.capability('project.inspect', {
    description:
      'Inspect enabled and pruned compiler-detected runtime capabilities with first-cause file and directive attribution.',
    audience: ['cli', 'mcp'],
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        config: configProp,
        client: clientProp,
        capabilities: {
          type: 'boolean',
          description:
            'Report enabled and pruned FLAMME_CAP_* runtime capabilities with first-cause attribution.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: [
        'usesVirtualRuntime',
        'enabledCount',
        'prunedCount',
        'capabilities',
        'diagnostics',
      ],
      properties: {
        usesVirtualRuntime: { type: 'boolean' },
        virtualRuntimeFile: { type: 'string' },
        enabledCount: { type: 'integer', minimum: 0 },
        prunedCount: { type: 'integer', minimum: 0 },
        capabilities: { type: 'array', items: capabilityInspectionEntry },
        diagnostics: { type: 'array', items: diagnostic },
        client: { type: 'string' },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
    },
  });

  catalog.capability('project.init', {
    description:
      'Create flamme.config.ts, extend tsconfig.json, and ignore .flamme/ in .gitignore.',
    audience: ['cli', 'mcp'],
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dryRun: {
          type: 'boolean',
          description: 'Return the planned diff and write nothing.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['dryRun', 'changes'],
      properties: {
        dryRun: { type: 'boolean' },
        changes: { type: 'array', items: initChange },
      },
    },
    failures: {
      ConfigError: configError,
    },
  });

  catalog.capability('lsp.serve', {
    description: 'Run the Flamme GraphQL Language Server over stdio.',
    audience: ['cli'],
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        config: configProp,
        client: clientProp,
        stdio: {
          type: 'boolean',
          description: 'Communicate with the editor over stdin/stdout (default).',
        },
      },
    },
    failures: {
      ConfigError: configError,
      SchemaError: schemaError,
      CompileFailed: compileFailed,
      NativeUnavailable: nativeUnavailable,
    },
  });

  catalog.capability('mcp.serve', {
    description:
      'Serve Flamme capabilities to an agent over MCP through standard input and output.',
    audience: ['cli'],
  });

  return catalog;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(dir, 'src/acidcatgen');
  const catalogPath = resolve(outDir, 'flamme.acidcat.json');
  const bindingsPath = resolve(outDir, 'catalog.ts');
  const check = process.argv.includes('--check');
  const acidCatBin = resolve(dir, 'node_modules/.bin/acid-cat');

  if (!check) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(catalogPath, buildFlammeCatalog().render(), 'utf8');
  }

  execFileSync(acidCatBin, ['check', '--strict', catalogPath], { stdio: 'inherit' });
  execFileSync(
    acidCatBin,
    ['generate', 'ts', catalogPath, '--out', bindingsPath, ...(check ? ['--check'] : [])],
    { stdio: 'inherit' },
  );
}
