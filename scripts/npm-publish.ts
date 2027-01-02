/**
 * Publishes all `@flamme-graphql/*` packages to npm idempotently via npm Trusted
 * Publishing (OIDC + SLSA provenance), publishing the platform native packages
 * before `@flamme-graphql/core` and remaining packages in topological order.
 *
 * Usage: `node --experimental-strip-types scripts/npm-publish.ts [--check | --dry-run]`
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NATIVE_TARGETS, WASM_BINARY_NAME } from '../packages/core/src/native.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface PublishTarget {
  readonly dir: string;
  readonly nativeBinary?: string;
}

interface PackageVersion {
  readonly target: PublishTarget;
  readonly name: string;
  readonly version: string;
}

const PUBLISH_TARGETS: readonly PublishTarget[] = [
  ...NATIVE_TARGETS.map((target) => ({
    dir: join('packages/core/npm', target.triplet),
    nativeBinary: target.binaryName,
  })),
  { dir: 'packages/core/npm/wasm32-wasi', nativeBinary: WASM_BINARY_NAME },
  { dir: 'packages/runtime' },
  { dir: 'packages/local' },
  { dir: 'packages/vue' },
  { dir: 'packages/core' },
  { dir: 'packages/router' },
  { dir: 'packages/vite' },
  { dir: 'packages/cli' },
  { dir: 'packages/content-mapper' },
  { dir: 'packages/nuxt' },
  { dir: 'packages/effect' },
  { dir: 'packages/pothos' },
];

function readPackageVersion(target: PublishTarget): PackageVersion {
  const manifestPath = join(ROOT, target.dir, 'package.json');
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('name' in parsed) ||
    !('version' in parsed) ||
    typeof parsed.name !== 'string' ||
    typeof parsed.version !== 'string'
  ) {
    throw new Error(`${manifestPath} must declare string "name" and "version"`);
  }
  return { target, name: parsed.name, version: parsed.version };
}

async function isNpmVersionPublished(name: string, version: string): Promise<boolean> {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`);
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`npm registry returned ${response.status} for ${name}@${version}`);
  }
  return true;
}

function runPublish(dir: string, dryRun: boolean): void {
  const args = ['publish', '--access', 'public', '--provenance', '--no-git-checks'];
  console.log(`${dryRun ? 'would run' : 'running'} (${dir}): pnpm ${args.join(' ')}`);
  if (dryRun) {
    return;
  }
  const result = spawnSync('pnpm', args, {
    cwd: join(ROOT, dir),
    stdio: 'inherit',
  });
  if (result.error !== undefined) {
    throw new Error(`pnpm publish could not start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`pnpm publish in ${dir} exited with code ${result.status}`);
  }
}

async function publishWithRetry(
  entry: PackageVersion,
  dryRun: boolean,
  attempt = 1,
  maxAttempts = 3,
): Promise<void> {
  try {
    runPublish(entry.target.dir, dryRun);
  } catch (error) {
    if (dryRun || (await isNpmVersionPublished(entry.name, entry.version))) {
      return;
    }
    if (attempt >= maxAttempts) {
      throw error;
    }
    const delayMs = attempt * 10_000;
    const summary =
      error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error);
    console.log(
      `npm: publish attempt ${attempt} for ${entry.name}@${entry.version} failed, retrying in ${delayMs / 1000}s: ${summary}`,
    );
    await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    await publishWithRetry(entry, dryRun, attempt + 1, maxAttempts);
  }
}

async function publishSequentially(
  entries: readonly PackageVersion[],
  dryRun: boolean,
  index = 0,
): Promise<void> {
  const entry = entries[index];
  if (entry === undefined) {
    return;
  }
  if (entry.version === '0.0.0') {
    console.log(`npm: ${entry.name}@0.0.0 is unreleased placeholder, skipping`);
  } else if (await isNpmVersionPublished(entry.name, entry.version)) {
    console.log(`npm: ${entry.name}@${entry.version} is already published, skipping`);
  } else {
    await publishWithRetry(entry, dryRun);
    console.log(`npm: ${dryRun ? 'dry-run ready' : 'published'} ${entry.name}@${entry.version}`);
  }
  await publishSequentially(entries, dryRun, index + 1);
}

const checkOnly = process.argv.includes('--check');
const dryRun = process.argv.includes('--dry-run');
const entries = PUBLISH_TARGETS.map(readPackageVersion);
const coreEntry = entries.find((entry) => entry.name === '@flamme-graphql/core');
if (coreEntry === undefined) {
  throw new Error('Missing @flamme-graphql/core publish target');
}
for (const entry of entries) {
  if (entry.target.nativeBinary === undefined) {
    continue;
  }
  if (entry.version !== coreEntry.version) {
    throw new Error(
      `Version mismatch: ${entry.name} is ${entry.version}, expected ${coreEntry.version}`,
    );
  }
  if (
    !checkOnly &&
    entry.version !== '0.0.0' &&
    !existsSync(join(ROOT, entry.target.dir, entry.target.nativeBinary))
  ) {
    throw new Error(`Missing staged native binary for ${entry.name}: ${entry.target.nativeBinary}`);
  }
}

if (checkOnly) {
  const releasable = entries.filter((entry) => entry.version !== '0.0.0');
  const publishedFlags = await Promise.all(
    releasable.map((entry) => isNpmVersionPublished(entry.name, entry.version)),
  );
  const needsPublish = publishedFlags.some((published) => !published);
  const line = `needs_publish=${needsPublish ? 'true' : 'false'}\n`;
  process.stdout.write(line);
  const outputPath = process.env['GITHUB_OUTPUT'];
  if (outputPath !== undefined && outputPath.length > 0) {
    appendFileSync(outputPath, line, 'utf8');
  }
  process.exit(0);
}

await publishSequentially(entries, dryRun);
