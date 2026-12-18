/**
 * Publishes all `@flamme-graphql/*` packages to npm idempotently via npm Trusted
 * Publishing (OIDC + SLSA provenance), publishing the 6 platform native packages
 * before `@flamme-graphql/core` and remaining packages in topological order.
 *
 * Usage: `node --experimental-strip-types scripts/npm-publish.ts [--dry-run]`
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { NATIVE_TARGETS } from '../packages/core/src/native.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface PublishTarget {
  readonly name: string;
  readonly dir: string;
  readonly requiredPaths: readonly string[];
}

interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly private?: unknown;
  readonly license?: unknown;
  readonly publishConfig?: { readonly access?: unknown };
}

const JS_PACKAGES: readonly PublishTarget[] = [
  {
    name: '@flamme-graphql/runtime',
    dir: 'packages/runtime',
    requiredPaths: ['dist/index.js', 'dist/public.d.ts'],
  },
  { name: '@flamme-graphql/local', dir: 'packages/local', requiredPaths: ['dist/index.js'] },
  { name: '@flamme-graphql/vue', dir: 'packages/vue', requiredPaths: ['dist/index.js'] },
  { name: '@flamme-graphql/core', dir: 'packages/core', requiredPaths: ['dist/index.js'] },
  { name: '@flamme-graphql/router', dir: 'packages/router', requiredPaths: ['dist/index.js'] },
  { name: '@flamme-graphql/vite', dir: 'packages/vite', requiredPaths: ['dist/index.js'] },
  {
    name: '@flamme-graphql/cli',
    dir: 'packages/cli',
    requiredPaths: ['dist/index.js', 'dist/bin/bin.js', 'dist/bin/package.json'],
  },
  { name: '@flamme-graphql/nuxt', dir: 'packages/nuxt', requiredPaths: ['dist/module.js'] },
  { name: '@flamme-graphql/effect', dir: 'packages/effect', requiredPaths: ['dist/index.js'] },
];

export const PUBLISH_TARGETS: readonly PublishTarget[] = [
  ...NATIVE_TARGETS.map((target) => ({
    name: target.packageName,
    dir: join('packages/core/npm', target.triplet),
    requiredPaths: [target.binaryName],
  })),
  ...JS_PACKAGES,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readManifest(dir: string): PackageManifest {
  const manifestPath = join(ROOT, dir, 'package.json');
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (
    !isRecord(parsed) ||
    typeof parsed['name'] !== 'string' ||
    typeof parsed['version'] !== 'string'
  ) {
    throw new Error(`${manifestPath} must declare string "name" and "version"`);
  }
  const publishConfig = isRecord(parsed['publishConfig'])
    ? { access: parsed['publishConfig']['access'] }
    : undefined;
  return {
    name: parsed['name'],
    version: parsed['version'],
    private: parsed['private'],
    license: parsed['license'],
    ...(publishConfig !== undefined ? { publishConfig } : {}),
  };
}

export function validateTarget(target: PublishTarget, manifest: PackageManifest): void {
  if (manifest.name !== target.name) {
    throw new Error(
      `${target.dir}/package.json has name ${manifest.name}, expected ${target.name}`,
    );
  }
  if (manifest.private === true) {
    throw new Error(`${target.name} must not set "private": true`);
  }
  if (manifest.publishConfig?.access !== 'public') {
    throw new Error(`${target.name} must set "publishConfig": { "access": "public" }`);
  }
  if (manifest.license !== 'MIT') {
    throw new Error(`${target.name} must set "license": "MIT"`);
  }
  for (const required of ['LICENSE', 'README.md', ...target.requiredPaths]) {
    const fullPath = join(ROOT, target.dir, required);
    if (!existsSync(fullPath)) {
      throw new Error(`${target.name} is missing required release artifact ${fullPath}`);
    }
  }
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
  target: PublishTarget,
  version: string,
  dryRun: boolean,
  attempt = 1,
  maxAttempts = 3,
): Promise<void> {
  try {
    runPublish(target.dir, dryRun);
  } catch (error) {
    if (dryRun || (await isNpmVersionPublished(target.name, version))) {
      return;
    }
    if (attempt >= maxAttempts) {
      throw error;
    }
    const delayMs = attempt * 10_000;
    const summary =
      error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error);
    console.log(
      `npm: publish attempt ${attempt} for ${target.name}@${version} failed, retrying in ${delayMs / 1000}s: ${summary}`,
    );
    await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    await publishWithRetry(target, version, dryRun, attempt + 1, maxAttempts);
  }
}

async function publishSequentially(
  entries: readonly { readonly target: PublishTarget; readonly manifest: PackageManifest }[],
  dryRun: boolean,
  index = 0,
): Promise<void> {
  const current = entries[index];
  if (current === undefined) {
    return;
  }
  const { target, manifest } = current;
  if (manifest.version === '0.0.0') {
    console.log(`npm: ${manifest.name}@0.0.0 is unreleased placeholder, skipping`);
  } else {
    const alreadyPublished = await isNpmVersionPublished(manifest.name, manifest.version);
    if (alreadyPublished) {
      console.log(`npm: ${manifest.name}@${manifest.version} is already published, skipping`);
    } else {
      await publishWithRetry(target, manifest.version, dryRun);
      console.log(
        `npm: ${dryRun ? 'dry-run ready' : 'published'} ${manifest.name}@${manifest.version}`,
      );
    }
  }
  await publishSequentially(entries, dryRun, index + 1);
}

export function validateReleaseTargets(
  entries: readonly { readonly target: PublishTarget; readonly manifest: PackageManifest }[],
): void {
  const coreEntry = entries.find((entry) => entry.target.name === '@flamme-graphql/core');
  if (coreEntry === undefined) {
    throw new Error('Missing @flamme-graphql/core publish target');
  }
  for (const nativeTarget of NATIVE_TARGETS) {
    const entry = entries.find((item) => item.target.name === nativeTarget.packageName);
    if (entry === undefined || entry.manifest.version !== coreEntry.manifest.version) {
      throw new Error(
        `Version mismatch: ${nativeTarget.packageName} is ${entry?.manifest.version ?? 'missing'}, expected ${coreEntry.manifest.version}`,
      );
    }
  }
  for (const { target, manifest } of entries) {
    if (manifest.version !== '0.0.0') {
      validateTarget(target, manifest);
    }
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const manifests = PUBLISH_TARGETS.map((target) => ({
    target,
    manifest: readManifest(target.dir),
  }));

  validateReleaseTargets(manifests);
  await publishSequentially(manifests, dryRun);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
