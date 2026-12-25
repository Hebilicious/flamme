/**
 * A1: `--config <path outside the cwd>` must operate on the project the config
 * file lives in. The project directory is derived from the resolved config
 * file's location, never from the process cwd.
 */

import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

function snapshot(project: CliFixture): Promise<Record<string, string>> {
  return project.snapshot();
}

function projectA(): Promise<CliFixture> {
  return fixture({
    'src/FromA.gql': 'query FromA { species(id: 1) { id name } }\n',
    'src/Info.gql': null,
  });
}

function projectB(): Promise<CliFixture> {
  return fixture({
    'src/FromB.gql': 'query FromB { species(id: 1) { id name } }\n',
    'src/Info.gql': null,
  });
}

describe('generate --config outside the cwd', () => {
  it("generates the config file's project and leaves the cwd project untouched", async () => {
    const a = await projectA();
    const b = await projectB();
    const before = await snapshot(b);

    expect(await run(['generate', '--config', join(a.root, 'flamme.config.ts')], b.io)).toBe(0);

    expect(await a.exists('.flamme/artifacts/FromA.ts')).toBe(true);
    expect(await a.exists('.flamme/artifacts/FromB.ts')).toBe(false);
    const parsed: { readonly written: readonly string[] } = JSON.parse(b.out.join('\n'));
    expect(parsed.written).toContain('.flamme/artifacts/FromA.ts');
    expect(await b.exists('.flamme')).toBe(false);
    expect(await snapshot(b)).toEqual(before);
  });

  it("check --config outside the cwd reads only the config file's project", async () => {
    const a = await projectA();
    const b = await fixture({
      'src/Broken.gql': 'query Broken { nope }\n',
      'src/Info.gql': null,
    });
    const before = await snapshot(b);

    expect(await run(['check', '--config', join(a.root, 'flamme.config.ts')], b.io)).toBe(0);
    expect(b.err).toEqual([]);
    expect(JSON.parse(b.out.join('\n'))).toEqual({ ok: true, documents: 1, diagnostics: [] });
    expect(await snapshot(b)).toEqual(before);
  });
});
