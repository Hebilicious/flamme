import { describe, expect, it } from 'vitest';

import { ConfigError } from '@houdini-vue/core';

import {
  addExtendsEntry,
  addGitignoreEntry,
  diffLines,
  INIT_TSCONFIG_EXTENDS,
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
    expect(addGitignoreEntry('')).toBe('.houdini-vue/\n');
  });

  it('appends to a gitignore without a trailing newline', () => {
    expect(addGitignoreEntry('node_modules')).toBe('node_modules\n.houdini-vue/\n');
  });

  it('treats a bare .houdini-vue line as already ignored', () => {
    const before = 'node_modules\n.houdini-vue\n';
    expect(addGitignoreEntry(before)).toBe(before);
  });
});

describe('diffLines', () => {
  it('renders a new file against /dev/null', () => {
    const change: InitChange = {
      path: 'houdini-vue.config.ts',
      kind: 'create',
      before: '',
      after: 'a\nb\n',
    };
    expect(diffLines(change)).toEqual(['--- /dev/null', '+++ b/houdini-vue.config.ts', '+a', '+b']);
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
