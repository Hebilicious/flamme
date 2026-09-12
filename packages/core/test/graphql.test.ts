import { Kind, buildSchema, parse, print, validate, type DocumentNode } from 'graphql';
import { describe, expect, it } from 'vitest';

import { createArtifact } from '../src/index.js';

/**
 * Proves that the reference `graphql` implementation is resolvable and usable
 * from `@houdini-vue/core` (before this, `graphql` only resolved from the
 * example app). Parse, print and validate are the operations the compiler
 * pipeline needs.
 */
describe('@houdini-vue/core graphql reference implementation', () => {
  it('parses a document', () => {
    const document: DocumentNode = parse('query Pokemon { pokemon { id name } }');

    expect(document.kind).toBe(Kind.DOCUMENT);
    expect(document.definitions).toHaveLength(1);
  });

  it('prints a parsed document back to SDL', () => {
    expect(print(parse('query Pokemon{ pokemon { id } }'))).toBe(
      'query Pokemon {\n  pokemon {\n    id\n  }\n}',
    );
  });

  it('validates a document against a schema and reports errors', () => {
    const schema = buildSchema(`
      type Pokemon { id: ID! name: String! }
      type Query { pokemon: Pokemon }
    `);
    const errors = validate(schema, parse('query { missingField }'));

    expect(errors.length).toBeGreaterThan(0);
    expect(errors.map((error) => error.message).join('\n')).toContain('missingField');
  });

  it('feeds parsed documents into an artifact', () => {
    const artifact = createArtifact(
      'pokemon.json',
      print(parse('query Pokemon { pokemon { id } }')),
    );

    expect(artifact.name).toBe('pokemon.json');
    expect(artifact.code).toContain('pokemon');
  });
});
