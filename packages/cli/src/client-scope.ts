/**
 * `--client <name>` (`spec/spec.md` §4.10): what the flag means before a command runs, and which
 * diagnostics belong to which client once one has.
 *
 * Two jobs live here because they answer the same question from two sides. {@link clientScopeOf}
 * turns a name into the client's own config, so `check --client shop` compiles the shop schema and
 * the shop documents and nothing else. {@link attributeClient} turns the flat diagnostic list a
 * multi-client project reports into `(diagnostic, client)` rows, so the human and `--json` surfaces
 * can name the client a diagnostic came from.
 *
 * Ownership is read from the config's globs (`claimingClients`), not guessed from a file path: a
 * document belongs to the client whose `include` matches it, which is the same rule the compiler
 * resolves `FLM2006`/`FLM2007` with. A diagnostic whose file no client claims is **project-level**
 * (a schema failure, `FLM2006` itself, a plugin failure) and carries no client marker: inventing one
 * would attribute a project-wide failure to whichever client happened to be compiled first.
 */

import {
  clientConfig,
  clientsOf,
  ConfigError,
  isMultiClient,
  matchesAny,
  toPosix,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';

/** A diagnostic plus the client it was reported for; `client` is absent for project-level ones. */
export interface ClientDiagnostic {
  readonly diagnostic: Diagnostic;
  readonly client?: string;
}

/**
 * Checks that `--client <name>` names a client of a multi-client project, or returns `undefined`
 * without the flag.
 *
 * Both refusals are usage errors of the command line, not of the config file, so they are reported
 * before anything is compiled: `--client` on a single-schema project has no such concept, and a name
 * the config does not declare is a typo the message can correct by listing the declared ones.
 * `ConfigError` is what the CLI turns into exit code 2 and one `flamme: FLM2001: …` line.
 */
export function assertClientName(config: ResolvedConfig, name: string | undefined): void {
  if (name === undefined) {
    return;
  }
  if (!isMultiClient(config)) {
    throw new ConfigError(
      'FLM2001',
      `--client ${name} needs a multi-client project: this config declares one schema, not a "clients" record.`,
    );
  }
  const declared = clientsOf(config).map((client) => client.name);
  if (!declared.includes(name)) {
    throw new ConfigError(
      'FLM2001',
      `--client ${name} is not one of the project's clients (${declared.length === 0 ? 'none' : declared.join(', ')}).`,
    );
  }
}

/**
 * The config `--client <name>` compiles with: the project config without the flag, the client's own
 * schema, globs, scalars and generated directory with it.
 */
export function clientScopeOf(config: ResolvedConfig, name: string | undefined): ResolvedConfig {
  assertClientName(config, name);
  return name === undefined ? config : clientConfig(config, name);
}

/**
 * Every client whose globs claim `file`, in declaration order; empty for a project with one schema or
 * a file no client owns. The config walk is already project-relative posix, which is the spelling
 * the diagnostic locations carry.
 */
function ownersOf(config: ResolvedConfig, file: string): readonly string[] {
  const path = toPosix(file);
  return clientsOf(config)
    .filter((client) => matchesAny(client.include, path) && !matchesAny(client.exclude, path))
    .map((client) => client.name);
}

/**
 * One diagnostic row per diagnostic: tagged with its owning client when exactly one claims it, and
 * untagged when none or several do. A diagnostic under a file two clients claim (`FLM2007`) is
 * reported once, without a marker, because naming either client would be a coin toss.
 */
export function attributeClient(
  config: ResolvedConfig,
  diagnostics: readonly Diagnostic[],
): readonly ClientDiagnostic[] {
  return diagnostics.map((diagnostic) => {
    const owners = ownersOf(config, diagnostic.location.file);
    return owners.length === 1 && owners[0] !== undefined
      ? { diagnostic, client: owners[0] }
      : { diagnostic };
  });
}
