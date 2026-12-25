/**
 * A `config` plugin hook that throws is a plugin failure (`FLM2005`), not a
 * config-file failure (`FLM2001`): the file loaded fine, the plugin did not. The
 * CLI must name the plugin and its hook and exit like any other compile failure,
 * so a caller is not sent looking for a missing `flamme.config.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((project) => project.dispose()));
});

/** The fixture config, with one plugin whose `config` hook throws. */
const BROKEN_CONFIG = `export default {
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
  plugins: [{ name: 'broken-config', config() { throw new Error('kaboom') } }],
};
`;

async function brokenProject(): Promise<CliFixture> {
  const project = await createFixture({ 'flamme.config.ts': BROKEN_CONFIG });
  fixtures.push(project);
  return project;
}

describe('a throwing config hook', () => {
  it('fails generate with FLM2005 naming the plugin', async () => {
    const project = await brokenProject();

    expect(await run(['generate'], project.io)).toBe(1);
    const text = [...project.out, ...project.err].join('\n');
    expect(text).toContain('FLM2005');
    expect(text).toContain('broken-config');
    expect(text).toContain('config');
    expect(text).toContain('kaboom');
    expect(text).not.toContain('FLM2001');
    expect(text).not.toContain('internal error');
    await expect(project.exists('.flamme/manifest.json')).resolves.toBe(false);
  });

  it('fails check with FLM2005 too', async () => {
    const project = await brokenProject();

    expect(await run(['check'], project.io)).toBe(1);
    const text = [...project.out, ...project.err].join('\n');
    expect(text).toContain('FLM2005');
    expect(text).toContain('broken-config');
    expect(text).not.toContain('FLM2001');
  });

  it('still names the requested client in the check report', async () => {
    const project = await brokenProject();

    expect(await run(['check', '--client', 'shop'], project.io)).toBe(1);
    expect(JSON.parse(project.out.join('\n'))).toMatchObject({
      ok: false,
      client: 'shop',
      diagnostics: [{ code: 'FLM2005' }],
    });
  });
});
