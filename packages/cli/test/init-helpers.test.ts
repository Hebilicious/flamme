import { describe, expect, it } from 'vitest';

import { ConfigError } from '@flamme-graphql/core';

import {
  addExtendsEntry,
  addGitignoreEntry,
  addVolarPluginEntry,
  diffLines,
  INIT_TSCONFIG_EXTENDS,
  INIT_VOLAR_PLUGIN,
  isVolarVueProject,
  type InitChange,
} from '../src/commands/init.js';

const ENTRY = INIT_TSCONFIG_EXTENDS;

describe('addExtendsEntry', () => {
  it('switches a string extends to the array form', () => {
    const before = `{\n  "extends": "./tsconfig.base.json",\n  "compilerOptions": {}\n}\n`;
    const after = addExtendsEntry(before, ENTRY);
    expect(after).toContain('"extends": [');
    expect(after).toContain('"./tsconfig.base.json"');
    expect(after).toContain(`"${ENTRY}"`);
    expect(after).toContain('"compilerOptions": {}');
    expect(after.endsWith('}\n')).toBe(true);
  });

  it('appends to a single-line array', () => {
    const after = addExtendsEntry(`{"extends": ["a"]}\n`, ENTRY);
    expect(after).toBe(`{"extends": ["a", "${ENTRY}"]}\n`);
  });

  it('fills an empty array', () => {
    expect(addExtendsEntry(`{"extends": []}\n`, ENTRY)).toBe(`{"extends": ["${ENTRY}"]}\n`);
  });

  it('appends to a multiline array, keeping the layout', () => {
    const before = `{\n  "extends": [\n    "a",\n    "b"\n  ]\n}\n`;
    const after = addExtendsEntry(before, ENTRY);
    expect(after).toContain('    "a",\n    "b",\n');
    expect(after).toContain(`    "${ENTRY}"\n  ]`);
  });

  it('is a no-op when the entry is already there', () => {
    const before = `{\n  "extends": ["${ENTRY}"]\n}\n`;
    expect(addExtendsEntry(before, ENTRY)).toBe(before);
  });

  it('inserts an extends property when there is none', () => {
    const after = addExtendsEntry(`{\n  "compilerOptions": {}\n}\n`, ENTRY);
    expect(after).toBe(`{\n  "extends": ["${ENTRY}"],\n  "compilerOptions": {}\n}\n`);
  });

  it('inserts into an empty object without a trailing comma', () => {
    expect(addExtendsEntry(`{}\n`, ENTRY)).toBe(`{\n  "extends": ["${ENTRY}"]\n}\n`);
  });

  it('refuses a tsconfig that is not a JSON object', () => {
    expect(() => addExtendsEntry('[]', ENTRY)).toThrow(ConfigError);
  });
});

describe('addGitignoreEntry', () => {
  it('creates the entry for an empty gitignore', () => {
    expect(addGitignoreEntry('')).toBe('.flamme/\n');
  });

  it('appends to a gitignore without a trailing newline', () => {
    expect(addGitignoreEntry('node_modules')).toBe('node_modules\n.flamme/\n');
  });

  it('treats a bare .flamme line as already ignored', () => {
    const before = 'node_modules\n.flamme\n';
    expect(addGitignoreEntry(before)).toBe(before);
  });
});

describe('diffLines', () => {
  it('renders a new file against /dev/null', () => {
    const change: InitChange = {
      path: 'flamme.config.ts',
      kind: 'create',
      before: '',
      after: 'a\nb\n',
    };
    expect(diffLines(change)).toEqual(['--- /dev/null', '+++ b/flamme.config.ts', '+a', '+b']);
  });

  it('renders an edit with context, removals and additions', () => {
    const change: InitChange = {
      path: 'tsconfig.json',
      kind: 'update',
      before: '{\n  "a": 1,\n  "b": 2,\n  "c": 3,\n  "d": 4\n}\n',
      after: '{\n  "a": 1,\n  "b": 2,\n  "c": 30,\n  "d": 4\n}\n',
    };
    expect(diffLines(change)).toEqual([
      '--- a/tsconfig.json',
      '+++ b/tsconfig.json',
      '   "a": 1,',
      '   "b": 2,',
      '-  "c": 3,',
      '+  "c": 30,',
      '   "d": 4',
      ' }',
    ]);
  });
});

