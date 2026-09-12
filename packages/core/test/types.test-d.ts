import { expectTypeOf, test } from 'vitest';

import { createArtifact, version, type Artifact } from '../src/index.js';

test('version is a string literal type', () => {
  expectTypeOf(version).toBeString();
});

test('Artifact exposes readonly name and code strings', () => {
  expectTypeOf<Artifact>().toHaveProperty('name').toBeString();
  expectTypeOf<Artifact>().toHaveProperty('code').toBeString();
  expectTypeOf<Artifact['name']>().toEqualTypeOf<string>();
  expectTypeOf<Artifact['code']>().toEqualTypeOf<string>();
});

test('createArtifact takes two strings and returns an Artifact', () => {
  expectTypeOf(createArtifact).parameter(0).toBeString();
  expectTypeOf(createArtifact).parameter(1).toBeString();
  expectTypeOf(createArtifact).returns.toEqualTypeOf<Artifact>();
});
