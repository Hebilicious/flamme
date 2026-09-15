/**
 * Composed route documents: backend parity and run-to-run stability
 * (`research/route-composition-design.md` §6, the golden parity test).
 *
 * One fixture route tree with a three-document chain (a root layout, a page and a route group),
 * holding every construct the composer's merge rules touch: a shared response key with identical
 * arguments, an aliased duplicate key, a shared variable with a default in one participant, an
 * unlabelled `@defer` in two participants, one `@include` and one `@list`. The composed artifacts
 * must be byte-identical between the Rust compiler and the TypeScript oracle - same `raw`, therefore
 * same `hash` - and every diagnostic must agree on code, severity, message and location. A second
 * run of the same backend must reproduce the first byte for byte.
 *
 * The property matters because `raw` is re-printed by each backend's IR: a divergence changes the
 * persisted operation id, splits the in-flight table key and breaks `flamme check --persisted`.
 *
 * The native module is optional, so the Rust half skips with a message when it is not built (and
 * under `moon run vite:test-oracle`, where the product default is switched to the oracle on purpose).
 */

import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  generate,
  hasErrors,
  loadConfig,
  nativeModuleBuilt,
  resolveConfig,
  type ResolvedConfig,
} from '@flamme/core';
import { afterEach, describe, expect, it } from 'vitest';

import { composeRoutes, runCodegen } from '../src/codegen.js';
import { writeRoutes } from '../src/routes.js';
import { createTempProject, type TempProject } from './helpers/fixtures.js';

/** The Rust binding, guarded exactly as the other backend-dependent suites guard it. */
const NATIVE_BUILT = nativeModuleBuilt();
const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';
if (!NATIVE_BUILT) {
  console.warn('the Rust compiler is not built, skipping the composed-document parity half.');
}

const SCHEMA = `type Query {
  site: Site!
  species(id: Int!): Species
  favorites: [Species!]!
}

type Site {
  name: String!
  tagline: String!
}

type Species {
  id: ID!
  name: String!
}
`;

const CONFIG = [
  'export default {',
  "  schema: './schema.graphql',",
  "  include: ['src/**/*.{vue,ts,gql}'],",
  "  runtimeDir: '.flamme',",
  '}',
  '',
].join('\n');

const LAYOUT_QUERY = `query Chrome($withNav: Boolean! = true) {
  site {
    name
  }
  favorites @include(if: $withNav) @list(name: "Favorites") {
    id
    name
  }
}
`;

const PAGE_QUERY = `query DocPage($slug: Int! = 1) {
  site {
    name
    tagline
  }
  brand: site {
    name
  }
  species(id: $slug) {
    id
    ...SpeciesParts @defer
  }
}
`;

const GROUP_QUERY = `query Body($slug: Int!) {
  site {
    name
  }
  species(id: $slug) {
    name @include(if: true)
  }
}
`;

const SPECIES_PARTS = 'fragment SpeciesParts on Species {\n  name\n}\n';

/** One fixture project with the three-document chain. */
const FILES = [
  { path: 'schema.graphql', content: SCHEMA },
  { path: 'flamme.config.ts', content: CONFIG },
  { path: 'src/pages/index.vue', content: '<template><RouterView /></template>\n' },
  { path: 'src/pages/+layout.vue', content: '<template><RouterView /></template>\n' },
  { path: 'src/pages/+layout.gql', content: LAYOUT_QUERY },
  { path: 'src/pages/[slug].vue', content: '<template><RouterView /></template>\n' },
  { path: 'src/pages/[slug]/+page.gql', content: PAGE_QUERY },
  { path: 'src/pages/[slug]/(body)/+page.vue', content: '<template><p /></template>\n' },
  { path: 'src/pages/[slug]/(body)/+page.gql', content: GROUP_QUERY },
  { path: 'src/fragments/SpeciesParts.gql', content: SPECIES_PARTS },
];

const projects: TempProject[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.cleanup()));
});