describe('isVolarVueProject', () => {
  it('returns true for Vue projects on TypeScript 5.x, 6.x, or vue-tsc without @vue/content-mapper', () => {
    expect(
      isVolarVueProject({
        dependencies: { vue: '^3.5.13' },
        devDependencies: { typescript: '^5.9.3' },
      }),
    ).toBe(true);
    expect(
      isVolarVueProject({
        dependencies: { vue: '^3.5.13' },
        devDependencies: { typescript: '6.0.3' },
      }),
    ).toBe(true);
    expect(isVolarVueProject({ devDependencies: { 'vue-tsc': '^3.4.5' } })).toBe(true);
    expect(isVolarVueProject(undefined, '{\n  "vueCompilerOptions": { "target": 3.5 }\n}\n')).toBe(
      true,
    );
  });

  it('handles upper-bound ranges like <7.1 and installed node_modules typescript versions', () => {
    expect(
      isVolarVueProject({
        dependencies: { vue: '^3.5.13' },
        devDependencies: { typescript: '<7.1' },
      }),
    ).toBe(true);
    expect(
      isVolarVueProject(
        { dependencies: { vue: '^3.5.13' }, devDependencies: { typescript: 'catalog:' } },
        undefined,
        '5.9.3',
      ),
    ).toBe(true);
    expect(
      isVolarVueProject(
        { dependencies: { vue: '^3.5.13' }, devDependencies: { typescript: 'catalog:' } },
        undefined,
        '7.1.2',
      ),
    ).toBe(false);
  });

  it('returns false for TypeScript 7.1+ content-mapper projects and non-Vue projects', () => {
    expect(
      isVolarVueProject({
        dependencies: { vue: '^3.6.0-rc.20' },
        devDependencies: { typescript: '7.1.2', '@vue/content-mapper': '4.0.0-alpha.15' },
      }),
    ).toBe(false);
    expect(
      isVolarVueProject(
        { dependencies: { vue: '^3.5.13' }, devDependencies: { typescript: '^5.9.3' } },
        '{"contentMappers":[{"package":"@vue/content-mapper"}]}',
      ),
    ).toBe(false);
    expect(isVolarVueProject({ devDependencies: { typescript: '^5.9.3' } })).toBe(false);
    expect(isVolarVueProject(undefined)).toBe(false);
  });
});

describe('addVolarPluginEntry', () => {
  it('adds vueCompilerOptions.plugins while leaving compilerOptions.plugins untouched', () => {
    const before = `{\n  "compilerOptions": {\n    "plugins": [{ "name": "ts-plugin" }]\n  }\n}\n`;
    const after = addVolarPluginEntry(before);
    expect(JSON.parse(after)).toEqual({
      compilerOptions: { plugins: [{ name: 'ts-plugin' }] },
      vueCompilerOptions: { plugins: [INIT_VOLAR_PLUGIN] },
    });
    expect(addVolarPluginEntry(after)).toBe(after);
  });

  it('appends to an existing vueCompilerOptions.plugins array or adds plugins to existing vueCompilerOptions', () => {
    const withPlugins = `{\n  "vueCompilerOptions": {\n    "plugins": ["other-plugin"]\n  }\n}\n`;
    expect(JSON.parse(addVolarPluginEntry(withPlugins))).toEqual({
      vueCompilerOptions: { plugins: ['other-plugin', INIT_VOLAR_PLUGIN] },
    });

    const withoutPlugins = `{\n  "vueCompilerOptions": {\n    "target": 3.5\n  }\n}\n`;
    expect(JSON.parse(addVolarPluginEntry(withoutPlugins))).toEqual({
      vueCompilerOptions: { target: 3.5, plugins: [INIT_VOLAR_PLUGIN] },
    });
  });

  it('handles trailing line comments and strings with commas inside vueCompilerOptions.plugins without corrupting JSONC', () => {
    const before = `{\n  "compilerOptions": {\n    "strict": true\n  }\n  // trailing note\n}\n`;
    const after = addVolarPluginEntry(before);
    expect(after).toContain(`"plugins": ["${INIT_VOLAR_PLUGIN}"]`);
    expect(after).toContain('// trailing note');
    expect(after).not.toContain('// trailing note,');

    const withArrayComment = [
      '{',
      '  "vueCompilerOptions": {',
      '    "plugins": [',
      '      "other,plugin" // keep this comment',
      '    ]',
      '  }',
      '}',
      '',
    ].join('\n');
    const updatedArray = addVolarPluginEntry(withArrayComment);
    expect(updatedArray).toContain('"other,plugin",');
    expect(updatedArray).toContain('// keep this comment');
    expect(updatedArray).not.toContain('// keep this comment,');
    expect(updatedArray).toContain(`"${INIT_VOLAR_PLUGIN}"`);
    expect(addVolarPluginEntry(updatedArray)).toBe(updatedArray);

    const commentOnlyArray = `{\n  "vueCompilerOptions": {\n    "plugins": [/* temporarily disabled */]\n  }\n}\n`;
    const withCommentPreserved = addVolarPluginEntry(commentOnlyArray);
    expect(withCommentPreserved).toContain('/* temporarily disabled */');
    expect(withCommentPreserved).toContain(`"${INIT_VOLAR_PLUGIN}"`);
    expect(addVolarPluginEntry(withCommentPreserved)).toBe(withCommentPreserved);

    const malformedArray = '{"vueCompilerOptions":{"plugins":[}}';
    expect(addVolarPluginEntry(malformedArray)).toBe(malformedArray);
  });
});
