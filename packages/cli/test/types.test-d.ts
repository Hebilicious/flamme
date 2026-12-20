import { expectTypeOf, test } from 'vitest';

import {
  EXIT_CODES,
  main,
  parseArgs,
  run,
  type CheckArgs,
  type CliIo,
  type ExitCode,
  type ExplainArgs,
  type GenerateArgs,
  type InitArgs,
  type LspArgs,
  type ParseResult,
  type ParsedArgs,
  type RefsArgs,
  type RunOptions,
} from '../src/index.js';

test('main and run are the same (argv, io?, options?) entry point', () => {
  expectTypeOf(main).parameter(0).toEqualTypeOf<readonly string[]>();
  expectTypeOf(main).parameter(1).toEqualTypeOf<CliIo | undefined>();
  expectTypeOf(main).parameter(2).toEqualTypeOf<RunOptions | undefined>();
  expectTypeOf(main).returns.toEqualTypeOf<Promise<ExitCode>>();
  expectTypeOf(run).toEqualTypeOf<typeof main>();
});

test('EXIT_CODES carries the five documented codes as literals', () => {
  expectTypeOf(EXIT_CODES).toEqualTypeOf<{
    readonly success: 0;
    readonly compileError: 1;
    readonly configError: 2;
    readonly schemaError: 3;
    readonly internalError: 4;
  }>();
  expectTypeOf<ExitCode>().toEqualTypeOf<0 | 1 | 2 | 3 | 4>();
});

test('parseArgs takes argv and returns a ParseResult union', () => {
  expectTypeOf(parseArgs).parameter(0).toEqualTypeOf<readonly string[]>();
  expectTypeOf(parseArgs).returns.toEqualTypeOf<ParseResult>();
});

test('parsed args are discriminated on command', () => {
  expectTypeOf<ParsedArgs['command']>().toEqualTypeOf<
    'generate' | 'check' | 'explain' | 'refs' | 'init' | 'lsp'
  >();
  expectTypeOf<GenerateArgs['command']>().toEqualTypeOf<'generate'>();
  expectTypeOf<GenerateArgs['configFile']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<GenerateArgs['watch']>().toEqualTypeOf<boolean>();
  expectTypeOf<GenerateArgs['force']>().toEqualTypeOf<boolean>();
  expectTypeOf<GenerateArgs['silent']>().toEqualTypeOf<boolean>();
  expectTypeOf<GenerateArgs['persisted']>().toEqualTypeOf<boolean>();
  expectTypeOf<CheckArgs['command']>().toEqualTypeOf<'check'>();
  expectTypeOf<CheckArgs['json']>().toEqualTypeOf<boolean>();
  expectTypeOf<CheckArgs['persisted']>().toEqualTypeOf<boolean>();
  expectTypeOf<ExplainArgs['command']>().toEqualTypeOf<'explain'>();
  expectTypeOf<ExplainArgs['document']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<ExplainArgs['fragment']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<RefsArgs['command']>().toEqualTypeOf<'refs'>();
  expectTypeOf<RefsArgs['fragment']>().toEqualTypeOf<string>();
  expectTypeOf<InitArgs['command']>().toEqualTypeOf<'init'>();
  expectTypeOf<InitArgs['dryRun']>().toEqualTypeOf<boolean>();
  expectTypeOf<LspArgs['command']>().toEqualTypeOf<'lsp'>();
  expectTypeOf<LspArgs['configFile']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<LspArgs['client']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<LspArgs['stdio']>().toEqualTypeOf<boolean>();
});

test('ParseResult narrows to a command, help, version or usage error', () => {
  const result = parseArgs(['generate']);
  if (result.kind === 'command') {
    expectTypeOf(result.args).toEqualTypeOf<ParsedArgs>();
  }
  expectTypeOf<ParseResult['kind']>().toEqualTypeOf<
    'command' | 'help' | 'version' | 'usage-error'
  >();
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

test('RunOptions carries only the watch abort seam', () => {
  expectTypeOf<RunOptions['signal']>().toEqualTypeOf<AbortSignal | undefined>();
});
