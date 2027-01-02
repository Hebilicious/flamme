import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import {
  coreIsBuilt,
  createFixture,
  FIXTURE_SCHEMA,
  type CliFixture,
  type FixtureOverrides,
} from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

const BARE: FixtureOverrides = {
  'flamme.config.ts': null,
  'tsconfig.json': null,
  '.gitignore': null,
};

const TSCONFIG_STRING = `{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "strict": true
  }
}
`;

describe('init', () => {
  it('creates the config, tsconfig extends entry, and gitignore line and prints JSON', async () => {
    const project = await fixture(BARE);
    expect(await run(['init'], project.io)).toBe(0);

    const config = await project.read('flamme.config.ts');
    expect(config).toContain('defineConfig(');
    expect(config).toContain("from '@flamme-graphql/core'");
    expect(config).toContain('// schemaPath:');
    expect(config).toMatch(/export default/);

    expect(await project.read('tsconfig.json')).toContain('"./.flamme/tsconfig.json"');
    expect(await project.read('.gitignore')).toBe('.flamme/\n');

    expect(JSON.parse(project.out.join('\n'))).toEqual({
      dryRun: false,
      changes: [
        { path: 'flamme.config.ts', kind: 'create' },
        { path: 'tsconfig.json', kind: 'create' },
        { path: '.gitignore', kind: 'create' },
      ],
    });
  });

  it('is idempotent: a second run changes nothing', async () => {
    const project = await fixture(BARE);
    expect(await run(['init'], project.io)).toBe(0);
    const files = ['flamme.config.ts', 'tsconfig.json', '.gitignore'];
    const before = await Promise.all(
      files.map(async (file) => ({
        file,
        text: await project.read(file),
        mtime: (await stat(join(project.root, file))).mtimeMs,
      })),
    );

    project.clear();
    expect(await run(['init'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toEqual({ dryRun: false, changes: [] });
    const after = await Promise.all(
      files.map(async (file) => ({
        file,
        text: await project.read(file),
        mtime: (await stat(join(project.root, file))).mtimeMs,
      })),
    );
    for (const [index, entry] of after.entries()) {
      const previous = before[index];
      expect(`${entry.file}: ${entry.text}`).toBe(`${entry.file}: ${previous?.text}`);
      expect(`${entry.file}: ${entry.mtime}`).toBe(`${entry.file}: ${previous?.mtime}`);
    }
  });

  it('--dry-run returns diffs and writes nothing, and formats cleanly under --human', async () => {
    const project = await fixture(BARE);
    expect(await run(['init', '--dry-run', '--human'], project.io)).toBe(0);

    const text = project.out.join('\n');
    expect(text).toContain('+++ b/flamme.config.ts');
    expect(text).toContain('+++ b/tsconfig.json');
    expect(text).toContain('+++ b/.gitignore');
    expect(text).toContain('--- /dev/null');
    expect(text).toContain('./.flamme/tsconfig.json');
    expect(text).toContain('nothing was written');

    expect(await project.exists('flamme.config.ts')).toBe(false);
    expect(await project.exists('tsconfig.json')).toBe(false);
    expect(await project.exists('.gitignore')).toBe(false);
  });

  it('wires vueCompilerOptions.plugins for Vue 3.5 + TypeScript < 7.1 projects and stays idempotent', async () => {
    const project = await fixture({
      ...BARE,
      'package.json': JSON.stringify(
        {
          name: 'vue35-app',
          dependencies: { vue: '^3.5.13' },
          devDependencies: { typescript: '^5.9.3', 'vue-tsc': '^3.4.5' },
        },
        null,
        2,
      ),
      'tsconfig.json': TSCONFIG_STRING,
    });
    expect(await run(['init'], project.io)).toBe(0);
    expect(JSON.parse(await project.read('tsconfig.json'))).toEqual({
      extends: ['./tsconfig.base.json', './.flamme/tsconfig.json'],
      compilerOptions: { strict: true },
      vueCompilerOptions: { plugins: ['@flamme-graphql/vue/volar'] },
    });

    project.clear();
    expect(await run(['init'], project.io)).toBe(0);
    expect(JSON.parse(project.out.join('\n'))).toEqual({ dryRun: false, changes: [] });
  });

  it('does not add vueCompilerOptions.plugins on TypeScript 7.1+ projects', async () => {
    const project = await fixture({
      ...BARE,
      'package.json': JSON.stringify(
        {
          name: 'vue36-ts71-app',
          dependencies: { vue: '3.6.0-rc.20' },
          devDependencies: { typescript: '7.1.2', '@vue/content-mapper': '4.0.0-alpha.15' },
        },
        null,
        2,
      ),
    });
    expect(await run(['init'], project.io)).toBe(0);
    const tsconfig = await project.read('tsconfig.json');
    expect(tsconfig).not.toContain('vueCompilerOptions');
  });

  it('preserves a string extends entry by switching to the array form', async () => {
    const project = await fixture({ ...BARE, 'tsconfig.json': TSCONFIG_STRING });
    expect(await run(['init'], project.io)).toBe(0);
    const text = await project.read('tsconfig.json');
    expect(text).toContain('"extends": [');
    expect(text).toContain('"./tsconfig.base.json"');
    expect(text).toContain('"./.flamme/tsconfig.json"');
    expect(text).toContain('"strict": true');
  });

  it('appends to an existing extends array', async () => {
    const project = await fixture({
      ...BARE,
      'tsconfig.json': `{
  "extends": ["@vue/tsconfig/tsconfig.dom.json"],
  "compilerOptions": {}
}
`,
    });
    expect(await run(['init'], project.io)).toBe(0);
    const text = await project.read('tsconfig.json');
    expect(text).toContain('"@vue/tsconfig/tsconfig.dom.json"');
    expect(text).toContain('"./.flamme/tsconfig.json"');
    expect(text.match(/\.flamme\/tsconfig\.json/g)).toHaveLength(1);
  });

  it('keeps an existing config file untouched and appends to an existing .gitignore', async () => {
    const project = await fixture({
      ...BARE,
      'flamme.config.ts': 'export default { schemaPath: "./schema.graphql" };\n',
      '.gitignore': 'node_modules',
    });
    expect(await run(['init'], project.io)).toBe(0);
    expect(await project.read('flamme.config.ts')).toBe(
      'export default { schemaPath: "./schema.graphql" };\n',
    );
    expect(await project.read('.gitignore')).toBe('node_modules\n.flamme/\n');
  });

  it('formats created and already-initialized outcomes under --human', async () => {
    const project = await fixture(BARE);
    expect(await run(['init', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toContain('flamme: created flamme.config.ts');

    project.clear();
    expect(await run(['init', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toBe('flamme: already initialized; nothing to write.');
  });

  it.skipIf(!coreIsBuilt())(
    'writes a config core can load, so generate works straight after init',
    async () => {
      const project = await fixture();
      expect(await run(['generate'], project.io)).toBe(0);
      await project.write('schema.graphql', FIXTURE_SCHEMA);
      await project.linkCore();

      project.clear();
      expect(await run(['init'], project.io)).toBe(0);
      project.clear();
      expect(await run(['generate'], project.io)).toBe(0);
      expect(await project.exists('.flamme/artifacts/Info.ts')).toBe(true);
    },
  );
});
