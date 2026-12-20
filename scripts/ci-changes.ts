/**
 * Computes which CI gate jobs must run for a pull request or push event.
 *
 * Fails open to all gates when `--full` is set, on non-pull-request events,
 * when the changed-file list cannot be determined, or when any path is unclassified.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const GATES = ['rust', 'packages', 'docs', 'apps', 'benchmarks'] as const;
type Gate = (typeof GATES)[number];

const INERT_RULES: readonly RegExp[] = [
  /^\.agents\//u,
  /^\.claude\//u,
  /^AGENTS\.md$/u,
  /^CLAUDE\.md$/u,
  /^LICENSE$/u,
  /^\.gitignore$/u,
  /^\.editorconfig$/u,
  /^research\//u,
  /^spec\//u,
  /^docs\//u,
  /^README\.md$/u,
  /^scripts\/check-semantic\.sh$/u,
];

const RULES: readonly (readonly [RegExp, readonly Gate[]])[] = [
  [/^crates\//u, GATES],
  [/^Cargo\.(toml|lock)$/u, GATES],
  [/^rust-toolchain\.toml$/u, GATES],
  [/^packages\/effect\//u, ['packages', 'docs']],
  [/^packages\/nuxt\//u, ['packages', 'docs', 'apps']],
  [/^packages\//u, ['packages', 'docs', 'apps', 'benchmarks']],
  [/^scripts\/check-npm-install\.ts$/u, ['packages']],
  [/^apps\/docs\/content\/client-benchmarks\.md$/u, ['docs', 'benchmarks']],
  [/^apps\/docs\//u, ['docs']],
  [/^brand\//u, ['docs']],
  [/^apps\/(pokedex|nuxt-pokedex|storefront)\//u, ['apps']],
  [/^benchmarks\/clients\//u, ['benchmarks']],
];

function decide(files: readonly string[] | null, full = false): Record<Gate, boolean> {
  if (full || files === null) {
    return { rust: true, packages: true, docs: true, apps: true, benchmarks: true };
  }
  const active = new Set<Gate>();
  for (const raw of files) {
    const file = raw.trim();
    if (file.length === 0) {
      continue;
    }
    if (INERT_RULES.some((pattern) => pattern.test(file))) {
      continue;
    }
    const matched = RULES.find(([pattern]) => pattern.test(file));
    if (matched === undefined) {
      return { rust: true, packages: true, docs: true, apps: true, benchmarks: true };
    }
    for (const gate of matched[1]) {
      active.add(gate);
    }
  }
  return {
    rust: active.has('rust'),
    packages: active.has('packages'),
    docs: active.has('docs'),
    apps: active.has('apps'),
    benchmarks: active.has('benchmarks'),
  };
}

function changedFilesFromGit(): string[] | null {
  try {
    const stdout = execFileSync('git', ['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD'], {
      encoding: 'utf8',
    });
    return stdout.split(/\r?\n/u).filter((line) => line.length > 0);
  } catch {
    console.log('Could not diff HEAD^1..HEAD; running every job.');
    return null;
  }
}

function resolveInputs(argv: readonly string[]): {
  readonly files: readonly string[] | null;
  readonly full: boolean;
} {
  if (argv.includes('--full')) {
    return { files: null, full: true };
  }
  const pathsIndex = argv.indexOf('--paths');
  if (pathsIndex !== -1) {
    const filePath = argv[pathsIndex + 1];
    if (filePath === undefined) {
      throw new Error('ci-changes: --paths requires a file path');
    }
    const files = readFileSync(filePath, 'utf8')
      .split(/\r?\n/u)
      .filter((line) => line.length > 0);
    return { files, full: false };
  }
  if (process.env['EVENT_NAME'] !== 'pull_request') {
    return { files: null, full: true };
  }
  return { files: changedFilesFromGit(), full: false };
}

const { files, full } = resolveInputs(process.argv.slice(2));
const outputs = decide(files, full);
const lines = GATES.map((gate) => `${gate}=${outputs[gate] ? 'true' : 'false'}\n`).join('');
process.stdout.write(lines);

const githubOutput = process.env['GITHUB_OUTPUT'];
if (githubOutput !== undefined && githubOutput.length > 0) {
  appendFileSync(githubOutput, lines, 'utf8');
}
