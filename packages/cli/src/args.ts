/**
 * Hand-rolled argv parsing for the three commands (`spec/spec.md` §10.5). The
 * accepted surface is a closed set, so a small parser beats a general-purpose
 * one; it never throws, and every rejection carries a message for the user.
 */

/** Commands the CLI accepts. */
export type CommandName = 'generate' | 'check' | 'init';

/** Parsed `houdini-vue generate` invocation. */
export interface GenerateArgs {
  /** Discriminant. */
  readonly command: 'generate';
  /** Explicit config file from `--config`, or `undefined` to search the project. */
  readonly configFile: string | undefined;
  /** `--watch`: keep running and rebuild on every change. */
  readonly watch: boolean;
  /** `--force`: rewrite every generated file, changed or not. */
  readonly force: boolean;
  /** `--silent`: print nothing on success. */
  readonly silent: boolean;
}

/** Parsed `houdini-vue check` invocation. */
export interface CheckArgs {
  /** Discriminant. */
  readonly command: 'check';
  /** Explicit config file from `--config`, or `undefined` to search the project. */
  readonly configFile: string | undefined;
}

/** Parsed `houdini-vue init` invocation. */
export interface InitArgs {
  /** Discriminant. */
  readonly command: 'init';
  /** `--dry-run`: print the diff and write nothing. */
  readonly dryRun: boolean;
}

/** Any parsed command line. */
export type ParsedArgs = GenerateArgs | CheckArgs | InitArgs;

/** What {@link parseArgs} decided. */
export type ParseResult =
  | { readonly kind: 'command'; readonly args: ParsedArgs }
  | { readonly kind: 'help'; readonly command: CommandName | undefined }
  | { readonly kind: 'version' }
  | {
      readonly kind: 'usage-error';
      readonly command: CommandName | undefined;
      readonly message: string;
    };

/** The prefix of the one flag that takes a value. */
const CONFIG_PREFIX = '--config=';

/** Flags each command accepts, beyond `--config` and the global `--help`/`--version`. */
const COMMAND_FLAGS: Readonly<Record<CommandName, readonly string[]>> = {
  generate: ['--watch', '--force', '--silent'],
  check: [],
  init: ['--dry-run'],
};

/** Usage line and one-line summary per command, for the help text. */
const COMMAND_USAGE: readonly { readonly command: CommandName; readonly usage: string }[] = [
  { command: 'generate', usage: 'generate [--config <path>] [--watch] [--force] [--silent]' },
  { command: 'check', usage: 'check [--config <path>]' },
  { command: 'init', usage: 'init [--dry-run]' },
];

/** One option line of the help text, with the commands that accept it. */
interface OptionLine {
  /** How the option is written in the help text (`--config <path>`). */
  readonly flag: string;
  /** One-line explanation. */
  readonly description: string;
  /** Commands that accept it; empty means every command plus the global surface. */
  readonly commands: readonly CommandName[];
}

/** Every option, in help order. */
const OPTION_LINES: readonly OptionLine[] = [
  {
    flag: '--config <path>',
    description: 'use an explicit config file instead of searching',
    commands: ['generate', 'check'],
  },
  { flag: '--watch', description: 'rebuild on every change', commands: ['generate'] },
  { flag: '--force', description: 'rewrite unchanged files too', commands: ['generate'] },
  { flag: '--silent', description: 'print nothing on success', commands: ['generate'] },
  { flag: '--dry-run', description: 'print the diff and write nothing', commands: ['init'] },
  { flag: '-h, --help', description: 'show this help', commands: [] },
  { flag: '-v, --version', description: 'print the CLI version', commands: [] },
];

/** True for a token that names a command. */
function isCommand(value: string): value is CommandName {
  return COMMAND_USAGE.some((entry) => entry.command === value);
}

/** A usage-error result. */
function usageError(command: CommandName | undefined, message: string): ParseResult {
  return { kind: 'usage-error', command, message };
}

/** True when `--help`/`-h` or `--version`/`-v` was given after the command. */
function globalFlag(command: CommandName, flags: readonly string[]): ParseResult | undefined {
  for (const flag of flags) {
    if (flag === '--help' || flag === '-h') {
      return { kind: 'help', command };
    }
    if (flag === '--version' || flag === '-v') {
      return { kind: 'version' };
    }
  }
  return undefined;
}

/** Builds the command-specific args once every flag is validated. */
function buildArgs(
  command: CommandName,
  configFile: string | undefined,
  seen: ReadonlySet<string>,
): ParsedArgs {
  if (command === 'generate') {
    return {
      command,
      configFile,
      watch: seen.has('--watch'),
      force: seen.has('--force'),
      silent: seen.has('--silent'),
    };
  }
  if (command === 'check') {
    return { command, configFile };
  }
  return { command, dryRun: seen.has('--dry-run') };
}

/** Parses the flags that follow a known command. */
function parseCommand(command: CommandName, flags: readonly string[]): ParseResult {
  const queue = [...flags];
  const seen = new Set<string>();
  let configFile: string | undefined;
  let flag = queue.shift();
  while (flag !== undefined) {
    const inline = flag.startsWith(CONFIG_PREFIX) ? flag.slice(CONFIG_PREFIX.length) : undefined;
    if (command !== 'init' && (flag === '--config' || inline !== undefined)) {
      const value = inline ?? queue.shift();
      if (value === undefined || value.length === 0) {
        return usageError(command, '--config needs a path.');
      }
      configFile = value;
    } else if (COMMAND_FLAGS[command].includes(flag)) {
      seen.add(flag);
    } else {
      return usageError(command, `unknown option "${flag}" for "houdini-vue ${command}".`);
    }
    flag = queue.shift();
  }
  return { kind: 'command', args: buildArgs(command, configFile, seen) };
}

/** Parses argv without `node` and the script path; never throws. */
export function parseArgs(argv: readonly string[]): ParseResult {
  const first = argv[0];
  if (first === undefined) {
    return usageError(undefined, 'expected a command: generate, check or init.');
  }
  if (first === '--help' || first === '-h') {
    return { kind: 'help', command: undefined };
  }
  if (first === '--version' || first === '-v') {
    return { kind: 'version' };
  }
  if (!isCommand(first)) {
    return usageError(undefined, `unknown command "${first}".`);
  }
  const global = globalFlag(first, argv.slice(1));
  if (global !== undefined) {
    return global;
  }
  return parseCommand(first, argv.slice(1));
}

/** The `--help` text, optionally narrowed to one command. */
export function usageLines(command?: CommandName): readonly string[] {
  const commands = COMMAND_USAGE.filter(
    (entry) => command === undefined || entry.command === command,
  );
  const options = OPTION_LINES.filter(
    (entry) =>
      entry.commands.length === 0 || command === undefined || entry.commands.includes(command),
  );
  return [
    'houdini-vue — GraphQL codegen for Vue',
    '',
    'Usage:',
    ...commands.map((entry) => `  houdini-vue ${entry.usage}`),
    '',
    'Options:',
    ...options.map((entry) => `  ${entry.flag.padEnd(16)}${entry.description}`),
    '',
    'Exit codes:',
    '  0 success · 1 compile errors · 2 config or usage error · 3 schema load failure · 4 internal error',
  ];
}
