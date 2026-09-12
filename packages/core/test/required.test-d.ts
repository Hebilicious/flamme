/**
 * `@required`, type level: the generated `$result` types a required field non-null and the direct
 * parent of a required field nullable. The types below mirror the emitter's output for the document
 * in `required-directive.test.ts`; that file also compiles the *actually emitted* tree with `tsc`,
 * where a `// @ts-expect-error` on the same null check is the assertion.
 */
import { expectTypeOf, test } from 'vitest';

/** `query Q { species(id: $id) { id name } pokemon(first: 1) { edges { cursor @required node @required { id } } } }`. */
type Q$result = {
  readonly species: {
    readonly id: number;
    readonly name: string;
  } | null;
  readonly pokemon: {
    /** `edges: [SpeciesEdge!]!` is non-null in the schema; its required children make it nullable. */
    readonly edges: ReadonlyArray<{
      /** `@required` on a nullable `String`: non-null in the type. */
      readonly cursor: string;
      /** `@required` on a nullable object: non-null in the type, so its own fields are reachable. */
      readonly node: {
        readonly id: number;
      };
    }> | null;
  };
};

/** The values the assertions below read; `declare` keeps this file type-only. */
type Edge = NonNullable<Q$result['pokemon']['edges']>[number];
declare const edge: Edge;
declare const connection: Q$result['pokemon'];
declare const species: Q$result['species'];

test('a @required field is non-null, so a null check can never be true', () => {
  expectTypeOf<Edge['cursor']>().toEqualTypeOf<string>();
  expectTypeOf<Edge['cursor']>().not.toEqualTypeOf<string | null>();
  // TypeScript allows `=== null` on any type (it cannot know a server ignored `@required`), so the
  // assertion is the narrowing: with no null in the type, the checked branch is `never`.
  if (edge.cursor === null) {
    const impossible: never = edge.cursor;
    void impossible;
  }
  if (edge.node === null) {
    const impossible: never = edge.node;
    void impossible;
  }
  expectTypeOf(edge.cursor).toEqualTypeOf<string>();
});

test('the direct parent of a required field is nullable, because the runtime nulls it', () => {
  expectTypeOf<Q$result['pokemon']['edges']>().toEqualTypeOf<
    ReadonlyArray<{ readonly cursor: string; readonly node: { readonly id: number } }> | null
  >();
  if (connection.edges === null) {
    // ...and here the null check does narrow to `null`
    const stopped: null = connection.edges;
    void stopped;
  }
  // @ts-expect-error `edges` includes null, so it is not assignable to the non-null list type
  const list: ReadonlyArray<unknown> = connection.edges;
  void list;
});

test('a field without @required keeps its schema nullability', () => {
  expectTypeOf<NonNullable<Q$result['species']>['id']>().toEqualTypeOf<number>();
  expectTypeOf(species).toEqualTypeOf<{ readonly id: number; readonly name: string } | null>();
  expectTypeOf<Q$result['species']>().toEqualTypeOf<
    { readonly id: number; readonly name: string } | null
  >();
});
