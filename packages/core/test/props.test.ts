/**
 * The generated prop-descriptor module (`props.ts`, §3.6, §8.9).
 *
 * The SFC compiler erases `defineProps<Type>()` without evaluating the type, so a type argument can
 * never carry a runtime validator. These tests pin the emitted workaround: one runtime prop
 * descriptor per fragment, typed `PropType<Name$key>` and validated by the runtime's
 * `hasFragment`, plus the fixture-sync check that keeps the Vue suite's checked-in mirror equal to
 * what the compiler writes.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GENERATED_BANNER } from '../src/generated.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture } from './harness.js';

const VUE_MIRROR = fileURLToPath(new URL('../../vue/test/fakes/props.ts', import.meta.url));
/** Same switch as the golden tree: `UPDATE_GOLDENS=1` rewrites a generated file from the compiler. */
const UPDATE_GOLDENS = process.env['UPDATE_GOLDENS'] === '1';

/**
 * Four fragments, one per name shape the prop descriptor lower-camels: `Species` → `species`,
 * `SpeciesMove` → `speciesMove` and `Move` → `move`.
 */
const FRAGMENTS = {
  'src/Info.gql': 'query Info { species(id: 1) { id ...SpeciesPreview } }',
  'src/SpeciesPreview.gql':
    'fragment SpeciesPreview on Species @loading { name id ...SpriteInfo }',
  'src/SpriteInfo.gql': 'fragment SpriteInfo on Species @loading { name sprites { front } }',
  'src/MoveInfo.gql':
    'query MoveInfo { species(id: 1) { id moves(first: 1) { edges { node { ...MoveDisplay } } } } }',
  'src/MoveDisplay.gql':
    'fragment MoveDisplay on SpeciesMove @loading { learned_at method move { ...MoveName } }',
  'src/MoveName.gql': 'fragment MoveName on Move { name }',
};

/** The two fragments the Vue suite's checked-in mirror covers. */
const MIRROR_FRAGMENTS = {
  'src/Info.gql': 'query Info { species(id: 1) { id ...SpeciesPreview } }',
  'src/SpeciesPreview.gql':
    'fragment SpeciesPreview on Species @loading { name id ...SpriteInfo }',
  'src/SpriteInfo.gql': 'fragment SpriteInfo on Species @loading { name sprites { front } }',
};

/** Compiles one props fixture against the PoC schema. */
async function compileProps(files: Readonly<Record<string, string>>) {
  return compileFixture({ 'schema.graphql': await readFixtureSchema(), ...files });
}

/** One fragment's validator and descriptor, as the compiler lays the block out. */
function descriptor(name: string, prop: string): string {
  return [
    `export const ${name}Prop = {`,
    `  ${prop}: {`,
    `    type: Object as PropType<${name}$key>,`,
    '    required: true,',
    `    validator: is${name}Key,`,
    '  },',
    '} as const',
  ].join('\n');
}

/** Everything from the first fragment block on: the part the Vue mirror copies verbatim. */
const BLOCK_MARKER = '/**\n * The runtime validator behind';

function fragmentBlocks(source: string): string {
  const at = source.indexOf(BLOCK_MARKER);
  if (at === -1) {
    throw new Error('the generated module has no fragment block');
  }
  return source.slice(at);
}

/**
 * The mirror's import block, rebuilt from the compiler's per-module imports: the mirror groups the
 * two `$key` imports into one `./artifacts.js` line, because `packages/vue`'s fixture artifacts all
 * live in that one module.
 */
function withGroupedImports(source: string): string {
  const perModule = [
    "import type { SpeciesPreview$key } from './artifacts/SpeciesPreview'\n",
    "import type { SpriteInfo$key } from './artifacts/SpriteInfo'\n",
  ];
  for (const line of perModule) {
    if (!source.includes(line)) {
      throw new Error(`the compiler no longer emits ${line.trim()}`);
    }
  }
  const grouped = perModule.reduce((text, line) => text.replace(line, ''), source);
  const anchor = "import { hasFragment } from '@flamme/runtime'\n";
  return grouped.replace(
    anchor,
    `${anchor}import type { SpeciesPreview$key, SpriteInfo$key } from './artifacts.js'\n`,
  );
}

