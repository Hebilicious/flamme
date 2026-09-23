import { describe, expect, it } from 'vitest';

import * as core from '../src/index.js';
import { compileFixture } from './harness.js';

/**
 * Every **value** `../src/index.ts` exports, which is what `Object.keys` sees: a
 * type-only export is erased before the module is loaded. The list is compared for
 * equality, so an export added to the barrel has to be added here too, and an
 * undocumented one fails the run.
 */
const VALUES = [
  'BUILT_IN_SCALARS',
  'COMPILER_VERSION',
  'CONFIG_FILE_NAMES',
  'DEFAULT_DOCUMENT_EXTENSIONS',
  'DEFAULT_EXCLUDE',
  'DEFAULT_INCLUDE',
  'DEFAULT_LAYOUT_DOCUMENT_FILE',
  'DEFAULT_PAGE_DOCUMENT_FILE',
  'DEFAULT_RUNTIME_DIR',
  'GENERATED_BANNER',
  'INTROSPECTION_QUERY',
  'LAYOUT_MODULE_FILE',
  'PAGE_EXPORT_NAME',
  'PAGE_MODULE_FILE',
  'PLUGIN_ERROR_CODE',
  'RUNTIME_VERSION',
  'analyzeVueSfc',
  'artifactModulePath',
  'artifactTypeNames',
  'base36',
  'buildLineIndex',
  'canonicalJson',
  'cloneFragmentName',
  'claimingClients',
  'clientConfig',
  'clientOwnershipDiagnostics',
  'clientRuntimeDirName',
  'clientsOf',
  'columnAt',
  'compileDocuments',
  'compileProject',
  'createCompilerHost',
  'createDiagnostic',
  'createVueAnalyzer',
  'defineConfig',
  'definePlugin',
  'documentCandidatesOf',
  'documentExtensionsOf',
  'documentFileNames',
  'emitProject',
  'emitTsconfig',
  'expandBraces',
  'explainDocument',
  'explainDocumentOf',
  'extractProject',
  'findConfigFile',
  'findFragmentReferences',
  'findReferences',
  'fnv1a32',
  'formatDiagnostic',
  'formatDiagnostics',
  'generate',
  'globToRegExp',
  'hasDocumentExtension',
  'isMultiClient',
  'hasErrors',
  'hashDocument',
  'isIdentifier',
  'isIncluded',
  'lineAt',
  'loadConfig',
  'loadNativeModule',
  'locationAt',
  'matchesAny',
  'matchesGlob',
  'missingCompilerMessage',
  'nativeLoadFailure',
  'nativeModuleBuilt',
  'nativeModulePath',
  'nodeRange',
  'pageModuleRole',
  'readSchemaSourceForCompiler',
  'relativePath',
  'resolveConfig',
  'resolvePageModule',
  'runtimeDirRelative',
  'scanCode',
  'sortDiagnostics',
  'toPosix',
  'unescapeTemplate',
  'version',
  'walkAst',
  'walkFiles',
] as const;

/** The error classes, also values. */
const CLASSES = ['CompileError', 'ConfigError', 'EmitError', 'SchemaError'] as const;

/** One schema with an enum and an input object, so the generated modules have content. */
const SPECIES_SCHEMA = `type Query {
  species(id: Int!): Species
  search(filter: SpeciesFilter): [Species!]!
}
type Species { id: Int! name: String! favorite: Boolean! sprites: SpeciesSprites! }
type SpeciesSprites { front: String! back: String }
type Mutation { toggle(id: Int!): Species }
input SpeciesFilter { name: String types: [Type!] }
enum Type { Grass Fire }
`;

describe('public API', () => {
  it('exports the documented surface, and nothing else', () => {
    const exported = Object.keys(core).toSorted();
    for (const name of VALUES) {
      expect(exported).toContain(name);
    }
    for (const name of CLASSES) {
      expect(exported).toContain(name);
    }
    // no unexpected extra export: the list above is the whole runtime surface
    expect(exported).toEqual([...VALUES, ...CLASSES].toSorted());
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

  it('exposes working offset, glob and config helpers', () => {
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
    expect(core.BUILT_IN_SCALARS['Int']).toBe('number');
    expect(core.DEFAULT_INCLUDE[0]).toContain('src/**/*');
    expect(core.DEFAULT_EXCLUDE).toContain('<runtimeDir>/**');
    expect(core.CONFIG_FILE_NAMES).toEqual(['flamme.config.ts', 'graphql.config.ts']);
    expect(core.DEFAULT_RUNTIME_DIR).toBe('.flamme');
    expect(core.DEFAULT_DOCUMENT_EXTENSIONS).toEqual(['.gql', '.graphql']);
    expect(core.PLUGIN_ERROR_CODE).toBe('FLM2005');
    expect(core.GENERATED_BANNER).toContain('automatically generated by Flamme');
    expect(core.version).toBe(core.COMPILER_VERSION);
    expect(core.RUNTIME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    // Dropped: `compilerVersionMajor`, `SUPPORTED_DIRECTIVES`, `RESERVED_DIRECTIVES`
    // and `PASS_THROUGH_DIRECTIVES` are no longer exported by anything in `src`: the
    // directive tables live in the Rust compiler.
  });

  it('exposes the schema source and the generated schema modules', async () => {
    const compiled = await compileFixture({
      'schema.graphql': SPECIES_SCHEMA,
      'src/T.gql': 'query T { species(id: 1) { id } }',
    });
    try {
      // the compiler's schema surface, as the tree carries it
      expect(compiled.file('graphql/enums.ts')).toContain('export type Type$options =');
      expect(compiled.file('graphql/inputs.ts')).toContain('export interface SpeciesFilter');
      expect(compiled.file('graphql/inputs.ts')).toContain(
        'readonly types?: ReadonlyArray<Type$options> | null;',
      );
      // one banner convention: the generated modules open with the same line every other
      // emitted file opens with (`packages/core/test/banner.test.ts` pins the exact text)
      expect(compiled.file('graphql/enums.ts')).toContain('automatically generated by Flamme');
      expect(compiled.file('graphql/inputs.ts')).toContain('automatically generated by Flamme');
      expect(compiled.file('schema.graphql')).toContain('directive @loading');
      expect(core.emitTsconfig()).toContain('$flamme/*');
      expect(compiled.file('tsconfig.json')).toContain('$flamme/*');
      // the sourcing half the TypeScript package still owns
      expect(core.INTROSPECTION_QUERY).toContain('query IntrospectionQuery');
      const source = await core.readSchemaSourceForCompiler({
        projectDir: compiled.config.projectDir,
        schemaPath: './schema.graphql',
      });
      expect(source.sdl).toContain('input SpeciesFilter');
      expect(source.file.endsWith('/schema.graphql')).toBe(true);
    } finally {
      await compiled.dispose();
    }
  });
});
