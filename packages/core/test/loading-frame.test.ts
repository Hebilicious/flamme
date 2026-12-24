/**
 * Item 3: a list field under a `@loading` cascade **without** `@loading(count:)` is a
 * single `Pending` — "instead of a single `Pending`" is how §7.2 describes what `count`
 * replaces — so the frame variant types it `LoadingType`, and the runtime (which turns
 * `kind: 'value'` into `PendingValue`) already agrees. `@loading(count: n)` is what makes
 * the frame an array of `n` frames.
 *
 * The matching type-level pin is `loading-frame.test-d.ts`.
 */
import { describe, expect, it } from 'vitest';

import { Cache, isLoaded, isPending, PendingValue } from '@flamme-graphql/runtime';

import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const FRAMES = `query Frames($id: Int! = 1) @loading {
	species(id: $id) {
		id
		evolution_chain {
			id
		}
		moves(first: 1) @paginate(mode: SinglePage, name: "Paged_loading_frame_test") {
			edges @loading(count: 2) {
				node {
					learned_at
				}
			}
			pageInfo {
				hasNextPage
			}
		}
	}
}
`;

/** The one project every case compiles: the fixture schema plus the `Frames` query. */
async function framesProject(): Promise<CompiledFixture> {
  return compileFixture(
    {
      'schema.graphql': await readFixtureSchema(),
      'src/Frames.gql': FRAMES,
    },
    { include: ['src/**/*.gql'] },
  );
}

/** A plain-object view; throws when the value is not an object, so a failure names the shape. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  return value;
}

/** The frame branch of a `$result` union (`<loaded> | <frame>`), or `''` without one. */
function frameBranch(source: string, name: string): string {
  const start = source.indexOf(`export type ${name}$result`);
  const end = source.indexOf(`export type ${name}$input`);
  const block = source.slice(start, end);
  const split = block.indexOf('} | {');
  return split < 0 ? '' : block.slice(split + 5, block.lastIndexOf('};'));
}

describe('item 3 — a list without @loading(count:) is one Pending in the frame', () => {
  it('records kind `value` for the list and `continue` for the counted list', async () => {
    const compiled = await framesProject();
    try {
      expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const artifact = compiled.document('Frames');
      const species = artifact.selection.fields?.['species']?.selection?.fields;
      expect(species?.['evolution_chain']?.loading).toEqual({ kind: 'value' });
      expect(species?.['moves']?.selection?.fields?.['edges']?.loading).toEqual({
        kind: 'continue',
        list: { depth: 1, count: 2 },
      });

      const source = compiled.artifact('Frames');
      const frame = frameBranch(source, 'Frames');
      expect(frame).toContain('readonly evolution_chain: LoadingType;');
      expect(frame).not.toContain('evolution_chain: ReadonlyArray');
      expect(frame).toMatch(/readonly edges: ReadonlyArray<\{\n\s*readonly node:/);
      expect(frame).toContain('readonly " $loadingFrame": true;');

      const result = source.slice(
        source.indexOf('export type Frames$result'),
        source.indexOf('} | {'),
      );
      expect(result).toContain('readonly evolution_chain: ReadonlyArray<{');
    } finally {
      await compiled.dispose();
    }
  });

  it('delivers a single Pending the generated type describes, and frames for the counted list', async () => {
    const compiled = await framesProject();
    try {
      expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const artifact = compiled.document('Frames');
      const cache = new Cache({ defaultKeys: ['id'] });
      const read = cache.read<Record<string, unknown>>({
        selection: artifact.selection,
        variables: { id: 1, first: 1 },
        loading: true,
      });
      const species = asRecord(asRecord(read.data)['species']);
      expect(isLoaded(species)).toBe(false);
      expect(species['evolution_chain']).toBe(PendingValue);
      expect(Array.isArray(species['evolution_chain'])).toBe(false);
      expect(isPending(species['evolution_chain'])).toBe(true);
      const moves = asRecord(species['moves']);
      const edges = moves['edges'];
      expect(Array.isArray(edges)).toBe(true);
      expect(Array.isArray(edges) ? edges : []).toHaveLength(2);
      expect(isPending(edges)).toBe(true);
      expect(isPending(moves['pageInfo'])).toBe(true);
    } finally {
      await compiled.dispose();
    }
  });

  it('brands root @loading results and emits sorted cacheMerge from types.<Type>.merge', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': await readFixtureSchema(),
        'src/Catalog.gql': `query Catalog @loading {
          favorites @loading(count: 2) {
            id
            name
          }
        }`,
      },
      {
        include: ['src/**/*.gql'],
        types: {
          SpeciesSprites: { merge: true },
          SpeciesMedia: { merge: true },
          Species: { keys: ['id'] },
        },
      },
    );
    try {
      expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const catalog = compiled.artifact('Catalog');
      const loadedPart = catalog.slice(
        catalog.indexOf('export type Catalog$result'),
        catalog.indexOf('} | {'),
      );
      const framePart = frameBranch(catalog, 'Catalog');
      expect(loadedPart).toContain('readonly " $loadingFrame"?: undefined;');
      expect(framePart).toContain('readonly " $loadingFrame": true;');

      const runtimeIndex = compiled.tree.get('runtime/index.ts') ?? '';
      expect(runtimeIndex).toContain(
        'export const cacheMerge: readonly string[] = ["SpeciesMedia", "SpeciesSprites"]',
      );
    } finally {
      await compiled.dispose();
    }
  });
});
