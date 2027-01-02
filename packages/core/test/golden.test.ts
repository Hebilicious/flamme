import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
import type { Artifact, SubscriptionSelection } from '@flamme-graphql/runtime'
import type { Info$artifact, Info$result } from './artifacts/Info'
import type { SpriteInfo$key } from './artifacts/SpriteInfo'
import { SpriteInfoProp, isSpriteInfoKey } from './props'

declare const infoArtifact: Info$artifact
export const sharedSelection: SubscriptionSelection = infoArtifact.selection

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
import type { QueryResult } from '@flamme-graphql/runtime'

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
function moduleArtifact(module: unknown): {
  readonly kind: string;
  readonly name: string;
  readonly raw: string;
  readonly hash: string;
} {
  if (typeof module !== 'object' || module === null || !('default' in module)) {
    throw new Error('the emitted module has no default export');
  }
  const value = module.default;
  if (
    typeof value !== 'object' ||
    value === null ||
    !('kind' in value) ||
    !('name' in value) ||
    !('raw' in value) ||
    !('hash' in value) ||
    typeof value.kind !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.raw !== 'string' ||
    typeof value.hash !== 'string'
  ) {
    throw new Error('the emitted module default export is not an artifact');
  }
  return { kind: value.kind, name: value.name, raw: value.raw, hash: value.hash };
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
      'runtime/selection.ts',
      'schema.graphql',
      'tsconfig.json',
      'vue.ts',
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

  it('prints minified operation wire raw, omits fragment raw, and hashes untrimmed bytes deterministically', () => {
    const infoDoc = compiled.document('Info');
    const spriteDoc = compiled.document('SpriteInfo');
    const expectedInfoHash = 'a9781e8014636df53dffe09d1720f174ed037f2c05840c726ebbe336b69da140';
    const expectedSpriteHash = 'cdbeee28470f53d9870c2b2ef4d2359dc433fa2109f6e9c89a967b5b04b48593';
    expect(infoDoc.raw).not.toContain('\n');
    expect(infoDoc.raw).toContain('query Info($id: Int! = 1,');
    expect(infoDoc.hash).toBe(expectedInfoHash);
    expect(spriteDoc.hash).toBe(expectedSpriteHash);
    expect(hashDocument(infoDoc.raw)).toBe(expectedInfoHash);
    expect(hashDocument(spriteDoc.raw)).toBe(expectedSpriteHash);
    expect(hashDocument('\n')).toBe(
      '01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b',
    );
    expect(hashDocument('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    const infoArtifact = files.get('artifacts/Info.ts') ?? '';
    expect(infoArtifact).toContain(`"hash": "${expectedInfoHash}"`);
    const spriteArtifact = files.get('artifacts/SpriteInfo.ts') ?? '';
    expect(spriteArtifact).toContain(`"hash": "${expectedSpriteHash}"`);
    expect(spriteArtifact).toContain('"raw": ""');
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
    const linkedModules = join(compiled.config.projectDir, 'node_modules/@flamme-graphql');
    await mkdir(linkedModules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    await symlink(
      join(REPO_ROOT, 'node_modules/vue'),
      join(compiled.config.projectDir, 'node_modules/vue'),
      'dir',
    ).catch(() => undefined);
    await writeFile(
      join(runtimeDir, 'tsconfig.check.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            paths: {
              $flamme: ['./index.ts'],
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
    ]).catch(
      (error: {
        readonly stdout?: string;
        readonly stderr?: string;
        readonly status?: number | null;
        readonly code?: string | number;
        readonly signal?: string | null;
      }) => {
        if (
          typeof error.status !== 'number' &&
          (error.signal === null || error.signal === undefined)
        ) {
          throw new Error(`tsc did not run: ${String(error.code)} ${String(error.signal)}`);
        }
        return { stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
      },
    );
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
    expect(unmasked).toContain('readonly __typename: "Species";');
    expect(unmasked).toContain('readonly __typename: "SpeciesMoveConnection";');
    expect(unmasked).not.toContain('readonly __typename: string;');
    expect(unmasked).toMatch(
      /readonly evolution_chain: ReadonlyArray<\{[\s\S]*readonly sprites: \{/,
    );
    expect(result88).toMatch(/readonly species: \{[\s\S]*?\} \| null;/);
    expect(unmasked).toMatch(/readonly species: \{[\s\S]*?\} \| null;/);
    expect(result88).toContain('readonly node: {');
    expect(result88).toMatch(/readonly node: \{[\s\S]*?\} \| null;/);
    const toggle = files.get('artifacts/ToggleFavorite.ts') ?? '';
    expect(toggle).toContain('"operations": [');
    expect(toggle).toContain('"action": "toggle"');
    expect(toggle).toContain('"list": "FavoriteSpecies"');
  });

  it('F1: every emitted artifact module evaluates to its own raw and hash', async () => {
    const { stripTypeScriptTypes } = await import('node:module');
    const evalDir = join(compiled.config.runtimeDir, '../.flamme-eval');
    await rm(evalDir, { recursive: true, force: true });
    const runtimeEntry = pathToFileURL(join(REPO_ROOT, 'packages/runtime/dist/index.js')).href;
    await Promise.all(
      [...files]
        .filter(([relative]) => relative.endsWith('.ts'))
        .map(async ([relative, content]) => {
          const target = join(evalDir, relative.replace(/\.ts$/, '.mjs'));
          await mkdir(dirname(target), { recursive: true });
          const js = stripTypeScriptTypes(content)
            .replaceAll('.js', '.mjs')
            .replaceAll("from '@flamme-graphql/runtime'", `from ${JSON.stringify(runtimeEntry)}`);
          await writeFile(target, js, 'utf8');
        }),
    );
    const artifacts = [...files].filter(([relative]) => relative.startsWith('artifacts/'));
    const checked = await Promise.all(
      artifacts.map(async ([relative]) => {
        const target = join(evalDir, relative.replace(/\.ts$/, '.mjs'));
        const module: unknown = await import(/* @vite-ignore */ pathToFileURL(target).href);
        const artifact = moduleArtifact(module);
        const ok =
          artifact.kind === 'fragment'
            ? artifact.raw === '' && artifact.hash === compiled.document(artifact.name).hash
            : hashDocument(artifact.raw) === artifact.hash;
        return { relative, ok };
      }),
    );
    await rm(evalDir, { recursive: true, force: true });
    expect(checked.filter((entry) => !entry.ok).map((entry) => entry.relative)).toEqual([]);
    expect(checked.length).toBeGreaterThanOrEqual(7);
  }, 60_000);

  it('compiles twice into identical bytes', async () => {
    const second = await generate(compiled.config, { check: true });
    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(second.written).toEqual([]);
    const third = await generate(compiled.config);
    expect(third.written).toEqual([]);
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
