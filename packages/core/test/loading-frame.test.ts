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

import { Cache, isLoaded, isPending, PendingValue } from '@flamme/runtime';

import { resolveConfig } from '../src/config.js';
import { emitArtifact } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema } from '../src/schema.js';
import { prepareProject } from '../src/validate.js';
import { createFixtureProject, readFixtureSchema } from './fixtures.js';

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
    const project = await createFixtureProject({
      'schema.graphql': await readFixtureSchema(),
      'src/Frames.gql': FRAMES,
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
        project.root,
      );
      const schema = await loadSchema(config, {
        scalars: config.scalars,
        types: config.types,
        defaultKeys: config.defaultKeys,
      });
      const extracted = await extractProject(config);
      const index = prepareProject({ config, schema, documents: extracted.documents }).index;
      const artifact = extracted.documents
        .map((document) => buildIr(document, index, schema, config))
        .find((entry): entry is IrDocument => entry.name === 'Frames');
      if (artifact === undefined) {
        throw new Error('the Frames query did not compile');
      }
      const species = artifact.selection.fields?.['species']?.selection?.fields;
      expect(species?.['evolution_chain']?.loading).toEqual({ kind: 'value' });
      expect(species?.['moves']?.selection?.fields?.['edges']?.loading).toEqual({
        kind: 'continue',
        list: { depth: 1, count: 2 },
      });

      const source = emitArtifact(artifact, schema, config);
      const frame = frameBranch(source, 'Frames');
      expect(frame).toContain('readonly evolution_chain: LoadingType;');
      expect(frame).not.toContain('evolution_chain: ReadonlyArray');
      // the counted list keeps its array-of-frames shape (K1d)
      expect(frame).toMatch(/readonly edges: ReadonlyArray<\{\n\s*readonly node:/);
      expect(frame).toContain('readonly " $loadingFrame": true;');

      const result = source.slice(
        source.indexOf('export type Frames$result'),
        source.indexOf('} | {'),
      );
      expect(result).toContain('readonly evolution_chain: ReadonlyArray<{');
    } finally {
      await project.dispose();
    }
  });

  it('delivers a single Pending the generated type describes, and frames for the counted list', async () => {
    const project = await createFixtureProject({
      'schema.graphql': await readFixtureSchema(),
      'src/Frames.gql': FRAMES,
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
        project.root,
      );
      const schema = await loadSchema(config, {
        scalars: config.scalars,
        types: config.types,
        defaultKeys: config.defaultKeys,
      });
      const extracted = await extractProject(config);
      const index = prepareProject({ config, schema, documents: extracted.documents }).index;
      const artifact = extracted.documents
        .map((document) => buildIr(document, index, schema, config))
        .find((entry) => entry.name === 'Frames');
      if (artifact === undefined) {
        throw new Error('the Frames query did not compile');
      }
      const cache = new Cache({ defaultKeys: ['id'] });
      const read = cache.read<Record<string, unknown>>({
        selection: artifact.selection,
        variables: { id: 1, first: 1 },
        loading: true,
      });
      const species = asRecord(asRecord(read.data)['species']);
      expect(isLoaded(species)).toBe(false);
      // the whole list is one `Pending` *value* (not an array, not a frame object)
      expect(species['evolution_chain']).toBe(PendingValue);
      expect(Array.isArray(species['evolution_chain'])).toBe(false);
      expect(isPending(species['evolution_chain'])).toBe(true);
      // the counted list is an array of `count` frames, exactly as the type says
      const moves = asRecord(species['moves']);
      const edges = moves['edges'];
      expect(Array.isArray(edges)).toBe(true);
      expect(Array.isArray(edges) ? edges : []).toHaveLength(2);
      expect(isPending(edges)).toBe(true);
      expect(isPending(moves['pageInfo'])).toBe(true);
    } finally {
      await project.dispose();
    }
  });
});
