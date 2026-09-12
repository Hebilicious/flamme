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

/** The `init` target project: no config file, no tsconfig, no .gitignore yet. */
const BARE: FixtureOverrides = {
  'houdini-vue.config.ts': null,
  'tsconfig.json': null,
  '.gitignore': null,
};

/** A project whose tsconfig already extends something. */
const TSCONFIG_STRING = `{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "strict": true
  }
}
`;

describe('init', () => {
  it('creates the config, the tsconfig extends entry and the gitignore line', async () => {
    const project = await fixture(BARE);
    expect(await run(['init'], project.io)).toBe(0);

    const config = await project.read('houdini-vue.config.ts');
    expect(config).toContain('defineConfig(');
    expect(config).toContain("from '@houdini-vue/core'");
    expect(config).toContain('// schemaPath:');
    expect(config).toMatch(/export default/);

    expect(await project.read('tsconfig.json')).toContain('"./.houdini-vue/tsconfig.json"');

    expect(await project.read('.gitignore')).toBe('.houdini-vue/\n');
    expect(project.out.some((line) => line.includes('houdini-vue.config.ts'))).toBe(true);
  });

  it('is idempotent: a second run changes nothing', async () => {
    const project = await fixture(BARE);
    expect(await run(['init'], project.io)).toBe(0);
    const files = ['houdini-vue.config.ts', 'tsconfig.json', '.gitignore'];
    const before = await Promise.all(
      files.map(async (file) => ({
        file,
        text: await project.read(file),
        mtime: (await stat(join(project.root, file))).mtimeMs,
      })),
    );

    project.clear();
    expect(await run(['init'], project.io)).toBe(0);
    expect(project.out.join('\n')).not.toContain('create');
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

  it('--dry-run prints a diff and writes nothing', async () => {
    const project = await fixture(BARE);
    expect(await run(['init', '--dry-run'], project.io)).toBe(0);

    const text = project.out.join('\n');
    expect(text).toContain('+++ b/houdini-vue.config.ts');
    expect(text).toContain('+++ b/tsconfig.json');
    expect(text).toContain('+++ b/.gitignore');
    expect(text).toContain('--- /dev/null');
    expect(project.out.some((line) => line.includes('./.houdini-vue/tsconfig.json'))).toBe(true);
    expect(text).toContain('nothing was written');

    expect(await project.exists('houdini-vue.config.ts')).toBe(false);
    expect(await project.exists('tsconfig.json')).toBe(false);
    expect(await project.exists('.gitignore')).toBe(false);
  });

  it('preserves a string extends entry by switching to the array form', async () => {
    const project = await fixture({ ...BARE, 'tsconfig.json': TSCONFIG_STRING });
    expect(await run(['init'], project.io)).toBe(0);
    const text = await project.read('tsconfig.json');
    expect(text).toContain('"extends": [');
    expect(text).toContain('"./tsconfig.base.json"');
    expect(text).toContain('"./.houdini-vue/tsconfig.json"');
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
    expect(text).toContain('"./.houdini-vue/tsconfig.json"');
    expect(text.match(/\.houdini-vue\/tsconfig\.json/g)).toHaveLength(1);
  });

  it('keeps an existing config file untouched and appends to an existing .gitignore', async () => {
    const project = await fixture({
      ...BARE,
      'houdini-vue.config.ts': 'export default { schemaPath: "./schema.graphql" };\n',
      '.gitignore': 'node_modules',
    });
    expect(await run(['init'], project.io)).toBe(0);
    expect(await project.read('houdini-vue.config.ts')).toBe(
      'export default { schemaPath: "./schema.graphql" };\n',
    );
    expect(await project.read('.gitignore')).toBe('node_modules\n.houdini-vue/\n');
  });

  // `generate` imports the config file with Node (and vitest transforms it),
  // which needs both a resolvable `@houdini-vue/core` and the generated
  // tsconfig the app tsconfig extends. Both are staged by the test itself.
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
      expect(await project.exists('.houdini-vue/artifacts/Info.ts')).toBe(true);
    },
  );
});
