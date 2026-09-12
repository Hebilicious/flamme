import { describe, expect, it } from 'vitest';

import { run } from '../src/index.js';

describe('@houdini-vue/cli', () => {
  it('reports the working directory', () => {
    expect(run({ cwd: '/tmp/app' })).toBe('houdini-vue 0.0.0: nothing to generate in /tmp/app');
  });
});
