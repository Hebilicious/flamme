#!/usr/bin/env node
/**
 * Verifies that root `README.md` and publishable `packages/* /README.md` entry cards stay aligned
 * with the repository's live sources of truth: `.prototools`, `rust-toolchain.toml`,
 * `packages/* /package.json`, `packages/cli/src/acidcatgen/flamme.acidcat.json`, and
 * `apps/docs/content/`.
 *
 * Usage:  node --experimental-strip-types apps/docs/scripts/readme-sync.ts --check
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from './site-origin.ts';

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface ReadmeSyncResult {
  readonly current: boolean;
  readonly checkedPackages: number;
  readonly checkedCommands: number;
  readonly issues: readonly string[];
}

export interface ReadmeSyncOptions {
  readonly repoRoot?: string;
}

interface PublishablePackage {
  readonly dir: string;
  readonly name: string;
  readonly specifiers: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unquoteFrontMatterValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replaceAll("''", "'");
  }
  return raw;
}

function readFrontMatterSlug(filePath: string, fallback: string): string {
  const raw = readFileSync(filePath, 'utf8').replace(/\r\n/gu, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(raw);
  if (match === null) return fallback;
  for (const line of (match[1] ?? '').split('\n')) {
    const pair = /^slug:\s*(.*)$/u.exec(line.trim());
    if (pair?.[1] !== undefined) {
      const value = unquoteFrontMatterValue(pair[1].trim());
      if (value.length > 0) return value;
    }
  }
  return fallback;
}

function readToolchainVersions(root: string): ReadonlyMap<string, string> {
  const versions = new Map<string, string>();
  const prototools = readFileSync(resolve(root, '.prototools'), 'utf8');
  for (const rawLine of prototools.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.startsWith('[')) break;
    const match = /^([a-z0-9_-]+)\s*=\s*"([^"]+)"$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      versions.set(match[1], match[2]);
    }
  }
  const rustToolchain = readFileSync(resolve(root, 'rust-toolchain.toml'), 'utf8');
  const rustMatch = /^\s*channel\s*=\s*"([^"]+)"/mu.exec(rustToolchain);
  if (rustMatch?.[1] !== undefined) {
    versions.set('rust', rustMatch[1]);
  }
  return versions;
}

function readPublishablePackages(root: string): readonly PublishablePackage[] {
  const packagesDir = resolve(root, 'packages');
  const dirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((left, right) => left.localeCompare(right));
  const out: PublishablePackage[] = [];
  for (const dir of dirs) {
    const manifestPath = join(packagesDir, dir, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!isRecord(parsed) || parsed['private'] === true || typeof parsed['name'] !== 'string') {
      continue;
    }
    const name = parsed['name'];
    const exportsField = parsed['exports'];
    const specifiers: string[] = [];
    if (isRecord(exportsField)) {
      for (const subpath of Object.keys(exportsField)) {
        specifiers.push(subpath === '.' ? name : `${name}${subpath.slice(1)}`);
      }
    } else {
      specifiers.push(name);
    }
    out.push({ dir, name, specifiers });
  }
  return out;
}

function readCliAliases(root: string): readonly string[] {
  const catalogPath = resolve(root, 'packages/cli/src/acidcatgen/flamme.acidcat.json');
  const parsed: unknown = JSON.parse(readFileSync(catalogPath, 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed['targets'])) {
    throw new Error(`${catalogPath}: missing targets`);
  }
  const cliTarget = parsed['targets']['cli'];
  const cliOptions = isRecord(cliTarget) ? cliTarget['options'] : undefined;
  const cliConfig = isRecord(cliOptions) ? cliOptions['cli'] : undefined;
  const aliases = isRecord(cliConfig) ? cliConfig['aliases'] : undefined;
  if (!isRecord(aliases)) {
    throw new Error(`${catalogPath}: missing targets.cli.options.cli.aliases`);
  }
  return Object.keys(aliases).toSorted((left, right) => left.localeCompare(right));
}

function readDocsSlugs(root: string): {
  readonly pages: ReadonlySet<string>;
  readonly apiPackages: ReadonlySet<string>;
} {
  const contentDir = resolve(root, 'apps/docs/content');
  const pages = new Set<string>();
  for (const entry of readdirSync(contentDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      const fallback = entry.name.slice(0, -3);
      pages.add(readFrontMatterSlug(join(contentDir, entry.name), fallback));
    }
  }
  const apiDir = join(contentDir, 'api-reference');
  const apiPackages = new Set<string>();
  if (existsSync(apiDir)) {
    for (const entry of readdirSync(apiDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        const fallback = entry.name.slice(0, -3);
        apiPackages.add(readFrontMatterSlug(join(apiDir, entry.name), fallback));
      }
    }
  }
  return { pages, apiPackages };
}

function extractEntryPointSpecifiers(markdown: string): ReadonlySet<string> {
  const specifiers = new Set<string>();
  let inSection = false;
  for (const rawLine of markdown.replace(/\r\n/gu, '\n').split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed === '## Entry points') {
      inSection = true;
      continue;
    }
    if (inSection && trimmed.startsWith('## ')) {
      break;
    }
    if (!inSection) continue;
    const match = /^-\s+`(@flamme-graphql\/[a-z0-9-]+(?:\/[a-z0-9/_-]+)?)`/u.exec(trimmed);
    if (match?.[1] !== undefined) {
      specifiers.add(match[1]);
    }
  }
  return specifiers;
}

function checkDocsLinks(
  fileLabel: string,
  markdown: string,
  docs: { readonly pages: ReadonlySet<string>; readonly apiPackages: ReadonlySet<string> },
  issues: string[],
): void {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  const escapedOrigin = base.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\]\\(${escapedOrigin}(/[^)#\\s]*)?(?:#[^)\\s]*)?\\)`, 'gu');
  for (const match of markdown.matchAll(pattern)) {
    const rawPath = (match[1] ?? '').replace(/\/$/, '');
    if (rawPath === '') continue;
    const path = rawPath.slice(1);
    if (path.startsWith('api-reference/')) {
      const slug = path.slice('api-reference/'.length).replace(/\.md$/, '');
      if (!docs.apiPackages.has(slug)) {
        issues.push(`${fileLabel}: broken API reference URL ${base}${rawPath}`);
      }
      continue;
    }
    const slug = path.replace(/\.md$/, '');
    if (!docs.pages.has(slug)) {
      issues.push(`${fileLabel}: broken documentation URL ${base}${rawPath}`);
    }
  }
}

function checkRootReadme(
  root: string,
  packages: readonly PublishablePackage[],
  toolchains: ReadonlyMap<string, string>,
  docs: { readonly pages: ReadonlySet<string>; readonly apiPackages: ReadonlySet<string> },
  issues: string[],
): void {
  const readmePath = resolve(root, 'README.md');
  if (!existsSync(readmePath)) {
    issues.push('README.md: missing root README');
    return;
  }
  const raw = readFileSync(readmePath, 'utf8');
  checkDocsLinks('README.md', raw, docs, issues);

  const pkgRows = new Map<string, string>();
  for (const match of raw.matchAll(
    /^\|\s*`(@flamme-graphql\/[a-z0-9-]+)`\s*\|\s*`(packages\/[a-z0-9-]+)`\s*\|/gmu,
  )) {
    if (match[1] !== undefined && match[2] !== undefined) {
      pkgRows.set(match[1], match[2]);
    }
  }
  const expectedNames = new Set(packages.map((pkg) => pkg.name));
  for (const pkg of packages) {
    const listedPath = pkgRows.get(pkg.name);
    if (listedPath === undefined) {
      issues.push(`README.md: missing publishable package ${pkg.name} in Packages table`);
    } else if (listedPath !== `packages/${pkg.dir}`) {
      issues.push(
        `README.md: package ${pkg.name} path is ${listedPath}, expected packages/${pkg.dir}`,
      );
    }
  }
  for (const listedName of pkgRows.keys()) {
    if (!expectedNames.has(listedName)) {
      issues.push(`README.md: unknown package ${listedName} listed in Packages table`);
    }
  }

  const toolRows = new Map<string, string>();
  for (const match of raw.matchAll(/^\|\s*([a-z0-9_-]+)\s*\|\s*`([^`]+)`\s*\|$/gmu)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      toolRows.set(match[1], match[2]);
    }
  }
  for (const tool of ['node', 'pnpm', 'moon', 'rust', 'kazix'] as const) {
    const expected = toolchains.get(tool);
    if (expected === undefined) continue;
    const actual = toolRows.get(tool);
    if (actual !== expected) {
      issues.push(
        `README.md: toolchain table lists ${tool} as ${actual ?? 'missing'}, expected ${expected}`,
      );
    }
  }
}

function checkPackageReadmes(
  root: string,
  packages: readonly PublishablePackage[],
  cliAliases: readonly string[],
  docs: { readonly pages: ReadonlySet<string>; readonly apiPackages: ReadonlySet<string> },
  issues: string[],
): void {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  for (const pkg of packages) {
    const rel = `packages/${pkg.dir}/README.md`;
    const full = resolve(root, rel);
    if (!existsSync(full)) {
      issues.push(`${rel}: missing package README`);
      continue;
    }
    const raw = readFileSync(full, 'utf8');
    const firstLine = raw.split(/\r?\n/u)[0]?.trim() ?? '';
    if (firstLine !== `# ${pkg.name}`) {
      issues.push(
        `${rel}: first heading is ${JSON.stringify(firstLine)}, expected "# ${pkg.name}"`,
      );
    }
    const listedSpecifiers = extractEntryPointSpecifiers(raw);
    const declaredSpecifiers = new Set(pkg.specifiers);
    for (const specifier of pkg.specifiers) {
      if (!listedSpecifiers.has(specifier)) {
        issues.push(`${rel}: missing declared export entry point \`${specifier}\``);
      }
    }
    for (const listed of listedSpecifiers) {
      if (!declaredSpecifiers.has(listed)) {
        issues.push(`${rel}: stale export entry point \`${listed}\` not in package.json exports`);
      }
    }
    const expectedApiUrl = `${base}/api-reference/${pkg.dir}`;
    if (docs.apiPackages.has(pkg.dir) && !raw.includes(expectedApiUrl)) {
      issues.push(`${rel}: missing canonical API reference link ${expectedApiUrl}`);
    }
    checkDocsLinks(rel, raw, docs, issues);

    if (pkg.dir === 'cli') {
      const listed = new Set<string>();
      for (const match of raw.matchAll(/^-\s+`flamme\s+([a-z][a-zA-Z0-9-]*)(?:\s[^`]*)?`/gmu)) {
        if (match[1] !== undefined) {
          listed.add(match[1]);
        }
      }
      const expected = new Set(cliAliases);
      for (const alias of cliAliases) {
        if (!listed.has(alias)) {
          issues.push(`${rel}: missing CLI command \`flamme ${alias}\` from flamme.acidcat.json`);
        }
      }
      for (const alias of listed) {
        if (!expected.has(alias)) {
          issues.push(`${rel}: unknown CLI command \`flamme ${alias}\` not in flamme.acidcat.json`);
        }
      }
    }
  }
}

/** Verifies factual alignment of root `README.md` and publishable `packages/* /README.md` files. */
export function checkReadmeSync(options: ReadmeSyncOptions = {}): ReadmeSyncResult {
  const root = options.repoRoot ?? defaultRepoRoot;
  const toolchains = readToolchainVersions(root);
  const packages = readPublishablePackages(root);
  const cliAliases = readCliAliases(root);
  const docs = readDocsSlugs(root);
  const issues: string[] = [];

  checkRootReadme(root, packages, toolchains, docs, issues);
  checkPackageReadmes(root, packages, cliAliases, docs, issues);

  return {
    current: issues.length === 0,
    checkedPackages: packages.length,
    checkedCommands: cliAliases.length,
    issues,
  };
}

function main(): void {
  const result = checkReadmeSync();
  if (!result.current) {
    for (const issue of result.issues) {
      console.error(`readme-sync: ${issue}`);
    }
    process.exit(1);
  }
  console.log(
    `readme-sync: ok (${result.checkedPackages} package READMEs, ${result.checkedCommands} CLI commands verified)`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
