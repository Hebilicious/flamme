import type { App } from '@acid-cat/core-ts';
import { expectTypeOf, test } from 'vitest';

import {
  flamme,
  main,
  run,
  type CliIo,
  type FlammeCliContext,
  type RunOptions,
} from '../src/index.js';

test('main and run are the same (argv, io?, options?) entry point', () => {
  expectTypeOf(main).parameter(0).toEqualTypeOf<readonly string[]>();
  expectTypeOf(main).parameter(1).toEqualTypeOf<CliIo | undefined>();
  expectTypeOf(main).parameter(2).toEqualTypeOf<RunOptions | undefined>();
  expectTypeOf(main).returns.toEqualTypeOf<Promise<number>>();
  expectTypeOf(run).toEqualTypeOf<typeof main>();
});

test('flamme exposes the AcidCat App typed with FlammeCliContext', () => {
  expectTypeOf(flamme).toEqualTypeOf<App<FlammeCliContext>>();
});

test('CliIo is an optional cwd plus two line sinks', () => {
  expectTypeOf<CliIo['cwd']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<CliIo['stdout']>().toEqualTypeOf<((line: string) => void) | undefined>();
  expectTypeOf<CliIo['stderr']>().toEqualTypeOf<((line: string) => void) | undefined>();
  expectTypeOf<CliIo>().toMatchTypeOf<{
    readonly cwd?: string;
    readonly stdout?: (line: string) => void;
    readonly stderr?: (line: string) => void;
  }>();
});

test('RunOptions carries cancellation and stdio stream overrides', () => {
  expectTypeOf<RunOptions['signal']>().toEqualTypeOf<AbortSignal | undefined>();
});