/** One project with the fixture tree, and its config pinned to one backend. */
async function projectWith(
  compiler: 'rust' | 'ts',
  compose?: 'route' | 'document',
): Promise<{ readonly project: TempProject; readonly config: ResolvedConfig }> {
  const project = await createTempProject(FILES);
  projects.push(project);
  const loaded = await loadConfig(project.dir);
  const config = resolveConfig(
    {
      ...loaded,
      compiler,
      ...(compose === undefined ? {} : { routing: { ...loaded.routing, compose } }),
    },
    project.dir,
  );
  return { project, config };
}

/**
 * One codegen pass, written to disk exactly as the Vite plugin writes it: `runCodegen` computes the
 * tree and the route modules, `writeRoutes` lands them.
 */
async function codegen(config: ResolvedConfig): Promise<Awaited<ReturnType<typeof runCodegen>>> {
  const run = await runCodegen({ config });
  await writeRoutes(run.routes, config.runtimeDir);
  return run;
}

/** The composed artifacts of one run: name -> `{raw, hash}`. */
function composedArtifacts(
  artifacts: readonly { readonly name: string; readonly raw: string; readonly hash: string }[],
): Map<string, { readonly raw: string; readonly hash: string }> {
  return new Map(
    artifacts
      .filter((artifact) => artifact.name.startsWith('Route'))
      .map((artifact) => [artifact.name, { raw: artifact.raw, hash: artifact.hash }]),
  );
}

/** The generated tree of one project, restricted to the files this compiler writes. */
function relativeTree(tree: Map<string, string>): Map<string, string> {
  return new Map([...tree].filter(([path]) => path.startsWith('.flamme/')));
}

/** The artifact names of one run, minus the composed ones. */
function participantNames(run: {
  readonly result: { readonly artifacts: readonly { readonly name: string }[] };
}): readonly string[] {
  return run.result.artifacts
    .map((artifact) => artifact.name)
    .filter((name) => !name.startsWith('Route'))
    .toSorted();
}

/** The `documents` member `manifest.json` carries, as this test reads it. */
interface ManifestDocuments {
  readonly documents: readonly { readonly name: string; readonly hash: string }[];
}

/** `true` for a parsed manifest: an object with a `documents` array. */
function isManifest(value: unknown): value is ManifestDocuments {
  return (
    typeof value === 'object' && value !== null && Array.isArray(Reflect.get(value, 'documents'))
  );
}

/** The diagnostics as comparable records, in a stable order. */
function comparableDiagnostics(
  diagnostics: readonly {
    readonly code: string;
    readonly severity: string;
    readonly message: string;
    readonly location: { readonly file: string; readonly line: number; readonly column: number };
  }[],
): readonly string[] {
  return diagnostics
    .map(
      (entry) =>
        `${entry.code}|${entry.severity}|${entry.location.file}:${String(entry.location.line)}:${String(entry.location.column)}|${entry.message}`,
    )
    .toSorted();
}

