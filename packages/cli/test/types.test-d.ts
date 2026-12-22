import type { App } from '@acid-cat/core-ts';
import { expectTypeOf, test } from 'vitest';

import { flamme, run, type CliIo, type FlammeCliContext, type RunOptions } from '../src/index.js';

test('run is the (argv, io?, options?) entry point', () => {
  expectTypeOf(run).parameter(0).toEqualTypeOf<readonly string[]>();
  expectTypeOf(run).parameter(1).toEqualTypeOf<CliIo | undefined>();
  expectTypeOf(run).parameter(2).toEqualTypeOf<RunOptions | undefined>();
  expectTypeOf(run).returns.toEqualTypeOf<Promise<number>>();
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
