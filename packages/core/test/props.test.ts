/**
 * The generated prop-descriptor module (`props.ts`, §3.6, §8.9).
 *
 * The SFC compiler erases `defineProps<Type>()` without evaluating the type, so a type argument can
 * never carry a runtime validator. These tests pin the emitted workaround: one runtime prop
 * descriptor per fragment, typed `PropType<Name$key>` and validated by the runtime's
 * `hasFragment`, plus the fixture-sync check that keeps the Vue suite's checked-in mirror equal to
 * what the emitter writes.
 */
import { GENERATED_BANNER } from '../src/emit.js';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { emitPropsModule, fragmentPropName } from '../src/props.js';

const VUE_MIRROR = fileURLToPath(new URL('../../vue/test/fakes/props.ts', import.meta.url));
/** Same switch as the golden tree: `UPDATE_GOLDENS=1` rewrites a generated file from the emitter. */
const UPDATE_GOLDENS = process.env['UPDATE_GOLDENS'] === '1';

/** Two fragments on `Species`, emitted with the generated tree's own artifact paths. */
const TWO_FRAGMENTS = [
  { name: 'SpriteInfo', rootType: 'Species' },
  { name: 'SpeciesPreview', rootType: 'Species' },
] as const;

describe('fragmentPropName', () => {
  it('lower-camels the fragment’s root type: the object a species fragment receives is `species`', () => {
    expect(fragmentPropName('Species')).toBe('species');
    expect(fragmentPropName('SpeciesMove')).toBe('speciesMove');
    expect(fragmentPropName('Move')).toBe('move');
  });
});

describe('emitPropsModule', () => {
  it('emits one validator and one descriptor per fragment, sorted by name, with the real imports', () => {
    const text = emitPropsModule(TWO_FRAGMENTS);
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
    expect(text).toContain(
      [
        'export const SpeciesPreviewProp = {',
        '  species: {',
        '    type: Object as PropType<SpeciesPreview$key>,',
        '    required: true,',
        '    validator: isSpeciesPreviewKey,',
        '  },',
        '} as const',
      ].join('\n'),
    );
    expect(text).toContain(
      [
        'export const SpriteInfoProp = {',
        '  species: {',
        '    type: Object as PropType<SpriteInfo$key>,',
        '    required: true,',
        '    validator: isSpriteInfoKey,',
        '  },',
        '} as const',
      ].join('\n'),
    );
    // sorted by fragment name, whatever order the caller passes
    expect(text.indexOf('isSpeciesPreviewKey')).toBeLessThan(text.indexOf('isSpriteInfoKey'));
    expect(emitPropsModule([...TWO_FRAGMENTS].toReversed())).toBe(text);
  });

  it('groups the `$key` imports of fragments that share an artifact module', () => {
    const text = emitPropsModule(TWO_FRAGMENTS, { artifactModule: () => './artifacts.js' });
    expect(text).toContain(
      "import type { SpeciesPreview$key, SpriteInfo$key } from './artifacts.js'",
    );
  });

  it('emits a self-describing module when the project declares no fragments', () => {
    const text = emitPropsModule([]);
    expect(text).toContain(GENERATED_BANNER);
    expect(text).toContain('no fragments');
    expect(text).not.toContain('export const');
  });

  it('keeps the Vue suite’s checked-in mirror byte-identical to the emitter output', async () => {
    // `packages/vue` must not depend on `@flamme/core` (D1), so its fixture carries a copy of this
    // module for its two fake fragments. The copy is only trustworthy while it stays byte-equal;
    // `UPDATE_GOLDENS=1` rewrites it from the emitter.
    const expected = emitPropsModule(TWO_FRAGMENTS, { artifactModule: () => './artifacts.js' });
    if (UPDATE_GOLDENS) {
      await writeFile(VUE_MIRROR, expected, 'utf8');
      return;
    }
    const mirror = await readFile(VUE_MIRROR, 'utf8');
    expect(mirror).toBe(expected);
  });
});
