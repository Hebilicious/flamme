import { describe, expect, it } from 'vitest';

import { BUILT_IN_SCALARS, CONFIG_FILE_NAMES, DEFAULT_EXCLUDE } from '../src/config.js';
import { COMPILER_VERSION, GENERATED_BANNER, RUNTIME_VERSION } from '../src/generated.js';
import { expandBraces, globToRegExp, matchesGlob } from '../src/glob.js';
import * as core from '../src/index.js';
import {
  artifactModulePath,
  canonicalJson,
  cloneFragmentName,
  isIdentifier,
} from '../src/naming.js';
import { buildLineIndex, columnAt, lineAt, locationAt, nodeRange } from '../src/offsets.js';
import { PLUGIN_ERROR_CODE } from '../src/plugins/index.js';
import { compileFixture } from './harness.js';

/**
 * Every **value** `../src/index.ts` exports, which is what `Object.keys` sees: a
 * type-only export is erased before the module is loaded. The list is compared for
 * equality, so an export added to the barrel has to be added here too, and an
 * undocumented one fails the run.
 */
const VALUES = [
  'DEFAULT_DOCUMENT_EXTENSIONS',
  'DEFAULT_INCLUDE',
  'DEFAULT_RUNTIME_DIR',
  'INTROSPECTION_QUERY',
  'LAYOUT_MODULE_FILE',
  'PAGE_MODULE_FILE',
  'RUNTIME_CAPABILITY_DEFINES',
  'analyzeDocumentCardinality',
  'analyzeOperationsDiff',
  'analyzeSchemaImpact',
  'analyzeSchemaUsage',
  'analyzeVueSfc',
  'base36',
  'clientConfig',
  'clientsOf',
  'compileDocuments',
  'compileProject',
  'createCompilerHost',
  'createDiagnostic',
  'createVueAnalyzer',
  'declarationSidecarPath',
  'defineConfig',
  'definePlugin',
  'documentExtensionsOf',
  'documentFileNames',
  'emitDeclarations',
  'emitProject',
  'emitProjectDeclaration',
  'emitTsconfig',
  'explainDocumentOf',
  'extractProject',
  'findConfigFile',
  'findReferences',
  'fnv1a32',
  'formatDiagnostic',
  'formatDiagnostics',
  'fragmentImportViolation',
  'generate',
  'generateDocumentFixture',
  'hasDocumentExtension',
  'isMultiClient',
  'hasErrors',
  'hasRuntimeModuleImport',
  'hashDocument',
  'inspectRuntimeCapabilities',
  'loadConfig',
  'loadNativeModule',
  'matchesAny',
  'matchesSchemaPath',
  'mergeProjectRuntimeCapabilities',
  'missingCompilerMessage',
  'nativeConfig',
  'nativeModuleBuilt',
  'nativeModulePath',
  'parseRuntimeCapabilities',
  'readSchemaSourceForCompiler',
  'renderDeclarations',
  'resolveConfig',
  'resolveEffectiveBuildCapabilities',
  'resolveFragmentOwner',
  'resolveFragmentOwnerFromDisk',
  'resolvePageModule',
  'runtimeDirRelative',
  'scanCode',
  'scanProjectRuntimeCapabilities',
  'sortDiagnostics',
  'toPosix',
  'version',
  'walkFiles',
] as const;

/** The error classes, also values. */
const CLASSES = [
  'CompileError',
  'ConfigError',
  'EmitError',
  'GitError',
  'ManifestError',
  'SchemaError',
] as const;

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
    expect(exported).toEqual([...VALUES, ...CLASSES].toSorted());
  });

  it('exposes working naming helpers', () => {
    expect(core.fnv1a32('')).toBe(2_166_136_261);
    expect(core.fnv1a32('flamme')).toBe(core.fnv1a32('flamme'));
    expect(core.fnv1a32('a')).not.toBe(core.fnv1a32('b'));
    expect(core.base36(35, 2)).toBe('0z');
    expect(core.base36(1, 6)).toBe('000001');
    expect(core.base36(0xffff_ffff, 3)).toBe('1z141z3'.slice(-3));
    expect(artifactModulePath('Info')).toBe('artifacts/Info.ts');
    expect(isIdentifier('flavor_text')).toBe(true);
    expect(isIdentifier(' $fragments')).toBe(false);
    expect(
      cloneFragmentName('SpeciesPreview', {
        id: { kind: 'IntValue', value: '1' },
      }),
    ).toMatch(/^SpeciesPreview_[0-9a-z]{6}$/);
    expect(
      canonicalJson({ b: { kind: 'NullValue' }, a: { kind: 'BooleanValue', value: true } }),
    ).toBe('{"a":{"kind":"BooleanValue","value":true},"b":{"kind":"NullValue"}}');
    expect(
      canonicalJson({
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
      related: [
        { message: 'see here', location: { file: 'a.gql', line: 1, column: 1, length: 1 } },
      ],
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
    const index = buildLineIndex('a\nbb\nccc');
    expect(lineAt(index, 4)).toBe(2);
    expect(columnAt(index, 4)).toBe(3);
    expect(locationAt('a\nbb\nccc', 'x.gql', 100)).toEqual({
      file: 'x.gql',
      line: 3,
      column: 4,
      length: 1,
    });
    expect(nodeRange({ loc: { start: 1, end: 2 } }, 'abc')).toEqual({ start: 1, end: 2 });
    expect(expandBraces('a{b,c}')).toEqual(['ab', 'ac']);
    expect(matchesGlob('**/*.gql', 'src/a.gql')).toBe(true);
    expect(globToRegExp('*.gql').test('a.gql')).toBe(true);
    expect(core.matchesAny(['**/*.gql', '!**/skip.gql'], 'skip.gql')).toBe(false);
    expect(BUILT_IN_SCALARS['Int']).toBe('number');
    expect(core.DEFAULT_INCLUDE[0]).toContain('src/**/*');
    expect(DEFAULT_EXCLUDE).toContain('<runtimeDir>/**');
    expect(CONFIG_FILE_NAMES).toEqual(['flamme.config.ts', 'graphql.config.ts']);
    expect(core.DEFAULT_RUNTIME_DIR).toBe('.flamme');
    expect(core.DEFAULT_DOCUMENT_EXTENSIONS).toEqual(['.gql', '.graphql']);
    expect(PLUGIN_ERROR_CODE).toBe('FLM2005');
    expect(GENERATED_BANNER).toContain('automatically generated by Flamme');
    expect(core.version).toBe(COMPILER_VERSION);
    expect(RUNTIME_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('exposes the schema source and the generated schema modules', async () => {
    const compiled = await compileFixture({
      'schema.graphql': SPECIES_SCHEMA,
      'src/T.gql': 'query T { species(id: 1) { id } }',
    });
    try {
      expect(compiled.file('graphql/enums.ts')).toContain('export type Type$options =');
      expect(compiled.file('graphql/inputs.ts')).toContain('export interface SpeciesFilter');
      expect(compiled.file('graphql/inputs.ts')).toContain(
        'readonly types?: ReadonlyArray<Type$options> | null;',
      );
      expect(compiled.file('graphql/enums.ts')).toContain('automatically generated by Flamme');
      expect(compiled.file('graphql/inputs.ts')).toContain('automatically generated by Flamme');
      expect(compiled.file('schema.graphql')).toContain('directive @loading');
      expect(core.emitTsconfig()).toContain('$flamme/*');
      expect(compiled.file('tsconfig.json')).toContain('$flamme/*');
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
