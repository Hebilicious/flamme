/**
 * `@required` (spec §7.13, Houdini's `@required`): a nullable field (or every field a spread
 * contributes) is non-null in the generated types, and the null it may still produce at runtime
 * bubbles to its direct parent, which the compiler therefore marks nullable. The runtime half is
 * exercised end to end against the emitted selection: a missing or null required field nulls the
 * enclosing object, reports `partial: true` and warns through the DEV diagnostic channel.
 *
 * The documents are compiled by the one compiler there is, through the shared harness; the IR
 * fields, the emitted artifact bytes and the diagnostics are read from that run.
 *
 * The type-level pin for the same emitted lines is `required.test-d.ts`; this file's last test
 * compiles the emitted tree with `tsc`, where a null check on a required field must narrow to
 * `never` (and a `null` check on its nullable parent must not).
 */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { Cache } from '@flamme/runtime';

import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

/**
 * The runtime's poison `__typename` for an abstract parent whose required child is missing
 * (`REQUIRED_MISSING_TYPENAME`, pinned by `@flamme/runtime`'s exports test). Spelled literally here
 * so this suite fails on the behaviour, not on an import.
 */
const POISON_TYPENAME = "@required field missing; don't match this";

/** `true` when `value` is a plain object (the read results below are untyped on purpose). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object view of a value; throws when the value is not an object, so a failure names the shape. */
function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  return value;
}

/** Compiles `documents` (posix path → text) against `sdl` (the PoC schema by default). */
async function compile(
  documents: Readonly<Record<string, string>>,
  sdl?: string,
): Promise<CompiledFixture> {
  return compileFixture(
    { 'schema.graphql': sdl ?? (await readFixtureSchema()), ...documents },
    { include: ['src/**/*.{gql,ts,vue}'] },
  );
}

/** A payload whose `Species` is complete and whose single edge is built from `edge`. */
function edgePayload(edge: Record<string, unknown>): Record<string, unknown> {
  return {
    species: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
    pokemon: {
      __typename: 'SpeciesConnection',
      edges: [{ __typename: 'SpeciesEdge', ...edge }],
    },
  };
}

/** One `FieldSpec` by selection path, so a failure names the step that is missing. */
function specAt(artifact: IrDocument, ...path: readonly string[]) {
  let selection = artifact.selection;
  for (const step of path.slice(0, -1)) {
    const next = selection.fields?.[step]?.selection;
    if (next === undefined) {
      throw new Error(`no selection at "${path.join('.')}" (missing "${step}")`);
    }
    selection = next;
  }
  const name = path[path.length - 1] ?? '';
  const spec = selection.fields?.[name];
  if (spec === undefined) {
    throw new Error(`no field "${name}" at "${path.join('.')}"`);
  }
  return spec;
}

/**
 * `SpeciesEdge.cursor` and `SpeciesEdge.node` are the PoC schema's nullable fields reachable from a
 * query, and `edges: [SpeciesEdge!]!` is non-null, so it is the direct parent the null bubbles to.
 */
const REQUIRED_QUERY = `query Q($id: Int!) {
	species(id: $id) {
		id
		name
	}
	pokemon(first: 1) {
		edges {
			cursor @required
			node @required {
				id
			}
		}
	}
}
`;

/** The same requirement expressed on a spread: every field the fragment contributes is required. */
const SPREAD_QUERY = `query Q($id: Int!) {
	species(id: $id) {
		id
	}
	pokemon(first: 1) {
		edges {
			...EdgeFields @required
		}
	}
}
`;

const EDGE_FIELDS = 'fragment EdgeFields on SpeciesEdge { cursor node { id } }\n';

const UNION_SDL = `type Query {
	item: Item
}

union Item = Book | Movie

type Book {
	id: ID!
	title: String
}

type Movie {
	id: ID!
	title: String
}
`;