describe('the composed document’s parity across backends', () => {
  it('prints the same raw, the same hash and the same diagnostics on both compilers', async () => {
    // The comparison needs two backends. Under the oracle (and in a checkout without the built
    // native module) there is only one, so the other side is a second, independent TypeScript run:
    // the assertions then pin determinism across two projects instead of across two compilers, and
    // the same code paths stay covered.
    const crossBackend = NATIVE_BUILT && !IS_ORACLE;
    if (!crossBackend) {
      console.warn(
        'the Rust compiler is not the backend under test; comparing two TypeScript runs instead.',
      );
    }
    const rust = await projectWith(crossBackend ? 'rust' : 'ts');
    const ts = await projectWith('ts');
    const rustRun = await codegen(rust.config);
    const tsRun = await codegen(ts.config);

    const rustComposed = composedArtifacts(rustRun.result.artifacts);
    const tsComposed = composedArtifacts(tsRun.result.artifacts);
    // the fixture really composes: one document per record, the group's chain carrying all three
    expect(rustComposed.size).toBeGreaterThanOrEqual(4);
    expect([...tsComposed.keys()].toSorted()).toEqual([...rustComposed.keys()].toSorted());
    for (const [name, artifact] of rustComposed) {
      expect(tsComposed.get(name)?.raw).toBe(artifact.raw);
      expect(tsComposed.get(name)?.hash).toBe(artifact.hash);
    }
    // the group's composed document carries both ancestor documents and its own
    const group = [...rustComposed.entries()].find(([name]) =>
      name.startsWith('Route_slug___body__'),
    );
    expect(group?.[1].raw).toContain('site');
    expect(group?.[1].raw).toContain('species(id: $slug)');
    expect(group?.[1].raw).toContain('...SpeciesParts');
    expect(group?.[1].raw).toContain('@include(if: true)');
    expect(group?.[1].raw).toContain('$slug: Int! = 1');
    // a `@list` registration travels in the composed source; the IR strips it from the artifact's
    // own `raw`, which is what every artifact does with the compiler's directives
    const sources = await composeRoutes(rust.config, rustRun.result.extraction?.documents ?? []);
    const groupSource = sources.documents.find((document) => document.record === '[slug]/(body)');
    expect(groupSource?.raw).toContain('@list(name: "Favorites")');
    expect(groupSource?.participants).toEqual(['Chrome', 'DocPage', 'Body']);
    // the unlabelled @defer was rewritten to a participant-stable label
    expect(group?.[1].raw).toContain('label: "DocPage_1"');

    expect(comparableDiagnostics(tsRun.result.diagnostics)).toEqual(
      comparableDiagnostics(rustRun.result.diagnostics),
    );

    // the whole generated tree agrees, not only the composed artifacts
    const rustProject = await rust.project.tree();
    const tsProject = await ts.project.tree();
    expect([...relativeTree(tsProject).keys()].toSorted()).toEqual(
      [...relativeTree(rustProject).keys()].toSorted(),
    );
    for (const [path, content] of relativeTree(rustProject)) {
      expect(relativeTree(tsProject).get(path)).toBe(content);
    }
  });

  it('reproduces the same bytes on a second run of the same backend', async () => {
    const first = await projectWith('ts');
    const firstRun = await codegen(first.config);
    const firstComposed = composedArtifacts(firstRun.result.artifacts);
    const firstTree = await first.project.tree();

    // a second pass over the same tree, with no cache: the composed text is derived
    // deterministically from the participants, so every byte has to come back
    const secondRun = await codegen(first.config);
    const secondComposed = composedArtifacts(secondRun.result.artifacts);
    expect([...secondComposed.keys()].toSorted()).toEqual([...firstComposed.keys()].toSorted());
    for (const [name, artifact] of firstComposed) {
      expect(secondComposed.get(name)?.raw).toBe(artifact.raw);
      expect(secondComposed.get(name)?.hash).toBe(artifact.hash);
    }
    expect(comparableDiagnostics(secondRun.result.diagnostics)).toEqual(
      comparableDiagnostics(firstRun.result.diagnostics),
    );
    const secondTree = await first.project.tree();
    expect([...secondTree.keys()].toSorted()).toEqual([...firstTree.keys()].toSorted());
    for (const [path, content] of firstTree) {
      expect(secondTree.get(path)).toBe(content);
    }
  });

  it('writes a real artifact module and a manifest entry, and stays out of the app surface', async () => {
    const { project, config } = await projectWith('ts');
    const run = await codegen(config);
    const composed = composedArtifacts(run.result.artifacts);
    const names = [...composed.keys()].toSorted();
    const group = names.find((name) => name.startsWith('Route_slug___body__'));
    expect(group).toBeDefined();

    // a real artifact module at <runtimeDir>/artifacts/<Name>.ts
    const module = await project.read(`.flamme/artifacts/${String(group)}.ts`);
    expect(module).toContain('export default');
    // in manifest.json, because it is a real operation on the wire
    const parsed: unknown = JSON.parse(await project.read('.flamme/manifest.json'));
    if (!isManifest(parsed)) {
      throw new Error('the generated manifest.json is not a manifest');
    }
    expect(parsed.documents.some((document) => document.name === group)).toBe(true);
    expect(parsed.documents.find((document) => document.name === group)?.hash).toBe(
      composed.get(String(group))?.hash,
    );
    // not in the barrel and not in the ambient declarations: composed artifacts are not app API
    const barrel = await project.read('.flamme/index.ts');
    expect(barrel).not.toContain(String(group));
    expect(barrel).toContain('export { default as Chrome }');
    const ambient = await project.read('.flamme/ambient.d.ts');
    expect(ambient).not.toContain(String(group));

    // the generated route table runs the composed loader and keeps the record's own loader for reads
    const routes = await project.read('.flamme/routes.ts');
    expect(routes).toContain('createComposedPageLoader');
    expect(routes).toContain('unattachedLoaders');
    expect(routes).toContain("composedChain: ['Chrome', 'DocPage', 'Body']");
  });
});

