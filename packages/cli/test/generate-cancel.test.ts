import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const distBin = fileURLToPath(new URL('../dist/bin/bin.js', import.meta.url));

const ONE_CLIENT = `schemaPath: './server/schema.graphql', include: ['src/**/*.gql'],`;
const TWO_CLIENTS = `clients: {
    a: { schemaPath: './server/schema.graphql', include: ['src/a/**'] },
    b: { schemaPath: './server/schema.graphql', include: ['src/b/**', 'src/*.gql'] },
  },`;

/** A config whose plugin runs `statement` in `hook`. */
function configWith(
  hook: 'beforeEmit' | 'afterEmit',
  statement: string,
  project = ONE_CLIENT,
): string {
  return `export default {
  ${project}
  plugins: [{ name: 'test:cancel', ${hook}: () => { ${statement}; } }],
};
`;
}

const CANCEL = 'globalThis.cancelGenerate()';
const fixtures: CliFixture[] = [];

async function fixture(config: string): Promise<CliFixture> {
  const created = await createFixture({
    'flamme.config.ts': config,
    'src/a/A.gql': 'query A { species(id: 1) { id } }\n',
    'src/b/B.gql': 'query B { species(id: 1) { id } }\n',
    '.flamme/previous.txt': 'kept',
  });
  fixtures.push(created);
  return created;
}

/** Runs the CLI with a signal that the project's config aborts through `globalThis`. */
async function runCancellable(project: CliFixture, argv: readonly string[]): Promise<number> {
  const controller = new AbortController();
  Reflect.set(globalThis, 'cancelGenerate', () => controller.abort());
  const code = await run(argv, project.io, { signal: controller.signal });
  expect(controller.signal.aborted).toBe(true);
  return code;
}

afterEach(async () => {
  Reflect.deleteProperty(globalThis, 'cancelGenerate');
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

describe('a cancelled generate', () => {
  it.each([
    ['after the compile', ['generate'], configWith('beforeEmit', CANCEL)],
    ['with several clients', ['generate'], configWith('beforeEmit', CANCEL, TWO_CLIENTS)],
    [
      'before --declarations writes',
      ['generate', '--declarations'],
      `${CANCEL};\nexport default { ${ONE_CLIENT} };\n`,
    ],
    [
      'before --force clears the tree',
      ['generate', '--force'],
      `${CANCEL};\nexport default { ${ONE_CLIENT} };\n`,
    ],
  ])('leaves the project unchanged %s', async (_when, argv, config) => {
    const project = await fixture(config);
    const before = await project.snapshot();

    expect(await runCancellable(project, argv)).toBe(130);

    expect(await project.snapshot()).toEqual(before);
  });

  it.each([
    ['once it has started writing', ['generate'], configWith('afterEmit', CANCEL)],
    ['once --force has cleared it', ['generate', '--force'], configWith('beforeEmit', CANCEL)],
  ])('finishes the tree and reports it %s', async (_when, argv, config) => {
    const project = await fixture(config);

    expect(await runCancellable(project, argv)).toBe(0);

    expect(project.out.join('\n')).toContain('.flamme/artifacts/Info.ts');
    expect(await project.exists('.flamme/artifacts/Info.ts')).toBe(true);
  });

  it.skipIf(!existsSync(distBin) || process.platform === 'win32')(
    'writes nothing when the executable is interrupted during the compile',
    async () => {
      const project = await fixture(
        configWith('beforeEmit', "process.kill(process.pid, 'SIGINT')"),
      );
      const before = await project.snapshot();

      await expect(
        execFileAsync(process.execPath, [distBin, 'generate'], { cwd: project.root }),
      ).rejects.toMatchObject({ code: 130 });

      expect(await project.snapshot()).toEqual(before);
    },
  );
});