const UNION_QUERY = `query ItemQuery {
	item {
		... on Book {
			title @required
		}
		... on Movie {
			id
		}
	}
}
`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('@required — compiler', () => {
  it('is accepted, no longer reserved, and stripped from raw', async () => {
    const result = await compile({ 'src/Q.gql': REQUIRED_QUERY });
    try {
      // The directive is accepted: no error, and no "reserved directive" finding either.
      // (`SUPPORTED_DIRECTIVES`/`RESERVED_DIRECTIVES` were the deleted validator's own tables;
      // what a project observes is the diagnostic list and the printed document.)
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(result.diagnostics.map((entry) => entry.code)).not.toContain('FLM1008');
      expect(result.document('Q').raw).not.toContain('@required');
    } finally {
      await result.dispose();
    }
  });

  it('records `required: true` and drops the field nullability', async () => {
    const result = await compile({ 'src/Q.gql': REQUIRED_QUERY });
    try {
      const artifact = result.document('Q');
      for (const name of ['cursor', 'node']) {
        const spec = specAt(artifact, 'pokemon', 'edges', name);
        expect(spec.required).toBe(true);
        expect(spec.nullable).toBeUndefined();
      }
      // a non-required sibling keeps its schema nullability
      expect(specAt(artifact, 'species').required).toBeUndefined();
      expect(specAt(artifact, 'species').nullable).toBe(true);
    } finally {
      await result.dispose();
    }
  });

  it('makes the direct parent nullable so the null has somewhere to land', async () => {
    const result = await compile({ 'src/Q.gql': REQUIRED_QUERY });
    try {
      const artifact = result.document('Q');
      // `edges: [SpeciesEdge!]!` is non-null in the schema; its direct children are required, so the
      // compiler marks the list nullable (`ReadonlyArray<…> | null`) and leaves `pokemon` (non-null,
      // no required direct child) alone.
      const edges = specAt(artifact, 'pokemon', 'edges');
      expect(edges.nullable).toBe(true);
      expect(edges.required).toBeUndefined();
      expect(specAt(artifact, 'pokemon').nullable).toBeUndefined();
      const source = result.artifact(artifact.name);
      expect(source).toMatch(/readonly edges: ReadonlyArray<\{/);
      expect(source).toMatch(/readonly cursor: string;/);
    } finally {
      await result.dispose();
    }
  });

  it('marks every field a `@required` spread contributes', async () => {
    const result = await compile({
      'src/Q.gql': SPREAD_QUERY,
      'src/E.gql': EDGE_FIELDS,
    });
    try {
      const artifact = result.document('Q');
      for (const name of ['cursor', 'node']) {
        const spec = specAt(artifact, 'pokemon', 'edges', name);
        expect(spec.required).toBe(true);
        expect(spec.nullable).toBeUndefined();
        // a masked spread's fields stay out of the parent's own result...
        expect(spec.visible).toBe(false);
      }
      // ...so the parent's list is nullable either way, and `$unmasked` shows the required shape
      expect(specAt(artifact, 'pokemon', 'edges').nullable).toBe(true);
      const source = result.artifact(artifact.name);
      expect(source).toContain('readonly cursor: string;');
    } finally {
      await result.dispose();
    }
  });

  it('emits `abstractHasRequired` for an abstract parent with a required child', async () => {
    const result = await compile({ 'src/Q.gql': UNION_QUERY }, UNION_SDL);
    try {
      const artifact = result.document('ItemQuery');
      const item = specAt(artifact, 'item');
      expect(item.abstract).toBe(true);
      expect(item.abstractHasRequired).toBe(true);
      expect(item.nullable).toBe(true);
      const source = result.artifact(artifact.name);
      // the required field renders non-null inside its branch
      expect(source).toMatch(/readonly title: string;/);
    } finally {
      await result.dispose();
    }
  });

  it('warns when @required is redundant and rejects it where it cannot apply', async () => {
    const redundant = await compile({
      'src/Q.gql': 'query Q($id: Int!) { species(id: $id) { id name @required } }',
    });
    try {
      const diagnostics = redundant.diagnostics.filter((entry) => entry.code === 'FLM1011');
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.severity).toBe('warning');
      expect(diagnostics[0]?.message).toContain('already non-null');
    } finally {
      await redundant.dispose();
    }

    const listOperation = await compile({
      'src/L.gql': 'query L { favorites @list(name: "Fav") { id } }',
      'src/Q.gql':
        'mutation Q { toggleFavorite(id: 1) { species { id ...Fav_insert @required } } }',
    });
    try {
      const diagnostics = listOperation.diagnostics.filter(
        (entry) => entry.code === 'FLM1008' && entry.message.includes('list operation'),
      );
      expect(diagnostics).toHaveLength(1);
    } finally {
      await listOperation.dispose();
    }

    const wrongLocation = await compile({ 'src/Q.gql': 'query Q @required { species(id: 1) { id } }' });
    try {
      expect(wrongLocation.diagnostics.map((entry) => entry.code)).toContain('FLM1007');
    } finally {
      await wrongLocation.dispose();
    }
  });
});