describe('the prop descriptor module', () => {
  it('lower-camels each fragment’s root type: a Species fragment gets `species`, a SpeciesMove one `speciesMove`', async () => {
    const compiled = await compileProps(FRAGMENTS);
    const text = compiled.file('props.ts');
    // the object a species fragment receives is `species`
    expect(text).toContain(descriptor('SpeciesPreview', 'species'));
    expect(text).toContain(descriptor('SpriteInfo', 'species'));
    expect(text).toContain(descriptor('MoveDisplay', 'speciesMove'));
    expect(text).toContain(descriptor('MoveName', 'move'));
    await compiled.dispose();
  });

  it('emits one validator and one descriptor per fragment, sorted by name, with the real imports', async () => {
    const compiled = await compileProps(FRAGMENTS);
    const text = compiled.file('props.ts');
    // the module doc names the one thing that cannot be fixed and the two directive decisions
    expect(text).toContain(GENERATED_BANNER);
    expect(text).toContain('A type argument alone cannot carry a runtime validator');
    expect(text).toContain('@vue/compiler-sfc');
    expect(text).toContain('`@when`/`@when_not` on a spread never removes the reference');
    expect(text).toContain('`@mask_disable` writes no marker at all');
    // the imports are the vue descriptor type, the runtime helper and the generated `$key` types
    expect(text).toContain("import type { PropType } from 'vue'");
    expect(text).toContain("import { hasFragment } from '@flamme/runtime'");
    expect(text).toContain("import type { SpeciesPreview$key } from './artifacts/SpeciesPreview'");
    expect(text).toContain("import type { SpriteInfo$key } from './artifacts/SpriteInfo'");
    // the validator is a thin predicate over the runtime helper
    expect(text).toContain(
      [
        'export function isSpeciesPreviewKey(value: unknown): value is SpeciesPreview$key {',
        "  return hasFragment(value, 'SpeciesPreview')",
        '}',
      ].join('\n'),
    );
    // the descriptor carries the generated type and the validator, not just `Object`
    expect(text).toContain(descriptor('SpeciesPreview', 'species'));
    expect(text).toContain(descriptor('SpriteInfo', 'species'));
    // sorted by fragment name
    expect(text.indexOf('isSpeciesPreviewKey')).toBeLessThan(text.indexOf('isSpriteInfoKey'));
    await compiled.dispose();

    // Dropped: "groups the `$key` imports of fragments that share an artifact module"
    // and "whatever order the caller passes". Both pinned the options of the deleted
    // TypeScript emitter (`artifactModule`): the compiler imports each `$key` from its
    // own `./artifacts/<Name>` module and sorts the fragments, and no config reaches
    // either decision.
  });

  it('emits a self-describing module when the project declares no fragments', async () => {
    const compiled = await compileProps({
      'src/Q.gql': 'query Q { species(id: 1) { id } }',
    });
    const text = compiled.file('props.ts');
    expect(text).toContain(GENERATED_BANNER);
    expect(text).toContain('no fragments');
    expect(text).not.toContain('export const');
    await compiled.dispose();
  });

  it('keeps the Vue suite’s checked-in mirror equal to the compiler output', async () => {
    // `packages/vue` must not depend on `@flamme/core` (D1), so its fixture carries a copy of this
    // module for its two fake fragments. The copy is only trustworthy while it stays byte-equal;
    // `UPDATE_GOLDENS=1` rewrites it from the compiler.
    const compiled = await compileProps(MIRROR_FRAGMENTS);
    try {
      const emitted = compiled.file('props.ts');
      if (UPDATE_GOLDENS) {
        await writeFile(VUE_MIRROR, withGroupedImports(emitted), 'utf8');
        return;
      }
      const mirror = await readFile(VUE_MIRROR, 'utf8');
      // The descriptors and the module doc are the compiler's own bytes. Only the import block
      // differs: the compiler imports each `$key` from its own artifact module, while the mirror
      // groups the two into `./artifacts.js` for a fixture whose artifacts share that module.
      expect(fragmentBlocks(mirror)).toBe(fragmentBlocks(emitted));
      expect(withGroupedImports(emitted)).toBe(mirror);
    } finally {
      await compiled.dispose();
    }
  });
});
