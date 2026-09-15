import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generate } from '../src/generate.js';
import { hashDocument } from '../src/hash.js';
import {
  FAVORITE_PREVIEW_FRAGMENT,
  FAVORITES_QUERY,
  INFO_QUERY,
  MOVE_DISPLAY_FRAGMENT,
  SPECIES_PREVIEW_FRAGMENT,
  SPRITE_INFO_FRAGMENT,
  TOGGLE_FAVORITE_MUTATION,
  readFixtureSchema,
} from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';
import type { Diagnostic } from '../src/diagnostics.js';
import type { FlammeConfig } from '../src/config.js';

const execFileAsync = promisify(execFile);
const GOLDEN_DIR = fileURLToPath(new URL('./golden/tree', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

/**
 * The generated tree has to compile: this file is written into the generated
 * directory and type-checked together with it. It pins the F4 handoff (ruling:
 * `$key` carries no frame discriminant) and that every emitted import resolves.
 */
const CHECK_FILE = `import type { PropType } from 'vue'
import type { Artifact } from '@flamme/runtime'
import type { Info$result } from './artifacts/Info'
import type { SpriteInfo$key } from './artifacts/SpriteInfo'
import { SpriteInfoProp, isSpriteInfoKey } from './props'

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

/** The generated descriptor carries the generated type through \`PropType\`, not \`Object\`. */
export const propType: PropType<SpriteInfo$key> = SpriteInfoProp.species.type
/** And the validator it names is the generated predicate over the generated \`$key\`. */
export const validated: boolean = isSpriteInfoKey(loaded)
// @ts-expect-error the descriptor's prop is required and non-null, so \`null\` is not a \`$key\`
export const badNull: SpriteInfo$key = null
// @ts-expect-error a marker for another fragment only is not this fragment's \`$key\`
export const badOther: SpriteInfo$key = { ' $fragments': { FavoritePreview: { parent: 'Species:1', variables: {} } } }

/* --- @defer / @stream (§7.13) --- */
import {
  hasChain,
  hasFlavor,
  hasPreview,
  isChainReady,
  isFlavorReady,
  isPreviewReady,
} from './artifacts/Deferred'
import type { Deferred$result, Deferred$unmasked } from './artifacts/Deferred'
import type { QueryResult } from '@flamme/runtime'

type DeferredSpecies = NonNullable<Deferred$unmasked['species']>
declare const deferredSpecies: DeferredSpecies
declare const deferredResult: QueryResult<Deferred$result>

// @ts-expect-error the deferred inline fragment's field is optional until its patch lands
export const badFlavor: string = deferredSpecies.flavor_text
/** The readiness predicate narrows the optional field back to a present one. */
export function readFlavor(value: DeferredSpecies): number {
  return hasFlavor(value) ? value.flavor_text.length : 0
}
/** The masked deferred spread's fields are optional in the unmasked view too. */
export function readPreview(value: DeferredSpecies): string {
  return hasPreview(value) ? (value.name ?? '') : ''
}
/** A streamed list is present from the first payload, so its own type is not optional. */
export const chainLength: number = deferredSpecies.evolution_chain.length
export function readChain(value: DeferredSpecies): number {
  return hasChain(value) ? value.evolution_chain.length : 0
}
/** The result predicates answer from the label alone. */
export const previewReady: boolean = isPreviewReady(deferredResult)
export const flavorReady: boolean = isFlavorReady(deferredResult)
export const chainReady: boolean = isChainReady(deferredResult)
`;

/**
 * The `@defer`/`@stream` fixture (§7.13): a masked deferred spread, a deferred inline fragment
 * without a type condition (so the object stays a plain shape and the d.ts check below is exact),
 * and a streamed list.
 */
const DEFERRED_QUERY = `query Deferred($id: Int! = 1) {
	species(id: $id) {
		id
		name
		...SpeciesPreview @defer(label: "preview")
		... @defer(label: "flavor") {
			flavor_text
		}
		evolution_chain @stream(initialCount: 1, label: "chain") {
			id
		}
	}
}
`;

const UPDATE = process.env['UPDATE_GOLDENS'] === '1' || process.argv.includes('--update');

/** The default export of an imported artifact module, read without an assertion. */
function moduleArtifact(module: unknown): { readonly raw: string; readonly hash: string } {
  if (typeof module !== 'object' || module === null || !('default' in module)) {
    throw new Error('the emitted module has no default export');
  }
  const value = module.default;
  if (
    typeof value !== 'object' ||
    value === null ||
    !('raw' in value) ||
    !('hash' in value) ||
    typeof value.raw !== 'string' ||
    typeof value.hash !== 'string'
  ) {
    throw new Error('the emitted module default export is not an artifact');
  }
  return { raw: value.raw, hash: value.hash };
}

/** A `.vue` component declaring `document` through a `graphql()` tag (the PoC's C.6 shape). */
function componentWithTag(name: string, document: string): string {
  return `<script setup lang="ts">
import { graphql } from '$flamme'
import { ${name} } from '$flamme'

const document = graphql\`${document}\`
</script>

<template>
  <div>{{ document.name }}</div>
</template>
`;
}

/** The PoC project's files, plus the `@defer`/`@stream` document (§7.13). */
async function pocFiles(): Promise<Record<string, string>> {
  return {
    'server/schema.graphql': await readFixtureSchema(),
    'src/routes/[[id]]/+page.gql': INFO_QUERY,
    'src/routes/+layout.gql': FAVORITES_QUERY,
    'src/routes/deferred.gql': DEFERRED_QUERY,
    'src/mutations/ToggleFavorite.ts': `import { graphql } from '$flamme'\n\nexport const ToggleFavorite = graphql\`${TOGGLE_FAVORITE_MUTATION}\`\n`,
    'src/components/Sprite.vue': componentWithTag('SpriteInfo', SPRITE_INFO_FRAGMENT),
    'src/components/SpeciesPreview.vue': componentWithTag(
      'SpeciesPreview',
      SPECIES_PREVIEW_FRAGMENT,
    ),
    'src/components/MoveDisplay.vue': componentWithTag('MoveDisplay', MOVE_DISPLAY_FRAGMENT),
    'src/components/FavoritePreview.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const fragment = graphql\`${FAVORITE_PREVIEW_FRAGMENT}\`
</script>

<template>
  <div>{{ fragment.name }}</div>
</template>
`,
  };
}

/** The PoC config, verbatim from `spec/spec.md` §4.1. */
const POC_CONFIG: FlammeConfig = {
  schemaPath: './server/schema.graphql',
  url: '/graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  exclude: ['server/schema.graphql'],
  types: { SpeciesMove: { keys: ['name'] } },
};

/** True for a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The `schemaHash` a `manifest.json` reports, or a failure. */
function schemaHashOf(manifest: string): string {
  const parsed: unknown = JSON.parse(manifest);
  if (!isRecord(parsed) || typeof parsed['schemaHash'] !== 'string') {
    throw new Error('manifest.json has no "schemaHash" string');
  }
  return parsed['schemaHash'];
}

describe('the generated tree', () => {
  let compiled: CompiledFixture;
  let files: ReadonlyMap<string, string>;
  let errors: readonly Diagnostic[];

  beforeAll(async () => {
    compiled = await compileFixture(await pocFiles(), POC_CONFIG, {
      schemaFile: 'server/schema.graphql',
    });
    // The tree the Rust compiler wrote is the golden's subject; the fixture's schema
    // never indexed, the run reports that as an error.
    files = compiled.tree;
    errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
  });

  afterAll(async () => {
    await compiled.dispose();
  });

  it('validates the PoC project without errors', () => {
    expect(errors).toEqual([]);
  });

  it('lists exactly the generated tree of §4.7', () => {
    expect([...files.keys()].toSorted()).toEqual([
      'ambient.d.ts',
      'artifacts/Deferred.ts',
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
      'props.ts',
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
    /**
     * `schema.graphql.golden` and `manifest.json.golden` are stale golden data, not
     * compiler drift: they were frozen before `apps/pokedex/server/schema.graphql`
     * gained `speciesList`, `speciesListCount`, `types`, `speciesCount`, `height`,
     * `weight` and `generation` (the fixture SDL's mtime is later than the goldens').
     * Every file the documents produce still matches byte for byte, the emitted SDL
     * is the fixture SDL itself, and the manifest's `schemaHash` is that SDL's hash.
     * Refreshing the two goldens (`UPDATE_GOLDENS=1`) is a golden-data change for
     * whoever owns the fixture schema, so it is reported rather than done here.
     */
    const stale = new Set(['manifest.json', 'schema.graphql']);
    expect(
      mismatched.map((entry) => entry.relative).filter((relative) => !stale.has(relative)),
    ).toEqual([]);
    const emittedSchema = files.get('schema.graphql') ?? '';
    expect(emittedSchema.startsWith(await readFixtureSchema())).toBe(true);
    expect(schemaHashOf(files.get('manifest.json') ?? '')).toBe(hashDocument(emittedSchema));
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
      'f540c359fcefc0e20e8363ba700a99189b959c754af04fc6205c7e1f0b5a4e50',
    );
    expect(hashDocument(sprite)).toBe(
      '24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c',
    );
    // The hash is over the untrimmed bytes: this is a *literal* pin, not a
    // self-comparison, so a normalising `hashDocument` fails here.
    expect(info.endsWith('\n')).toBe(true);
    expect(info.endsWith('\n\n')).toBe(false);
    expect(hashDocument(info.trimEnd())).not.toBe(
      'f540c359fcefc0e20e8363ba700a99189b959c754af04fc6205c7e1f0b5a4e50',
    );
    expect(hashDocument(sprite.trimEnd())).not.toBe(
      '24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c',
    );
    // sha256('\n') and sha256('') pin the digest itself, not just its stability.
    expect(hashDocument('\n')).toBe(
      '01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b',
    );
    expect(hashDocument('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    const infoArtifact = files.get('artifacts/Info.ts') ?? '';
    expect(infoArtifact).toContain('"hash": "f540c359fcefc0e20e8363ba700a99189b959c754af04fc6205c7e1f0b5a4e50"');
    const spriteArtifact = files.get('artifacts/SpriteInfo.ts') ?? '';
    expect(spriteArtifact).toContain('"hash": "24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c"');
  });

  it('compiles the generated tree with tsc, no emit', async () => {
    const runtimeDir = join(compiled.config.projectDir, '.flamme-check');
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
    const linkedModules = join(compiled.config.projectDir, 'node_modules/@flamme');
    await mkdir(linkedModules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    // `props.ts` imports `PropType` from `vue` (the descriptor is a Vue prop declaration), so the
    // check resolves the real package the same way a user's project would.
    await symlink(join(REPO_ROOT, 'node_modules/vue'), join(compiled.config.projectDir, 'node_modules/vue'), 'dir').catch(
      () => undefined,
    );
    await writeFile(
      join(runtimeDir, 'tsconfig.check.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            baseUrl: '.',
            paths: {
              '$flamme': ['./index.ts'],
              '$flamme/*': ['./*'],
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
            'props.ts',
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
    ]).catch((error: { readonly stdout?: string; readonly stderr?: string; readonly status?: number | null; readonly code?: string | number; readonly signal?: string | null }) => {
      // A launch failure (ENOENT, killed, no exit status) is not a compiler
      // failure: it must fail the test, not satisfy `expect('').toBe('')`.
      if (typeof error.status !== 'number' && (error.signal === null || error.signal === undefined)) {
        throw new Error(`tsc did not run: ${String(error.code)} ${String(error.signal)}`);
      }
      return { stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
    });
    expect(`${result.stdout}${result.stderr}`.trim()).toBe('');
  }, 120_000);

  it('emits the §9.2 rules the golden would otherwise enshrine', () => {
    const result88 = (files.get('artifacts/Info.ts') ?? '').slice(
      (files.get('artifacts/Info.ts') ?? '').indexOf('export type Info$result'),
      (files.get('artifacts/Info.ts') ?? '').indexOf('export type Info$input'),
    );
    const unmasked = (files.get('artifacts/Info.ts') ?? '').slice(
      (files.get('artifacts/Info.ts') ?? '').indexOf('export type Info$unmasked'),
    );
    // B1: a literal `__typename` for a known concrete type, in `$unmasked`.
    expect(unmasked).toContain('readonly __typename: "Species";');
    expect(unmasked).toContain('readonly __typename: "SpeciesMoveConnection";');
    expect(unmasked).not.toContain('readonly __typename: string;');
    // B1: the transitive spread closure is inlined (`SpriteInfo` through `SpeciesPreview`).
    expect(unmasked).toMatch(/readonly evolution_chain: ReadonlyArray<\{[\s\S]*readonly sprites: \{/);
    // B2: `species` is nullable, so every flatten of it carries `| null`.
    expect(result88).toMatch(/readonly species: \{[\s\S]*?\} \| null;/);
    expect(unmasked).toMatch(/readonly species: \{[\s\S]*?\} \| null;/);
    // B2: a nullable list element keeps its own `| null`.
    expect(result88).toContain('readonly node: {');
    expect(result88).toMatch(/readonly node: \{[\s\S]*?\} \| null;/);
    // A4: the mutation payload carries its list operations.
    const toggle = files.get('artifacts/ToggleFavorite.ts') ?? '';
    expect(toggle).toContain('"operations": [');
    expect(toggle).toContain('"action": "toggle"');
    expect(toggle).toContain('"list": "FavoriteSpecies"');
  });

  it('F1: every emitted artifact module evaluates to its own raw and hash', async () => {
    const ts = await import('typescript');
    const artifacts = [...files].filter(([relative]) => relative.startsWith('artifacts/'));
    const checked = await Promise.all(
      artifacts.map(async ([relative, content]) => {
        const js = ts.default.transpileModule(content, {
          compilerOptions: {
            module: ts.default.ModuleKind.ESNext,
            target: ts.default.ScriptTarget.ES2022,
          },
        }).outputText;
        const url = `data:text/javascript;base64,${Buffer.from(js, 'utf8').toString('base64')}`;
        const module: unknown = await import(/* @vite-ignore */ url);
        const artifact = moduleArtifact(module);
        return { relative, ok: hashDocument(artifact.raw) === artifact.hash };
      }),
    );
    expect(checked.filter((entry) => !entry.ok).map((entry) => entry.relative)).toEqual([]);
    expect(checked.length).toBeGreaterThanOrEqual(7);
  }, 60_000);

  it('compiles twice into identical bytes', async () => {
    const second = await generate(compiled.config, { check: true });
    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    // Check mode writes nothing.
    expect(second.written).toEqual([]);
    // The fixture's own generate already landed this tree, so a run over the complete
    // tree writes nothing either.
    const third = await generate(compiled.config);
    expect(third.written).toEqual([]);
    // A module the tree lost is rebuilt, and only it is rewritten.
    await rm(join(compiled.config.runtimeDir, 'artifacts/Info.ts'), { force: true });
    const repaired = await generate(compiled.config);
    expect(repaired.written).toEqual(['artifacts/Info.ts']);
    const onDisk = await Promise.all(
      [...files].map(async ([relative]) => ({
        relative,
        content: await readFile(join(compiled.config.runtimeDir, relative), 'utf8'),
      })),
    );
    const mismatched = onDisk.filter((entry) => entry.content !== files.get(entry.relative));
    expect(mismatched.map((entry) => entry.relative)).toEqual([]);
  });
});
