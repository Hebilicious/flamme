/**
 * `@when` / `@when_not`, type level: a conditional spread's fields are optional in the parent's
 * result, because the selection may not include them, while an unconditional sibling keeps its
 * required shape. The types mirror the emitter's output for the document in
 * `when-directive.test.ts`, which also asserts the emitted lines directly.
 */
import { expectTypeOf, test } from 'vitest';

/** `species { id ...SpriteInfo @mask_disable @when(argument: "isLoggedIn") }`. */
type Q$result = {
  readonly species: {
    readonly id: number;
    /** `@when`: present only when `$isLoggedIn` is true. */
    readonly name?: string;
    readonly sprites?: {
      readonly front: string;
    };
  } | null;
};

/** The value the assertions below read; `declare` keeps this file type-only. */
declare const species: NonNullable<Q$result['species']>;

test('a conditional field is optional in the generated type', () => {
  expectTypeOf(species['name']).toEqualTypeOf<string | undefined>();
  expectTypeOf(species['sprites']).toEqualTypeOf<{ readonly front: string } | undefined>();
  // an unconditional field is not
  expectTypeOf(species['id']).toEqualTypeOf<number>();
  const front = species.sprites?.front;
  expectTypeOf(front).toEqualTypeOf<string | undefined>();
});
