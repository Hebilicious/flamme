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

interface MatrixEntry {
  readonly range: string;
  readonly optional: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractSection(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  expect(start, `Missing section ${heading}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return lines.slice(start + 1, end === -1 ? lines.length : end).join('\n');
}

function readExpectedManifests(root: string): {
  readonly packageNames: readonly string[];
  readonly matrix: ReadonlyMap<string, MatrixEntry>;
  readonly coreBinaries: ReadonlySet<string>;
} {
  const packagesDir = resolve(root, 'packages');
  const packageNames: string[] = [];
  const matrix = new Map<string, MatrixEntry>();
  const coreBinaries = new Set<string>();

  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(packagesDir, entry.name, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const raw: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!isRecord(raw) || typeof raw['name'] !== 'string' || raw['private'] === true) continue;

    const name = raw['name'];
    packageNames.push(name);

    const engines = isRecord(raw['engines']) ? raw['engines'] : undefined;
    if (typeof engines?.['node'] === 'string') {
      matrix.set(`${name}::node`, { range: engines['node'], optional: false });
    }

    const peers = isRecord(raw['peerDependencies']) ? raw['peerDependencies'] : undefined;
    const peerMeta = isRecord(raw['peerDependenciesMeta'])
      ? raw['peerDependenciesMeta']
      : undefined;
    if (peers !== undefined) {
      for (const [dep, rawRange] of Object.entries(peers)) {
        if (typeof rawRange !== 'string') continue;
        const meta = peerMeta !== undefined && isRecord(peerMeta[dep]) ? peerMeta[dep] : undefined;
        matrix.set(`${name}::${dep}`, {
          range: rawRange.startsWith('workspace:') ? 'matching release' : rawRange,
          optional: meta?.['optional'] === true,
        });
      }
    }

    if (name === '@flamme-graphql/core' && isRecord(raw['optionalDependencies'])) {
      for (const dep of Object.keys(raw['optionalDependencies'])) {
        if (dep.startsWith('@flamme-graphql/core-')) {
          coreBinaries.add(dep);
        }
      }
    }
  }

  return { packageNames, matrix, coreBinaries };
}

describe('compatibility page manifest sync', () => {
  it('matches every published package engines.node, peerDependencies, and core native binaries', () => {
    const markdown = readFileSync(resolve(repoRoot, 'apps/docs/content/compatibility.md'), 'utf8');
    const {
      packageNames,
      matrix: expected,
      coreBinaries: expectedBinaries,
    } = readExpectedManifests(repoRoot);
    expect(packageNames.length).toBeGreaterThan(0);

    const documented = new Map<string, MatrixEntry>();
    const tableRows = extractSection(markdown, '## Support matrix')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('|'))
      .slice(2);

    for (const row of tableRows) {
      const cells = row
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.replaceAll('\\|', '|').trim());
      if (cells.length < 3) continue;
      const dependency = (cells[0] ?? '').replace(/^`|`$/g, '');
      const range = (cells[1] ?? '').replace(/^`|`$/g, '');
      const packagesCell = cells[2] ?? '';

      const targets: readonly { readonly pkg: string; readonly optional: boolean }[] =
        packagesCell.includes('All `@flamme-graphql/*` packages')
          ? packageNames.map((pkg) => ({ pkg, optional: false }))
          : [...packagesCell.matchAll(/`(@flamme-graphql\/[a-z0-9-]+)`(\s*\(optional\))?/g)].map(
              (match) => ({ pkg: match[1] ?? '', optional: match[2] !== undefined }),
            );

      expect(
        targets.length,
        `Support matrix row for ${dependency} lists no packages`,
      ).toBeGreaterThan(0);
      for (const { pkg, optional } of targets) {
        const key = `${pkg}::${dependency}`;
        expect(documented.has(key), `Duplicate support matrix entry for ${key}`).toBe(false);
        documented.set(key, { range, optional });
      }
    }

    expect(documented).toEqual(expected);

    const documentedBinaries = new Set(
      [
        ...extractSection(markdown, '## Optional packages and native binaries').matchAll(
          /`(@flamme-graphql\/core-[a-z0-9-]+)`/g,
        ),
      ].map((match) => match[1] ?? ''),
    );
    expect(documentedBinaries).toEqual(expectedBinaries);
  });
});
