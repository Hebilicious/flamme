import { expectTypeOf, test } from 'vitest';

import { createArtifact, version } from '../src/index.js';

test('createArtifact returns an Artifact', () => {
  expectTypeOf(createArtifact).returns.toHaveProperty('name').toBeString();
  expectTypeOf(version).toBeString();
});