describe('a response-key conflict', () => {
  it('degrades to the per-document topology with FLM3013 and no error', async () => {
    // the layout and the page both select `species`, with different arguments: the composer cannot
    // merge them (no aliasing, §2.1), so the whole route falls back to one request per document and
    // the author gets one actionable warning. The build still succeeds.
    const project = await createTempProject([
      ...FILES.filter((file) => file.path !== 'src/pages/+layout.gql'),
      {
        path: 'src/pages/+layout.gql',
        content: 'query Chrome { species(id: 1) { id name } }\n',
      },
      {
        // the fragment stays spread, so the conflict is the only finding in the fixture
        path: 'src/pages/[slug]/+page.gql',
        content:
          'query DocPage($slug: Int! = 1) { species(id: $slug) { id ...SpeciesParts @defer } }\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    const run = await codegen(config);

    const warning = run.result.diagnostics.find((entry) => entry.code === 'FLM3013');
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toContain('response key "species"');
    // the conflicted chains fall back; a record whose own chain has nothing to merge still composes
    // (uniform composition keeps its operation id stable as the route grows, §7.6)
    const composed = [...composedArtifacts(run.result.artifacts).keys()];
    expect(composed.some((name) => name.startsWith('Route_slug__'))).toBe(false);
    expect(composed.some((name) => name.startsWith('Route_layout_'))).toBe(true);
    const routes = await project.read('.flamme/routes.ts');
    expect(routes).toContain("composedChain: ['Chrome']");
    expect(routes).not.toContain("['Chrome', 'DocPage']");
  });
});

describe('a shared response key one participant selects conditionally', () => {
  it('compiles, with both occurrences in the composed document', async () => {
    // The layout wants `site.name` unconditionally and the page wants it under `@include(if: $x)`.
    // The composed document prints both occurrences, so the server collects the unconditional one
    // whatever `$x` is and the layout's own read keeps its field. The whole pipeline has to accept
    // the duplicate response key: this asserts the real compiler validates and emits it.
    const project = await createTempProject([
      ...FILES.filter(
        (file) =>
          file.path !== 'src/pages/+layout.gql' &&
          file.path !== 'src/pages/[slug]/+page.gql' &&
          // the fixture fragment belongs to the page document this test replaces
          file.path !== 'src/fragments/SpeciesParts.gql',
      ),
      {
        path: 'src/pages/+layout.gql',
        content: 'query Chrome { site { name tagline } }\n',
      },
      {
        path: 'src/pages/[slug]/+page.gql',
        content: 'query DocPage($x: Boolean!) { site { name @include(if: $x) tagline } }\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    const run = await codegen(config);

    expect(hasErrors(run.result.diagnostics)).toBe(false);
    expect(run.result.diagnostics.filter((entry) => entry.code === 'FLM3013')).toEqual([]);
    const composed = await composeRoutes(config, run.result.extraction?.documents ?? []);
    const page = composed.documents.find((document) => document.record === '[slug]');
    expect(page?.raw).toMatch(/name\s*\n\s*tagline\s*\n\s*name @include\(if: \$x\)/u);
    // a real artifact module was emitted for it
    const artifact = run.result.artifacts.find((entry) => entry.name.startsWith('Route_slug__'));
    expect(artifact).toBeDefined();
    expect(await project.exists(`.flamme/${String(artifact?.artifactFile)}`)).toBe(true);
  });
});

describe('a derived @defer label that collides with an explicit one', () => {
  it('still compiles, with the derived label moved past the explicit one', async () => {
    // `flamme generate` used to fail the whole run with FLM1026 here: the page's unlabelled @defer
    // derives `DocPage_1`, which the layout already uses explicitly. The build must stay green,
    // exactly as it was under `routing.compose: 'document'`.
    const project = await createTempProject([
      ...FILES.filter(
        (file) =>
          file.path !== 'src/pages/+layout.gql' && file.path !== 'src/pages/[slug]/+page.gql',
      ),
      {
        path: 'src/pages/+layout.gql',
        content:
          'query Chrome { site { name } ... @defer(label: "DocPage_1") { favorites { id } } }\n',
      },
      {
        path: 'src/pages/[slug]/+page.gql',
        content:
          'query DocPage($slug: Int! = 1) { species(id: $slug) { id ...SpeciesParts @defer } }\n',
      },
      {
        path: 'flamme.config.ts',
        content:
          "import { flammeRoutesPlugin } from '@flamme/vite'\n" +
          'export default {\n' +
          "  schema: './schema.graphql',\n" +
          "  include: ['src/**/*.{vue,ts,gql}'],\n" +
          "  runtimeDir: '.flamme',\n" +
          '  plugins: [flammeRoutesPlugin()],\n' +
          '}\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    const result = await generate(config);
    expect(hasErrors(result.diagnostics)).toBe(false);
    expect(result.diagnostics.filter((entry) => entry.code === 'FLM1026')).toEqual([]);
    // the artifacts and the route table are written: an error here used to leave both out
    expect(result.artifacts.some((artifact) => artifact.name.startsWith('Route'))).toBe(true);
    const routes = await project.read('.flamme/routes.ts');
    expect(routes).toContain('createComposedPageLoader');
    const composed = await composeRoutes(config, result.extraction?.documents ?? []);
    const page = composed.documents.find((document) => document.record === '[slug]');
    expect(page?.raw).toContain('label: "DocPage_1"');
    expect(page?.raw).toContain('label: "DocPage_2"');
  });
});

describe('the CLI driver (flammeRoutesPlugin)', () => {
  it('composes through the plugin hook and writes the composed route table', async () => {
    // the config `flamme generate` reads in apps/pokedex and apps/docs: the route table is the
    // plugin's own output, and the composed documents have to be planned by its `routeDocuments`
    // hook, because the CLI has no codegen driver of its own
    const project = await createTempProject([
      ...FILES.filter((file) => file.path !== 'flamme.config.ts'),
      {
        path: 'flamme.config.ts',
        content:
          "import { flammeRoutesPlugin } from '@flamme/vite'\n" +
          'export default {\n' +
          "  schema: './schema.graphql',\n" +
          "  include: ['src/**/*.{vue,ts,gql}'],\n" +
          "  runtimeDir: '.flamme',\n" +
          '  plugins: [flammeRoutesPlugin()],\n' +
          '}\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    const result = await generate(config);
    expect(hasErrors(result.diagnostics)).toBe(false);
    expect(result.artifacts.some((artifact) => artifact.name.startsWith('Route'))).toBe(true);

    // the plugin wrote the table itself, in the same pass as the artifacts
    const routes = await project.read('.flamme/routes.ts');
    expect(routes).toContain('createComposedPageLoader');
    expect(routes).toContain("composedChain: ['Chrome', 'DocPage', 'Body']");
    expect(routes).toContain('unattachedLoaders');
    // and the composed artifacts are real modules, written by the same pass
    const composed = result.artifacts.filter((artifact) => artifact.name.startsWith('Route'));
    for (const artifact of composed) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a handful of artifacts
      expect(await project.exists(`.flamme/${artifact.artifactFile}`)).toBe(true);
    }
    // no composed diagnostic is reported at the synthetic path: it has no line a reader could open
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic.location.file).not.toContain('composed/');
    }
  });

  it('prunes the record modules a previous run left behind', async () => {
    // A pure `flamme generate` writes through the plugin's emit bag; without a tombstone the record
    // module of a page that no longer exists stayed on disk, importing the artifact the same run had
    // swept, and the tree stopped type-checking.
    const project = await createTempProject([
      ...FILES.filter((file) => file.path !== 'flamme.config.ts'),
      { path: 'src/pages/about.vue', content: '<template><p /></template>\n' },
      {
        path: 'src/pages/about/+page.gql',
        content: 'query About { site { name } }\n',
      },
      {
        path: 'flamme.config.ts',
        content:
          "import { flammeRoutesPlugin } from '@flamme/vite'\n" +
          'export default {\n' +
          "  schema: './schema.graphql',\n" +
          "  include: ['src/**/*.{vue,ts,gql}'],\n" +
          "  runtimeDir: '.flamme',\n" +
          '  plugins: [flammeRoutesPlugin()],\n' +
          '}\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    await generate(config);
    expect(await project.exists('.flamme/records/about.ts')).toBe(true);

    await rm(join(project.dir, 'src/pages/about'), { recursive: true, force: true });
    await rm(join(project.dir, 'src/pages/about.vue'), { force: true });
    // a file the driver does not own under `records/` is left alone
    await project.write('.flamme/records/notes.md', 'not a module\n');
    const second = await generate(config);
    expect(hasErrors(second.diagnostics)).toBe(false);
    expect(await project.exists('.flamme/records/about.ts')).toBe(false);
    expect(await project.exists('.flamme/records/notes.md')).toBe(true);
  });

  it('writes no record module for a project with no pages', async () => {
    // the record directory does not exist yet on a first run, and the prune has to be a no-op
    const project = await createTempProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'src/queries/hello.gql', content: 'query Hello { site { name } }\n' },
      {
        path: 'flamme.config.ts',
        content:
          "import { flammeRoutesPlugin } from '@flamme/vite'\n" +
          'export default {\n' +
          "  schema: './schema.graphql',\n" +
          "  include: ['src/**/*.{vue,ts,gql}'],\n" +
          "  runtimeDir: '.flamme',\n" +
          '  plugins: [flammeRoutesPlugin()],\n' +
          '}\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    const result = await generate(config);
    expect(hasErrors(result.diagnostics)).toBe(false);
    expect(await project.exists('.flamme/records')).toBe(false);
    expect(await project.exists('.flamme/records.ts')).toBe(true);
  });
});

describe('a composed name that collides with a document', () => {
  it('fails the run with FLM1032 and writes no route table', async () => {
    // `composedDocumentName('index')` is `Routeindex_<hash>`; a project with that document name
    // cannot also have the composed one, so the run fails rather than emitting a module nobody wrote
    const project = await createTempProject([
      ...FILES.filter((file) => file.path !== 'src/pages/+layout.gql'),
      { path: 'src/pages/+layout.gql', content: LAYOUT_QUERY },
      {
        path: 'src/documents/Routeindex_1pcgrc.gql',
        content: 'query Routeindex_1pcgrc { site { name } }\n',
      },
    ]);
    projects.push(project);
    const loaded = await loadConfig(project.dir);
    const config = resolveConfig({ ...loaded, compiler: 'ts' }, project.dir);
    await expect(runCodegen({ config })).rejects.toMatchObject({ name: 'CompileError' });
    await expect(runCodegen({ config })).rejects.toThrow(/FLM1032/u);
  });
});

describe('routing.compose: document', () => {
  it('emits no composed document, no composed loader and no composed artifact', async () => {
    const { project, config } = await projectWith('ts', 'document');
    const run = await codegen(config);

    expect(composedArtifacts(run.result.artifacts).size).toBe(0);
    expect(run.result.artifacts.some((artifact) => artifact.name.startsWith('Route'))).toBe(false);
    const routes = await project.read('.flamme/routes.ts');
    expect(routes).not.toContain('createComposedPageLoader');
    expect(routes).not.toContain('unattachedLoaders');
    expect(routes).not.toContain('composedChain');
    // the per-document loaders are the guard's loaders, exactly as before composition existed
    expect(routes).toContain('createPageLoader');
    const tree = await project.tree();
    expect([...tree.keys()].some((path) => path.includes('/artifacts/Route'))).toBe(false);
  });

  it('keeps the per-document topology when composition is not requested', async () => {
    const { config } = await projectWith('ts', 'route');
    const composed = await codegen(config);
    const { config: off } = await projectWith('ts', 'document');
    const plain = await codegen(off);
    // the same documents are compiled either way: composition adds artifacts, it does not change one
    expect(participantNames(plain)).toEqual(participantNames(composed));
  });
});
