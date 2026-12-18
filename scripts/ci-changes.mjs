import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** @type {readonly string[]} */
export const GATES = ['rust', 'packages', 'docs', 'apps', 'benchmarks'];

/** @type {readonly RegExp[]} */
const INERT_RULES = [
  /^\.agents\//u,
  /^\.claude\//u,
  /^AGENTS\.md$/u,
  /^CLAUDE\.md$/u,
  /^LICENSE$/u,
  /^\.gitignore$/u,
  /^\.editorconfig$/u,
  /^research\//u,
  /^spec\//u,
  /^README\.md$/u,
  /^scripts\/check-semantic\.sh$/u,
];

/** @type {readonly (readonly [RegExp, readonly string[]])[]} */
const RULES = [
  [/^crates\//u, GATES],
  [/^Cargo\.(toml|lock)$/u, GATES],
  [/^rust-toolchain\.toml$/u, GATES],
  [/^packages\/effect\//u, ['packages', 'docs']],
  [/^packages\/nuxt\//u, ['packages', 'docs', 'apps']],
  [/^packages\//u, ['packages', 'docs', 'apps', 'benchmarks']],
  [/^scripts\/check-npm-install\.ts$/u, ['packages']],
  [/^apps\/docs\/content\/client-benchmarks\.md$/u, ['docs', 'benchmarks']],
  [/^apps\/docs\//u, ['docs']],
  [/^apps\/(pokedex|nuxt-pokedex|storefront)\//u, ['apps']],
  [/^benchmarks\/clients\//u, ['benchmarks']],
];

/**
 * Computes which CI gate jobs must run for a changed-file list.
 * Fails open to all gates when `full` is set, `files` is null, or any path is unclassified.
 *
 * @param {readonly string[] | null} files
 * @param {boolean} [full]
 * @returns {Record<string, boolean>}
 */
export function decide(files, full = false) {
  if (full || files === null) {
    return Object.fromEntries(GATES.map((gate) => [gate, true]));
  }
  /** @type {Set<string>} */
  const active = new Set();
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
      return Object.fromEntries(GATES.map((gate) => [gate, true]));
    }
    for (const gate of matched[1]) {
      active.add(gate);
    }
  }
  return Object.fromEntries(GATES.map((gate) => [gate, active.has(gate)]));
}

function main() {
  const args = process.argv.slice(2);
  const full = args.includes('--full');
  const pathsIndex = args.indexOf('--paths');
  const files =
    pathsIndex === -1
      ? null
      : readFileSync(args[pathsIndex + 1] ?? '', 'utf8')
          .split(/\r?\n/u)
          .filter((line) => line.length > 0);
  const outputs = decide(files, full);
  for (const [gate, enabled] of Object.entries(outputs)) {
    process.stdout.write(`${gate}=${enabled ? 'true' : 'false'}\n`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
