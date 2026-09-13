import { describe, expect, it } from 'vitest';

import * as core from '../src/index.js';

describe('public API', () => {
  it('exports the documented surface', () => {
    const values = [
      'BUILT_IN_SCALARS',
      'COMPILER_VERSION',
      'CONFIG_FILE_NAMES',
      'DEFAULT_EXCLUDE',
      'DEFAULT_INCLUDE',
      'DEFAULT_LAYOUT_DOCUMENT_FILE',
      'DEFAULT_PAGE_DOCUMENT_FILE',
      'DEFAULT_RUNTIME_DIR',
      'INTROSPECTION_QUERY',
      'LAYOUT_MODULE_FILE',
      'PAGE_EXPORT_NAME',
      'PAGE_MODULE_FILE',
      'PASS_THROUGH_DIRECTIVES',
      'RESERVED_DIRECTIVES',
      'RUNTIME_VERSION',
      'SCHEMA_DIRECTIVE_DEFINITIONS',
      'SUPPORTED_DIRECTIVES',
      'artifactModulePath',
      'analyzeVueSfc',
      'base36',
      'buildIr',
      'buildLineIndex',
      'buildSchemaIndex',
      'canonicalJson',
      'cloneFragmentName',
      'columnAt',
      'compileProject',
      'compilerVersionMajor',
      'createDiagnostic',
      'createVueAnalyzer',
      'defineConfig',
      'directiveArguments',
      'directiveHasArgument',
      'directiveIntArgument',
      'directiveStringArgument',
      'documentWithFragments',
      'emitAmbient',
      'emitArtifact',
      'emitEnums',
      'emitIndex',
      'emitInputs',
      'emitManifest',
      'emitProject',
      'emitPropsModule',
      'emitRuntimeIndex',
      'emitSchemaFile',
      'emitTree',
      'emitTsconfig',
      'expandBraces',
      'extractProject',
      'findConfigFile',
      'findDirective',
      'findFragmentCycle',
      'formatDiagnostic',
      'formatDiagnostics',
      'fnv1a32',
      'fragmentPropName',
      'generate',
      'globToRegExp',
      'hasDirectiveDefinition',
      'hasErrors',
      'hashDocument',
      'indexProject',
      'isIdentifier',
      'isIncluded',
      'isNullableType',
      'lineAt',
      'listDepth',
      'listElementType',
      'listFragmentAction',
      'loadConfig',
      'loadSchema',
      'locationAt',
      'matchesAny',
      'matchesGlob',
      'mergeDirectiveDefinitions',
      'namedTypeOf',
      'nodeRange',
      'pageModuleRole',
      'printRaw',
      'relativePath',
      'resolveConfig',
      'resolvePageModule',
      'runtimeDirRelative',
      'scanCode',
      'sortDiagnostics',
      'toPosix',
      'transitiveSpreads',
      'typeRefString',
      'unescapeTemplate',
      'validateProject',
      'valueNodeToGraphQLValue',
      'version',
      'walkAst',
      'walkFiles',
    ] as const;
    const exported = Object.keys(core).toSorted();
    for (const name of [...values].toSorted()) {
      expect(exported).toContain(name);
    }
    const classes = ['CompileError', 'ConfigError', 'EmitError', 'SchemaError'] as const;
    for (const name of classes) {
      expect(exported).toContain(name);
    }
  });

  it('exposes working naming helpers', () => {
    expect(core.fnv1a32('')).toBe(2_166_136_261);
    expect(core.fnv1a32('flamme')).toBe(core.fnv1a32('flamme'));
    expect(core.fnv1a32('a')).not.toBe(core.fnv1a32('b'));
    expect(core.base36(35, 2)).toBe('0z');
    expect(core.base36(1, 6)).toBe('000001');
    expect(core.base36(0xffff_ffff, 3)).toBe('1z141z3'.slice(-3));
    expect(core.artifactModulePath('Info')).toBe('artifacts/Info.ts');
    expect(core.isIdentifier('flavor_text')).toBe(true);
    expect(core.isIdentifier(' $fragments')).toBe(false);
    expect(
      core.cloneFragmentName('SpeciesPreview', {
        id: { kind: 'IntValue', value: '1' },
      }),
    ).toMatch(/^SpeciesPreview_[0-9a-z]{6}$/);
    expect(core.canonicalJson({ b: { kind: 'NullValue' }, a: { kind: 'BooleanValue', value: true } })).toBe(
      '{"a":{"kind":"BooleanValue","value":true},"b":{"kind":"NullValue"}}',
    );
    expect(
      core.canonicalJson({
        kind: 'ListValue',
        values: [
          { kind: 'Variable', name: 'id' },
          { kind: 'EnumValue', value: 'Single' },
          { kind: 'FloatValue', value: '1.5' },
          { kind: 'ObjectValue', fields: { x: { kind: 'StringValue', value: 'y' } } },
        ],
      }),
    ).toContain('"kind":"ListValue"');
  });

  it('exposes working diagnostics helpers', () => {
    const location = { file: 'b.gql', line: 2, column: 1, length: 1 };
    const diagnostic = core.createDiagnostic({
      code: 'FLM1001',
      severity: 'error',
      message: 'boom',
      location,
      hint: 'do this',
      related: [{ message: 'see here', location: { file: 'a.gql', line: 1, column: 1, length: 1 } }],
    });
    expect(core.hasErrors([diagnostic])).toBe(true);
    expect(core.hasErrors([{ ...diagnostic, severity: 'warning' }])).toBe(false);
    expect(core.formatDiagnostic(diagnostic)).toContain('b.gql:2:1 error FLM1001: boom');
    expect(core.formatDiagnostic(diagnostic)).toContain('hint: do this');
    expect(core.formatDiagnostic(diagnostic)).toContain('see here');
    const sorted = core.sortDiagnostics([
      diagnostic,
      { ...diagnostic, code: 'FLM1002', location: { ...location, file: 'a.gql' } },
    ]);
    expect(sorted.map((entry) => entry.code)).toEqual(['FLM1002', 'FLM1001']);
    expect(core.formatDiagnostics(sorted)).toContain('FLM1002');

    const compileError = new core.CompileError([diagnostic]);
    expect(compileError.name).toBe('CompileError');
    expect(compileError.diagnostics).toHaveLength(1);
    expect(compileError.message).toContain('boom');
    expect(new core.ConfigError('FLM2001', 'bad config').code).toBe('FLM2001');
    expect(new core.ConfigError('FLM2004', 'missing').code).toBe('FLM2004');
    expect(new core.SchemaError('bad schema').code).toBe('FLM2002');
    expect(new core.EmitError('bad write').code).toBe('FLM2003');
  });

  it('exposes working offset, glob and directive helpers', () => {
    expect(core.toPosix('a\\b')).toBe('a/b');
    const index = core.buildLineIndex('a\nbb\nccc');
    expect(core.lineAt(index, 4)).toBe(2);
    expect(core.columnAt(index, 4)).toBe(3);
    expect(core.locationAt('a\nbb\nccc', 'x.gql', 100)).toEqual({
      file: 'x.gql',
      line: 3,
      column: 4,
      length: 1,
    });
    expect(core.nodeRange({ loc: { start: 1, end: 2 } }, 'abc')).toEqual({ start: 1, end: 2 });
    expect(core.expandBraces('a{b,c}')).toEqual(['ab', 'ac']);
    expect(core.matchesGlob('**/*.gql', 'src/a.gql')).toBe(true);
    expect(core.globToRegExp('*.gql').test('a.gql')).toBe(true);
    expect(core.matchesAny(['**/*.gql', '!**/skip.gql'], 'skip.gql')).toBe(false);
    expect(core.compilerVersionMajor()).toBe('0');
    expect(core.SUPPORTED_DIRECTIVES).toContain('loading');
    expect(core.RESERVED_DIRECTIVES).toContain('refetchable');
    expect(core.PASS_THROUGH_DIRECTIVES).toEqual(['include', 'skip', 'defer', 'stream']);
    expect(core.BUILT_IN_SCALARS['Int']).toBe('number');
    expect(core.DEFAULT_INCLUDE[0]).toContain('src/**/*');
    expect(core.DEFAULT_EXCLUDE).toContain('<runtimeDir>/**');
    expect(core.CONFIG_FILE_NAMES).toEqual(['flamme.config.ts', 'graphql.config.ts']);
    expect(core.DEFAULT_RUNTIME_DIR).toBe('.flamme');
    expect(core.version).toBe(core.COMPILER_VERSION);
    expect(core.RUNTIME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('exposes working schema helpers', () => {
    const sdl = 'type Query { a: Int! }';
    expect(core.mergeDirectiveDefinitions(sdl)).toContain('directive @loading');
    const withKey = core.mergeDirectiveDefinitions('directive @key(fields: [String!]!) on OBJECT');
    expect(withKey.match(/directive @key/g)).toHaveLength(1);
    expect(withKey).toContain('directive @list');
    expect(core.hasDirectiveDefinition('directive @key(fields: [String!]!) on OBJECT', 'key')).toBe(true);
    expect(core.hasDirectiveDefinition(sdl, 'key')).toBe(false);
    const index = core.buildSchemaIndex(sdl, {}, 'schema.graphql');
    expect(index.hash).toHaveLength(64);
    expect(index.possibleTypes['Query']).toEqual(['Query']);
    expect(index.isEmbedded('Query')).toBe(true);
    const keyed = core.buildSchemaIndex('type Query { t: Thing! }\ntype Thing { id: ID! }', {});
    expect(keyed.isEmbedded('Thing')).toBe(false);
    expect(keyed.keyFieldsForType('Thing')).toEqual(['id']);
    expect(index.fieldType('Query', 'a')?.toString()).toBe('Int!');
    expect(index.fieldType('Query', 'missing')).toBeUndefined();
    expect(index.namedType('Query')?.name).toBe('Query');
    const fieldType = index.fieldType('Query', 'a');
    expect(fieldType === undefined ? 'missing' : core.typeRefString(fieldType)).toBe('Int!');
    expect(fieldType === undefined ? -1 : core.listDepth(fieldType)).toBe(0);
    expect(fieldType === undefined ? true : core.isNullableType(fieldType)).toBe(false);
    expect(fieldType === undefined ? 'missing' : core.namedTypeOf(fieldType).name).toBe('Int');
    // one banner convention: the generated modules open with the same line every other
    // emitted file opens with (`packages/core/test/banner.test.ts` pins the exact text)
    expect(core.emitEnums(index)).toContain('automatically generated by Flamme');
    expect(core.emitInputs(index)).toContain('automatically generated by Flamme');
    expect(core.emitTsconfig()).toContain('$flamme/*');
    expect(core.emitSchemaFile(index)).toContain('directive @loading');
  });
});
