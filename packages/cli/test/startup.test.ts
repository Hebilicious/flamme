import { expect, it, vi } from 'vitest';

import { run } from '../src/index.js';

vi.mock('@flamme-graphql/core', () => {
  throw new Error('the compiler was loaded');
});

it.each([['--version'], ['--help'], ['generate', '--help']])(
  'answers flamme %s %s without loading the compiler',
  async (...argv) => {
    expect(await run(argv, { stdout: () => {}, stderr: () => {} })).toBe(0);
  },
);
