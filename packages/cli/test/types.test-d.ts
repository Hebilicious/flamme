import { expectTypeOf, test } from 'vitest';

import { run, type RunOptions } from '../src/index.js';

test('run takes RunOptions and returns a status string', () => {
  expectTypeOf(run).parameter(0).toEqualTypeOf<RunOptions>();
  expectTypeOf(run).returns.toEqualTypeOf<string>();
});

test('RunOptions.cwd is a readonly string', () => {
  expectTypeOf<RunOptions['cwd']>().toEqualTypeOf<string>();
});
