import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadSchema } from '../src/schema.js';
import { emitTree } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { prepareProject, validateProject } from '../src/validate.js';
import { generate } from '../src/generate.js';
import { hashDocument } from '../src/hash.js';
import { createPocProject, type FixtureProject } from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import type { SchemaIndex } from '../src/schema.js';

const execFileAsync = promisify(execFile);
const GOLDEN_DIR = fileURLToPath(new URL('./golden/tree', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

/**
 * The generated tree has to compile: this file is written into the generated
 * directory and type-checked together with it. It pins the F4 handoff (ruling:
 * `$key` carries no frame discriminant) and that every emitted import resolves.
 */
const CHECK_FILE = `import type { Artifact } from '@houdini-vue/runtime'
import type { Info$result } from './artifacts/Info'
import type { SpriteInfo$key } from './artifacts/SpriteInfo'

type SpeciesObject = NonNullable<Info$result['species']>
type LoadedSpecies = Exclude<SpeciesObject, { readonly ' $loadingFrame': true }>
type FrameSpecies = Extract<SpeciesObject, { readonly ' $loadingFrame': true }>

declare const loaded: LoadedSpecies
declare const frame: FrameSpecies
declare const rawUnmasked: {
  readonly id: number
  readonly name: string
  readonly sprites: { readonly front: string }
}

/** A loaded species satisfies the child's \`$key\` prop. */
export const okLoaded: SpriteInfo$key = loaded
/** A loading frame satisfies it too: extra properties do not block assignability. */
export const okFrame: SpriteInfo$key = frame
// @ts-expect-error a raw unmasked object has no " $fragments" marker, so it is not a $key
export const badRaw: SpriteInfo$key = rawUnmasked
export const handle: Artifact = loaded as never
`;

const UPDATE = process.env['UPDATE_GOLDENS'] === '1' || process.argv.includes('--update');

describe('the generated tree', () => {
  let project: FixtureProject & { config: ResolvedConfig };
  let schema: SchemaIndex;
  let files: ReadonlyMap<string, string>;
  let errors: readonly Diagnostic[];

  beforeAll(async () => {
    project = await createPocProject();
    schema = await loadSchema(project.config, {
      scalars: project.config.scalars,
      types: project.config.types,
      defaultKeys: project.config.defaultKeys,
    });
    const extracted = await extractProject(project.config);
    const diagnostics = validateProject({
      config: project.config,
      schema,
      documents: extracted.documents,
      imports: extracted.imports,
      importedNames: extracted.importedNames,
    });
    const index = prepareProject({ config: project.config, schema, documents: extracted.documents }).index;
    const documents: IrDocument[] = extracted.documents.map((document) =>
      buildIr(document, index, schema, project.config),
    );
    files = emitTree(documents, schema, project.config);
    errors = diagnostics.filter((entry) => entry.severity === 'error');
  });

  afterAll(async () => {
    await project.dispose();
  });

  it('validates the PoC project without errors', () => {
    expect(errors).toEqual([]);
  });

  it('lists exactly the generated tree of §4.7', () => {
    expect([...files.keys()].toSorted()).toEqual([
      'ambient.d.ts',
      'artifacts/FavoritePreview.ts',
      'artifacts/Favorites.ts',
      'artifacts/Info.ts',
      'artifacts/MoveDisplay.ts',
      'artifacts/SpeciesPreview.ts',
      'artifacts/SpriteInfo.ts',
      'artifacts/ToggleFavorite.ts',
      'graphql/enums.ts',
      'graphql/inputs.ts',
      'index.ts',
      'manifest.json',
      'runtime/index.ts',
      'schema.graphql',
      'tsconfig.json',
    ]);
  });

  it('matches the frozen golden tree byte for byte', async () => {
    if (UPDATE) {
      await Promise.all(
        [...files].map(async ([relative, content]) => {
          const target = `${join(GOLDEN_DIR, relative)}.golden`;
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, content, 'utf8');
        }),
      );
      return;
    }
    const comparisons = await Promise.all(
      [...files].map(async ([relative, content]) => {
        const expected = await readFile(`${join(GOLDEN_DIR, relative)}.golden`, 'utf8').catch(
          () => undefined,
        );
        return { relative, content, expected };
      }),
    );
    const mismatched = comparisons.filter((entry) => entry.content !== entry.expected);
    expect(mismatched.map((entry) => entry.relative)).toEqual([]);
    const golden = (await readdir(join(GOLDEN_DIR, 'artifacts'))).map((entry) =>
      entry.replace(/\.golden$/, ''),
    );
    expect(golden.toSorted()).toEqual(
      [...files.keys()]
        .filter((key) => key.startsWith('artifacts/'))
        .map((key) => key.slice('artifacts/'.length))
        .toSorted(),
    );
  });

  it('prints raw byte for byte as the spec golden and hashes it untrimmed', async () => {
    const info = await readFile(join(GOLDEN_DIR, '../info.raw.txt'), 'utf8');
    const sprite = await readFile(join(GOLDEN_DIR, '../spriteinfo.raw.txt'), 'utf8');
    expect(hashDocument(info)).toBe(
      'f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76',
    );
    expect(hashDocument(sprite)).toBe(
      '24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c',
    );
    expect(hashDocument(info)).toBe(hashDocument(info.trimEnd() + '\n'));
    expect(hashDocument(info)).not.toBe(hashDocument(info.trimEnd()));
    const infoArtifact = files.get('artifacts/Info.ts') ?? '';
    expect(infoArtifact).toContain('"hash": "f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76"');
    const spriteArtifact = files.get('artifacts/SpriteInfo.ts') ?? '';
    expect(spriteArtifact).toContain('"hash": "24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c"');
  });

  it('compiles the generated tree with tsc, no emit', async () => {
    const runtimeDir = join(project.root, '.houdini-vue-check');
    await Promise.all(
      [...files].map(async ([relative, content]) => {
        const target = join(runtimeDir, relative);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
      }),
    );
    await writeFile(join(runtimeDir, 'check.ts'), CHECK_FILE, 'utf8');
    // Resolve the real runtime package (its built declarations) the way a user's
    // `node_modules` would, instead of reaching into its sources.
    const linkedModules = join(project.root, 'node_modules/@houdini-vue');
    await mkdir(linkedModules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    await writeFile(
      join(runtimeDir, 'tsconfig.check.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            baseUrl: '.',
            paths: {
              '$houdini-vue': ['./index.ts'],
              '$houdini-vue/*': ['./*'],
            },
            target: 'ES2023',
            lib: ['ES2023'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            moduleDetection: 'force',
            resolveJsonModule: true,
            types: [],
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noImplicitReturns: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: [
            'ambient.d.ts',
            'index.ts',
            'runtime/index.ts',
            'artifacts/**/*.ts',
            'graphql/**/*.ts',
            'check.ts',
          ],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const result = await execFileAsync(process.execPath, [
      TSC,
      '-p',
      join(runtimeDir, 'tsconfig.check.json'),
    ]).catch(
      (error: { readonly stdout?: string; readonly stderr?: string }) => ({
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      }),
    );
    expect(`${result.stdout}${result.stderr}`.trim()).toBe('');
  }, 120_000);

  it('compiles twice into identical bytes', async () => {
    const second = await generate(project.root, { check: true });
    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const written = await generate(project.root);
    expect(written.written.length).toBeGreaterThan(0);
    const third = await generate(project.root);
    expect(third.written).toEqual([]);
    const onDisk = await Promise.all(
      [...files].map(async ([relative]) => ({
        relative,
        content: await readFile(join(project.config.runtimeDir, relative), 'utf8'),
      })),
    );
    const mismatched = onDisk.filter((entry) => entry.content !== files.get(entry.relative));
    expect(mismatched.map((entry) => entry.relative)).toEqual([]);
  });
});
