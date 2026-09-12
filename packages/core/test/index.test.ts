import { describe, expect, it } from 'vitest';

import { createArtifact, version } from '../src/index.js';

describe('@houdini-vue/core', () => {
  it('exposes a version', () => {
    expect(version).toBe('0.0.0');
  });

  it('creates artifacts', () => {
    const artifact = createArtifact('query.json', '{ "kind": "Document" }');

    expect(artifact.name).toBe('query.json');
    expect(artifact.code).toContain('Document');
  });
});
