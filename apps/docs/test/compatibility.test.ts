// @vitest-environment node
/**
 * Verifies that `apps/docs/content/compatibility.md` stays aligned with the published
 * `engines.node`, `peerDependencies`, `peerDependenciesMeta`, and
 * `@flamme-graphql/core` platform `optionalDependencies` across `packages/*\/package.json`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

interface PackageManifest {
  readonly name: string;
  readonly engines?: Readonly<Record<string, string>> | undefined;
  readonly peerDependencies?: Readonly<Record<string, string>> | undefined;
  readonly peerDependenciesMeta?:
    | Readonly<Record<string, { readonly optional?: boolean }>>
    | undefined;
  readonly optionalDependencies?: Readonly<Record<string, string>> | undefined;
}

interface MatrixEntry {
  readonly range: string;
  readonly optional: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringRecord(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      out[key] = entry;
    }
  }
  return out;
}

function peerMetaRecord(
  value: unknown,
): Readonly<Record<string, { readonly optional?: boolean }>> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, { readonly optional?: boolean }> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isRecord(entry) && typeof entry['optional'] === 'boolean') {
      out[key] = { optional: entry['optional'] };
    }
  }
  return out;
}

function readPackageManifests(root: string): readonly PackageManifest[] {
  const packagesDir = resolve(root, 'packages');
  const manifests: PackageManifest[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(packagesDir, entry.name, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const raw: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!isRecord(raw) || typeof raw['name'] !== 'string') continue;
    if (raw['private'] === true) continue;
    manifests.push({
      name: raw['name'],
      engines: stringRecord(raw['engines']),
      peerDependencies: stringRecord(raw['peerDependencies']),
      peerDependenciesMeta: peerMetaRecord(raw['peerDependenciesMeta']),
      optionalDependencies: stringRecord(raw['optionalDependencies']),
    });
  }
  return manifests.toSorted((left, right) => left.name.localeCompare(right.name));
}

function extractSection(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    throw new Error(`Missing required section ${JSON.stringify(heading)}`);
  }
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^##\s/.test(line)) break;
    body.push(line);
  }
  return body.join('\n');
}

function splitMarkdownRow(line: string): readonly string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? '';
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function unwrapBackticks(cell: string): string {
  const match = /^`([^`]+)`$/.exec(cell.trim());
  return match?.[1] ?? cell.trim();
}

function parseSupportMatrix(
  markdown: string,
  allPackageNames: readonly string[],
): {
  readonly entries: ReadonlyMap<string, MatrixEntry>;
  readonly issues: readonly string[];
} {
  const section = extractSection(markdown, '## Support matrix');
  const tableLines = section
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'));

  const entries = new Map<string, MatrixEntry>();
  const issues: string[] = [];

  for (const line of tableLines.slice(2)) {
    const cells = splitMarkdownRow(line);
    if (cells.length < 3) continue;
    const dependency = unwrapBackticks(cells[0] ?? '');
    const range = unwrapBackticks(cells[1] ?? '');
    const packagesCell = cells[2] ?? '';

    const targets: { readonly pkg: string; readonly optional: boolean }[] = [];
    if (packagesCell.includes('All `@flamme-graphql/*` packages')) {
      for (const pkg of allPackageNames) {
        targets.push({ pkg, optional: false });
      }
    } else {
      for (const match of packagesCell.matchAll(
        /`(@flamme-graphql\/[a-z0-9-]+)`(\s*\(optional\))?/g,
      )) {
        const pkg = match[1];
        if (pkg !== undefined) {
          targets.push({ pkg, optional: match[2] !== undefined });
        }
      }
    }

    if (targets.length === 0) {
      issues.push(`Support matrix row for ${dependency} lists no packages`);
      continue;
    }

    for (const { pkg, optional } of targets) {
      const key = `${pkg}::${dependency}`;
      if (entries.has(key)) {
        issues.push(`Duplicate support matrix entry for ${pkg} -> ${dependency}`);
      }
      entries.set(key, { range, optional });
    }
  }

  return { entries, issues };
}

function checkCompatibilitySync(
  markdown: string,
  manifests: readonly PackageManifest[],
): readonly string[] {
  const allPackageNames = manifests.map((manifest) => manifest.name);
  const { entries: documented, issues: parseIssues } = parseSupportMatrix(
    markdown,
    allPackageNames,
  );
  const issues: string[] = [...parseIssues];

  const expected = new Map<string, MatrixEntry>();
  for (const manifest of manifests) {
    const nodeRange = manifest.engines?.['node'];
    if (typeof nodeRange === 'string') {
      expected.set(`${manifest.name}::node`, { range: nodeRange, optional: false });
    }
    for (const [dep, rawRange] of Object.entries(manifest.peerDependencies ?? {})) {
      const range = rawRange.startsWith('workspace:') ? 'matching release' : rawRange;
      const optional = manifest.peerDependenciesMeta?.[dep]?.optional === true;
      expected.set(`${manifest.name}::${dep}`, { range, optional });
    }
  }

  for (const [key, want] of expected) {
    const got = documented.get(key);
    if (got === undefined) {
      issues.push(`Missing support matrix entry for ${key} (${want.range})`);
    } else if (got.range !== want.range || got.optional !== want.optional) {
      issues.push(
        `Mismatched support matrix entry for ${key}: documented ${got.range} (optional=${got.optional}), manifest has ${want.range} (optional=${want.optional})`,
      );
    }
  }

  for (const key of documented.keys()) {
    if (!expected.has(key)) {
      issues.push(`Stale support matrix entry for ${key}`);
    }
  }

  const coreManifest = manifests.find((manifest) => manifest.name === '@flamme-graphql/core');
  const expectedBinaries = new Set(
    Object.keys(coreManifest?.optionalDependencies ?? {}).filter((name) =>
      name.startsWith('@flamme-graphql/core-'),
    ),
  );
  const binarySection = extractSection(markdown, '## Optional packages and native binaries');
  const documentedBinaries = new Set(
    [...binarySection.matchAll(/`(@flamme-graphql\/core-[a-z0-9-]+)`/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined),
  );

  for (const binary of expectedBinaries) {
    if (!documentedBinaries.has(binary)) {
      issues.push(`Missing @flamme-graphql/core platform binary ${binary}`);
    }
  }
  for (const binary of documentedBinaries) {
    if (!expectedBinaries.has(binary)) {
      issues.push(`Stale @flamme-graphql/core platform binary ${binary}`);
    }
  }

  return issues.toSorted();
}

describe('compatibility page manifest sync', () => {
  it('matches every published package engines.node, peerDependencies, and core native binaries', () => {
    const markdown = readFileSync(resolve(repoRoot, 'apps/docs/content/compatibility.md'), 'utf8');
    const manifests = readPackageManifests(repoRoot);
    expect(manifests.length).toBeGreaterThan(0);
    expect(checkCompatibilitySync(markdown, manifests)).toEqual([]);
  });

  it('rejects drifted ranges, missing peers, flipped optionality, and stale native targets', () => {
    const validMarkdown = [
      '## Support matrix',
      '',
      '| Dependency | Version range | Packages | Notes |',
      '| --- | --- | --- | --- |',
      '| `node` | `>=24.0.0` | All `@flamme-graphql/*` packages | Runtime |',
      '| `vue` | `^3.5.0` | `@flamme-graphql/vue` | Peer |',
      '| `@flamme-graphql/local` | `matching release` | `@flamme-graphql/vue` (optional) | Optional workspace peer |',
      '',
      '## Optional packages and native binaries',
      '',
      '- `@flamme-graphql/core-linux-x64-gnu`',
      '',
    ].join('\n');

    const manifests: readonly PackageManifest[] = [
      {
        name: '@flamme-graphql/core',
        engines: { node: '>=24.0.0' },
        optionalDependencies: { '@flamme-graphql/core-linux-x64-gnu': 'workspace:*' },
      },
      {
        name: '@flamme-graphql/vue',
        engines: { node: '>=24.0.0' },
        peerDependencies: { vue: '^3.5.0', '@flamme-graphql/local': 'workspace:*' },
        peerDependenciesMeta: { '@flamme-graphql/local': { optional: true } },
      },
    ];

    expect(checkCompatibilitySync(validMarkdown, manifests)).toEqual([]);

    const mutatedCases: readonly string[] = [
      validMarkdown.replace('`>=24.0.0`', '`>=20.0.0`'),
      validMarkdown.replace(
        '`@flamme-graphql/vue` | Peer',
        '`@flamme-graphql/vue` (optional) | Peer',
      ),
      validMarkdown.replace('| `vue` | `^3.5.0` | `@flamme-graphql/vue` | Peer |\n', ''),
      validMarkdown.replace(
        '| `vue` | `^3.5.0` | `@flamme-graphql/vue` | Peer |',
        '| `vue` | `^3.5.0` | `@flamme-graphql/vue` | Peer |\n| `removed-pkg` | `^1.0.0` | `@flamme-graphql/vue` | Stale |',
      ),
      validMarkdown.replace('- `@flamme-graphql/core-linux-x64-gnu`', ''),
      validMarkdown.replace(
        '- `@flamme-graphql/core-linux-x64-gnu`',
        '- `@flamme-graphql/core-linux-x64-gnu`\n- `@flamme-graphql/core-ghost-target`',
      ),
    ];

    for (const mutated of mutatedCases) {
      expect(checkCompatibilitySync(mutated, manifests).length).toBeGreaterThan(0);
    }
  });
});