describe('@required — runtime', () => {
  /** The generated selection, written into a real cache the way `writeDocument` does. */
  async function seededCacheWith(
    payload: Record<string, unknown>,
  ): Promise<{ cache: Cache; selection: IrDocument['selection'] }> {
    const result = await compile({ 'src/Q.gql': REQUIRED_QUERY });
    try {
      const artifact = result.document('Q');
      const cache = new Cache({ defaultKeys: ['id'] });
      cache.write({ selection: artifact.selection, data: payload, variables: { id: 1, first: 1 } });
      return { cache, selection: artifact.selection };
    } finally {
      await result.dispose();
    }
  }

  it('nulls the enclosing list, reports partial and warns when the field is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { cache, selection } = await seededCacheWith(edgePayload({}));
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1, first: 1 } });
    const data = asRecord(read.data);
    expect(asRecord(data['pokemon'])['edges']).toBeNull();
    // the untouched sibling keeps its data
    expect(asRecord(data['species'])['name']).toBe('Bulbasaur');
    expect(read.partial).toBe(true);
    const messages = warn.mock.calls.map((call) => String(call[0])).join(' ');
    expect(messages).toContain('"cursor"');
    expect(messages).toContain('"node"');
  });

  it('nulls the enclosing list when the field is present but null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { cache, selection } = await seededCacheWith(
      edgePayload({ cursor: null, node: { __typename: 'Species', id: 1 } }),
    );
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1, first: 1 } });
    expect(asRecord(asRecord(read.data)['pokemon'])['edges']).toBeNull();
    expect(read.partial).toBe(true);
    expect(warn.mock.calls.map((call) => String(call[0])).join(' ')).toContain('"cursor"');
  });

  it('keeps the list and stays non-partial when the required fields are there', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { cache, selection } = await seededCacheWith(
      edgePayload({ cursor: '0', node: { __typename: 'Species', id: 1 } }),
    );
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1, first: 1 } });
    expect(read.partial).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    const edges = asRecord(asRecord(read.data)['pokemon'])['edges'];
    expect(Array.isArray(edges)).toBe(true);
  });

  it('poisons an abstract parent instead of nulling it (`abstractHasRequired`)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await compile({ 'src/Q.gql': UNION_QUERY }, UNION_SDL);
    try {
      const artifact = result.document('ItemQuery');
      const cache = new Cache({ defaultKeys: ['id'] });
      cache.write({
        selection: artifact.selection,
        data: { item: { __typename: 'Book', id: 'b1' } },
        variables: {},
      });
      const read = cache.read<Record<string, unknown>>({ selection: artifact.selection, variables: {} });
      const item = asRecord(asRecord(read.data)['item']);
      expect(item['__typename']).toBe(POISON_TYPENAME);
      expect(read.partial).toBe(true);
      expect(warn).toHaveBeenCalled();
    } finally {
      await result.dispose();
    }
  });
});

describe('@required — the generated type rejects a null check', () => {
  it('compiles an emitted tree where a required field narrows to `never` and its parent to null', async () => {
    const compiled = await compile({ 'src/Q.gql': REQUIRED_QUERY });
    try {
      // The harness already wrote the generated tree at `config.runtimeDir`; the check file joins it.
      const runtimeDir = compiled.config.runtimeDir;
      // TypeScript allows `=== null` on any type (it cannot know a server ignored `@required`), so
      // the assertion is the narrowing: a required field has no null branch, which makes the checked
      // value `never`, while the compiler-marked nullable parent narrows to `null` and stays
      // unassignable to a non-null list (an unused suppression is itself a compile error).
      await writeFile(
        join(runtimeDir, 'check.ts'),
        `import type { Q$result } from './artifacts/Q'

type Edge = NonNullable<Q$result['pokemon']['edges']>[number]
declare const cursor: Edge['cursor']
declare const node: Edge['node']
declare const edges: Q$result['pokemon']['edges']
declare const species: Q$result['species']

/** A null check on a @required field can never be true: it narrows to never. */
export function checkCursor(): void {
	if (cursor === null) {
		const impossible: never = cursor
		void impossible
	}
}

/** The same for a required object field: no null branch either. */
export function checkNode(): void {
	if (node === null) {
		const impossible: never = node
		void impossible
	}
}

/** The null the runtime produces lives on the parent instead. */
export function checkEdges(): void {
	if (edges === null) {
		const stopped: null = edges
		void stopped
	}
	// @ts-expect-error edges is nullable (a required child can null it), so the non-null slot rejects it
	const list: ReadonlyArray<unknown> = edges
	void list
}

/** A field with no required child keeps its schema nullability. */
export function checkSpecies(): void {
	if (species === null) {
		const stopped: null = species
		void stopped
	}
}

/** ...and the positive direction holds: the required fields are usable without a guard. */
export const okCursor: string = cursor
export const okNode: { readonly id: number } = node
`,
        'utf8',
      );
      const linkedModules = join(compiled.config.projectDir, 'node_modules/@flamme');
      await mkdir(linkedModules, { recursive: true });
      await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
        () => undefined,
      );
      await writeFile(
        join(runtimeDir, 'tsconfig.check.json'),
        JSON.stringify({
          compilerOptions: {
            baseUrl: '.',
            paths: { '$flamme': ['./index.ts'], '$flamme/*': ['./*'] },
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
          include: ['./**/*.ts'],
        }),
        'utf8',
      );
      const { stderr } = await execFileAsync('node', [TSC, '-p', join(runtimeDir, 'tsconfig.check.json')]);
      expect(stderr).toBe('');
    } finally {
      await compiled.dispose();
    }
  });
});
