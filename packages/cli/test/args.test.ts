import { describe, expect, it } from 'vitest';

import { parseArgs, type GenerateArgs, type ParseResult } from '../src/index.js';

/** Narrows a parse result to a parsed command, failing the test otherwise. */
function parsedCommand(result: ParseResult): GenerateArgs | undefined {
  return result.kind === 'command' && result.args.command === 'generate' ? result.args : undefined;
}

/** Asserts a usage error and returns it, so the test body needs no `if`. */
function usageError(result: ParseResult): Extract<ParseResult, { kind: 'usage-error' }> {
  expect(result.kind).toBe('usage-error');
  if (result.kind !== 'usage-error') {
    throw new Error(`expected a usage error, received "${result.kind}"`);
  }
  return result;
}

describe('parseArgs', () => {
  it('parses a bare generate command with every flag defaulted off', () => {
    expect(parseArgs(['generate'])).toEqual({
      kind: 'command',
      args: {
        command: 'generate',
        configFile: undefined,
        watch: false,
        force: false,
        silent: false,
      },
    });
  });

  it('parses every generate flag, in both --config spellings', () => {
    expect(
      parsedCommand(
        parseArgs(['generate', '--config', 'custom.ts', '--watch', '--force', '--silent']),
      ),
    ).toEqual({
      command: 'generate',
      configFile: 'custom.ts',
      watch: true,
      force: true,
      silent: true,
    });
    expect(parsedCommand(parseArgs(['generate', '--config=other.ts']))?.configFile).toBe(
      'other.ts',
    );
  });

  it('parses check and init with their own flags', () => {
    expect(parseArgs(['check', '--config', 'x.ts'])).toEqual({
      kind: 'command',
      args: { command: 'check', configFile: 'x.ts' },
    });
    expect(parseArgs(['check'])).toEqual({
      kind: 'command',
      args: { command: 'check', configFile: undefined },
    });
    expect(parseArgs(['init', '--dry-run'])).toEqual({
      kind: 'command',
      args: { command: 'init', dryRun: true },
    });
    expect(parseArgs(['init'])).toEqual({
      kind: 'command',
      args: { command: 'init', dryRun: false },
    });
  });

  it('rejects a flag that does not belong to the command', () => {
    const result = usageError(parseArgs(['check', '--watch']));
    expect(result.command).toBe('check');
    expect(result.message).toContain('--watch');
  });

  it('rejects --config for init, which has no config to point at', () => {
    expect(usageError(parseArgs(['init', '--config', 'x.ts'])).message).toContain('--config');
  });

  it('reports an unknown flag instead of ignoring it', () => {
    expect(usageError(parseArgs(['generate', '--nope'])).message).toContain('--nope');
  });

  it('reports a flag that is missing its value', () => {
    expect(usageError(parseArgs(['generate', '--config'])).message).toContain('--config');
    expect(usageError(parseArgs(['check', '--config='])).message).toContain('--config');
  });

  it('reports an unknown command', () => {
    const result = usageError(parseArgs(['frobnicate']));
    expect(result.command).toBeUndefined();
    expect(result.message).toContain('frobnicate');
  });

  it('reports a missing command', () => {
    expect(usageError(parseArgs([])).message).toContain('expected a command');
  });

  it('handles --help and --version, globally and per command', () => {
    expect(parseArgs(['--help'])).toEqual({ kind: 'help', command: undefined });
    expect(parseArgs(['-h'])).toEqual({ kind: 'help', command: undefined });
    expect(parseArgs(['generate', '--help'])).toEqual({ kind: 'help', command: 'generate' });
    expect(parseArgs(['init', '-h'])).toEqual({ kind: 'help', command: 'init' });
    expect(parseArgs(['--version'])).toEqual({ kind: 'version' });
    expect(parseArgs(['-v'])).toEqual({ kind: 'version' });
    expect(parseArgs(['generate', '-v'])).toEqual({ kind: 'version' });
  });
});
