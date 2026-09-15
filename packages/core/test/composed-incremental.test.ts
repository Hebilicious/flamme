/**
 * The composed-route incremental contract: a run that plans composed documents
 * compiles twice, and the tree it lands is the union of both passes.
 *
 * `flamme generate` (and the CLI's route plugin) has no extraction in TypeScript, so
 * `runNativeComposed` compiles the project once, plans the composition from what the
 * first pass extracted, and compiles again with the composed documents and the first
 * pass's cache. The second pass re-uses the first pass's documents - and omits the
 * artifact of a rebuilt document whose module is already on disk, which is exactly
 * the file that holds the bytes from before the edit. Landing the second pass alone
 * left a page document's artifact stale while the composed route's artifact moved.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { definePlugin, type RouteDocument } from '../src/plugins/host.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  site: Site!
}
type Site {
  name: String!
  tagline: String!
}
`;

/** The page document the edit reaches. */
const PAGE = `query Home { site { name } }\n`;

/** The composed document the plugin plans, one per record. */
const COMPOSED = `query Routeindex { site { name } }\n`;

const temporary: string[] = [];
const projects: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** A composer that plans one synthetic document per run, whatever was extracted. */
function composer(): ReturnType<typeof definePlugin> {
  return definePlugin({
    name: 'test:composer',
    routeDocuments: (): { documents: readonly RouteDocument[] } => ({
      documents: [
        {
          name: 'Routeindex',
          raw: COMPOSED,
          absolute: '/virtual/Routeindex.composed.gql',
          relativePath: 'generated/Routeindex.composed.gql',
          record: 'index',
          file: 'src/pages/index/+page.gql',
          participants: ['Home'],
        },
      ],
    }),
  });
}

describe('a composed run lands every artifact it rebuilt', () => {
  it('re-emits the changed page document alongside the composed route', async () => {
    const project = await createFixtureProject({
      'flamme.config.ts': `export default {}\n`,
      'schema.graphql': SCHEMA,
      'src/pages/index/+page.gql': PAGE,
    });
    projects.push(project);
    const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-composed-'));
    temporary.push(runtimeDir);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      project.root,
    );
    const run = (): Promise<{ written: readonly string[] }> =>
      generate({ ...config, runtimeDir, plugins: [composer()] });
    const artifact = (name: string): Promise<string> =>
      readFile(join(runtimeDir, `artifacts/${name}.ts`), 'utf8');

    await run();
    expect(await artifact('Home')).toContain('"name"');
    expect(await artifact('Routeindex')).toContain('"name"');

    // The edit reaches the page document; the composed route is planned from the same
    // extraction, so both artifacts have to move.
    await writeFile(
      join(project.root, 'src/pages/index/+page.gql'),
      `query Home { site { name tagline } }\n`,
      'utf8',
    );
    const second = await run();
    expect(second.written).toContain('artifacts/Home.ts');
    expect(await artifact('Home')).toContain('"tagline"');
    expect(await artifact('Routeindex')).toContain('"name"');
  });
});
