/**
 * Q1's cheapest agent-facing fix: `graphql()`'s fallback overload must be a named
 * type, not `never`.
 *
 * Measured in `research/answers-report.md` §1.2: a stale `graphql()` template used
 * to produce four errors whose first one was misleading, because the generated
 * fallback type was `never`. The type below exists to be *named* in the message.
 */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generate } from '../src/generate.js';
import { FAVORITES_QUERY, createPocProject, type FixtureProject } from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

/** The stale call, a valid call, and a use that forces the stale type into view. */
function probeSource(): string {
  return `import type { Artifact } from '@flamme/runtime'
import { graphql } from './index'

// The stale template: the document was edited (or never generated) and the text
// is not a DocumentMap key. Both uses below must name the cause.
export const staleHandle: Artifact = graphql(${JSON.stringify(`${FAVORITES_QUERY} `)})
export const staleName: string = graphql(${JSON.stringify(`${FAVORITES_QUERY} `)}).name

// A key that is in the map still resolves to its artifact.
export const ok: Artifact = graphql(${JSON.stringify(FAVORITES_QUERY)})
`;
}

describe("the graphql() fallback type", () => {
  let project: FixtureProject & { config: ResolvedConfig };
  let diagnostics: string;

  beforeAll(async () => {
    project = await createPocProject();
    await generate(project.root);
    const probe = join(project.config.runtimeDir, 'probe.ts');
    await writeFile(probe, probeSource(), 'utf8');
    const linkedModules = join(project.root, 'node_modules/@flamme');
    await mkdir(linkedModules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    const tsconfig = join(project.config.runtimeDir, 'tsconfig.probe.json');
    await writeFile(
      tsconfig,
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ES2023'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            moduleDetection: 'force',
            types: [],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: ['ambient.d.ts', 'index.ts', 'runtime/index.ts', 'artifacts/**/*.ts', 'probe.ts'],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const result = await execFileAsync(process.execPath, [TSC, '-p', tsconfig]).catch(
      (error: { readonly stdout?: string; readonly stderr?: string }) => ({
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      }),
    );
    diagnostics = `${result.stdout}${result.stderr}`;
  }, 120_000);

  afterAll(async () => {
    await project.dispose();
  });

  it('names the cause in the first error instead of leaking `never`', () => {
    const lines = diagnostics
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    // tsc prints the probe path relative to the process cwd, not to the project.
    const probeErrors = lines.filter((line) => /probe\.ts\(\d+,\d+\)/.test(line));
    expect(probeErrors.length).toBeGreaterThan(0);
    // Every error about the stale template names the fallback type, and none of
    // them is the old downstream "does not exist on type 'never'".
    expect(probeErrors.filter((line) => !line.includes('FLM_DocumentNotInGeneratedMap'))).toEqual(
      [],
    );
    expect(diagnostics).not.toContain("type 'never'");
    // The first error is the stale assignment itself, on its own line.
    expect(probeErrors[0]).toContain('probe.ts(6,');
  });
});
