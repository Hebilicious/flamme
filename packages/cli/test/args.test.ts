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
        persisted: false,
        client: undefined,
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
      persisted: false,
      client: undefined,
    });
    expect(parsedCommand(parseArgs(['generate', '--config=other.ts']))?.configFile).toBe(
      'other.ts',
    );
  });

  it('parses check and init with their own flags', () => {
    expect(parseArgs(['check', '--config', 'x.ts'])).toEqual({
      kind: 'command',
      args: {
        command: 'check',
        configFile: 'x.ts',
        json: false,
        persisted: false,
        client: undefined,
      },
    });
    expect(parseArgs(['check', '--json', '--persisted'])).toEqual({
      kind: 'command',
      args: {
        command: 'check',
        configFile: undefined,
        json: true,
        persisted: true,
        client: undefined,
      },
    });
    expect(parseArgs(['generate', '--persisted'])).toEqual({
      kind: 'command',
      args: {
        command: 'generate',
        configFile: undefined,
        watch: false,
        force: false,
        silent: false,
        persisted: true,
        client: undefined,
      },
    });
    expect(parseArgs(['explain', 'Favorites'])).toEqual({
      kind: 'command',
      args: {
        command: 'explain',
        configFile: undefined,
        document: 'Favorites',
        fragment: undefined,
        json: false,
        client: undefined,
      },
    });
    expect(parseArgs(['explain', '--fragment=Preview'])).toEqual({
      kind: 'command',
      args: {
        command: 'explain',
        configFile: undefined,
        document: undefined,
        fragment: 'Preview',
        json: false,
        client: undefined,
      },
    });
    expect(parseArgs(['explain', '--json', 'Favorites'])).toEqual({
      kind: 'command',
      args: {
        command: 'explain',
        configFile: undefined,
        document: 'Favorites',
        fragment: undefined,
        json: true,
        client: undefined,
      },
    });
    expect(parseArgs(['refs', 'Preview', '--config', 'x.ts'])).toEqual({
      kind: 'command',
      args: {
        command: 'refs',
        configFile: 'x.ts',
        fragment: 'Preview',
        json: false,
        client: undefined,
      },
    });
    expect(parseArgs(['refs', '--json', 'Preview'])).toEqual({
      kind: 'command',
      args: {
        command: 'refs',
        configFile: undefined,
        fragment: 'Preview',
        json: true,
        client: undefined,
      },
    });
    expect(usageError(parseArgs(['explain'])).message).toContain('--fragment');
    expect(usageError(parseArgs(['refs'])).message).toContain('fragment name');
    expect(usageError(parseArgs(['explain', '--fragment='])).message).toContain('--fragment');
    expect(usageError(parseArgs(['explain', '--fragment'])).message).toContain('--fragment');
    expect(usageError(parseArgs(['explain', 'A', 'B'])).message).toContain('one document name');
    expect(usageError(parseArgs(['refs', 'A', 'B'])).message).toContain('one fragment name');
    expect(usageError(parseArgs(['generate', 'stray'])).message).toContain('stray');
    expect(usageError(parseArgs(['check', 'stray'])).message).toContain('stray');
    expect(usageError(parseArgs(['init', 'stray'])).message).toContain('stray');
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
    // `--json` is a diagnostics/report flag: `generate` writes a tree and has no report to shape.
    expect(usageError(parseArgs(['generate', '--json'])).message).toContain('--json');
    expect(usageError(parseArgs(['init', '--json'])).message).toContain('--json');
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

  it('marks a usage error as JSON only when --json was parsed before the bad token', () => {
    // The flag was seen first, so the caller still gets its one JSON error value on stdout.
    expect(usageError(parseArgs(['check', '--json', '--bogus'])).json).toBe(true);
    expect(usageError(parseArgs(['refs', 'A', '--json', 'B'])).json).toBe(true);
    // The parser stops at the first bad token, so a `--json` after it was never parsed.
    expect(usageError(parseArgs(['check', '--bogus', '--json'])).json).toBe(false);
    // `--json` is not a flag of these commands, so its presence is itself the error.
    expect(usageError(parseArgs(['generate', '--json'])).json).toBe(false);
    expect(usageError(parseArgs(['frobnicate'])).json).toBe(false);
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
