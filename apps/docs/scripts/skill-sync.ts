#!/usr/bin/env node
/**
 * Generates and checks the downstream Flamme agent skill (`skills/flamme/`) and the offline
 * `@flamme-graphql/cli` AcidCat skill bundle (`packages/cli/src/skill-bundle.ts`) directly from
 * `apps/docs/content/` and `packages/cli/src/acidcatgen/flamme.acidcat.json`, and verifies that
 * every internal repository-maintainer skill under `.agents/skills/` carries
 * `metadata.internal: true`.
 *
 * Usage:  node --experimental-strip-types apps/docs/scripts/skill-sync.ts [--check | --write] [--root <dir>]
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, type FormatOptions } from 'oxfmt';

import {
  buildDocsMarkdown,
  GROUP_ORDER,
  repoRoot as defaultRepoRoot,
  SITE_ORIGIN,
  type NormalizedDocsCorpus,
  type NormalizedDocsPage,
} from './build-content.ts';

/** Canonical skill identifier shared by `skills/flamme/` and `flamme mcp` (`skill://flamme/...`). */
export const DOWNSTREAM_SKILL_NAME = 'flamme';

/** Model-facing context pointer carried in `SKILL.md` frontmatter and AcidCat's `defineSkill`. */
export const DOWNSTREAM_SKILL_DESCRIPTION =
  'Use when building or modifying a Vue or Nuxt app with Flamme (@flamme-graphql/*): setup, .gql queries, <fragment lang="graphql"> SFC blocks, cache/directives/pagination, routing, SSR/Nuxt, local-first/Effect, testing, or flamme CLI/MCP diagnostics.';

/** Docs pages intentionally excluded from the downstream agent skill references. */
export const EXCLUDED_SKILL_SLUGS: ReadonlySet<string> = new Set([
  'index',
  'parity',
  'client-benchmarks',
  'tutorial-pokedex',
  'proofs',
  'api-reference',
]);

interface CliCommandSummary {
  readonly alias: string;
  readonly usage: string;
  readonly mcpTool: string | null;
  readonly description: string;
}

/** Generated downstream skill files and bundled CLI module ready to compare or write. */
export interface GeneratedSkillArtifacts {
  readonly skillFiles: Readonly<Record<string, string>>;
  readonly cliBundleSource: string;
}

/** Verification result returned by `checkSkillSync`. */
export interface SkillSyncResult {
  readonly current: boolean;
  readonly skillFileCount: number;
  readonly internalSkillCount: number;
  readonly issues: readonly string[];
}

/** Options accepted by `checkSkillSync` and `writeSkillSync`. */
export interface SkillSyncOptions {
  readonly repoRoot?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function loadOxfmtOptions(root: string, ext: string): FormatOptions {
  const configPath = resolve(root, '.oxfmtrc.json');
  if (!existsSync(configPath)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!isRecord(parsed)) return {};
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === '$schema' || key === 'ignorePatterns' || key === 'overrides') continue;
    merged[key] = value;
  }
  const overrides = Array.isArray(parsed['overrides']) ? parsed['overrides'] : [];
  for (const override of overrides) {
    if (!isRecord(override)) continue;
    const files = override['files'];
    const options = override['options'];
    if (
      Array.isArray(files) &&
      files.some((pattern) => typeof pattern === 'string' && pattern.endsWith(ext)) &&
      isRecord(options)
    ) {
      Object.assign(merged, options);
    }
  }
  return merged;
}

async function formatFile(
  fileName: string,
  source: string,
  options: FormatOptions,
): Promise<string> {
  const result = await format(fileName, source, options);
  if (result.errors.length > 0) {
    throw new Error(
      `oxfmt failed on ${fileName}: ${result.errors.map((err) => err.message).join('; ')}`,
    );
  }
  return result.code;
}

function parseFlowMappingHasInternalTrue(body: string): boolean {
  const entries: string[] = [];
  let start = 0;
  let quote: '"' | "'" | null = null;
  let depth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote !== null) {
      if (quote === '"' && ch === '\\') {
        i += 1;
      } else if (quote === "'" && ch === "'" && body[i + 1] === "'") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{' || ch === '[') {
      depth += 1;
    } else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth < 0) return false;
    } else if (ch === ',' && depth === 0) {
      entries.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (quote !== null || depth !== 0) return false;
  entries.push(body.slice(start));
  for (const entry of entries) {
    let entryQuote: '"' | "'" | null = null;
    let colon = -1;
    for (let i = 0; i < entry.length; i += 1) {
      const ch = entry[i];
      if (entryQuote !== null) {
        if (entryQuote === '"' && ch === '\\') {
          i += 1;
        } else if (entryQuote === "'" && ch === "'" && entry[i + 1] === "'") {
          i += 1;
        } else if (ch === entryQuote) {
          entryQuote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        entryQuote = ch;
      } else if (ch === ':') {
        colon = i;
        break;
      }
    }
    if (colon === -1) continue;
    const key = entry.slice(0, colon).trim();
    const value = entry.slice(colon + 1).trim();
    if (key === 'internal') {
      return value === 'true';
    }
  }
  return false;
}

/**
 * Checks whether a `SKILL.md` file declares `metadata.internal: true` in its YAML frontmatter.
 */
export function hasInternalSkillMetadata(markdown: string): boolean {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (match === null) return false;
  const lines = (match[1] ?? '').split('\n');
  let inMetadata = false;
  let metadataIndent: number | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      const flowMatch = /^metadata:\s*\{([\s\S]*)\}\s*(?:#.*)?$/.exec(trimmed);
      if (flowMatch !== null) {
        return parseFlowMappingHasInternalTrue(flowMatch[1] ?? '');
      }
      inMetadata = /^metadata:\s*(?:#.*)?$/.test(trimmed);
      metadataIndent = null;
      continue;
    }
    if (!inMetadata) continue;
    if (metadataIndent === null) {
      metadataIndent = indent;
    }
    if (indent !== metadataIndent) continue;
    if (/^internal:\s*true\s*(?:#.*)?$/.test(trimmed)) {
      return true;
    }
    if (trimmed.startsWith('internal:')) {
      return false;
    }
  }
  return false;
}

/** Verifies every repository-maintainer skill under `.agents/skills/` carries `metadata.internal: true`. */
export function checkInternalSkills(root: string): {
  readonly count: number;
  readonly issues: readonly string[];
} {
  const internalDir = resolve(root, '.agents/skills');
  if (!existsSync(internalDir)) {
    return { count: 0, issues: [] };
  }
  const entries = readdirSync(internalDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const issues: string[] = [];
  let count = 0;
  for (const entry of entries) {
    const skillPath = join(internalDir, entry.name, 'SKILL.md');
    if (!existsSync(skillPath)) continue;
    count += 1;
    const raw = readFileSync(skillPath, 'utf8');
    if (!hasInternalSkillMetadata(raw)) {
      issues.push(
        `${relative(root, skillPath)}: missing metadata.internal: true (maintainer skills must not be exposed to end-user skill discovery)`,
      );
    }
  }
  return { count, issues };
}

/** Extracts CLI aliases, positional arguments, MCP tool names, and descriptions from `flamme.acidcat.json`. */
function readCliCommands(root: string): readonly CliCommandSummary[] {
  const catalogPath = resolve(root, 'packages/cli/src/acidcatgen/flamme.acidcat.json');
  const parsed: unknown = JSON.parse(readFileSync(catalogPath, 'utf8'));
  if (!isRecord(parsed)) {
    throw new Error(`${catalogPath}: expected JSON object`);
  }
  const targets = parsed['targets'];
  const capabilities = parsed['capabilities'];
  if (!isRecord(targets) || !isRecord(capabilities)) {
    throw new Error(`${catalogPath}: missing targets or capabilities`);
  }
  const cliTarget = targets['cli'];
  const cliOptions = isRecord(cliTarget) ? cliTarget['options'] : undefined;
  const cliConfig = isRecord(cliOptions) ? cliOptions['cli'] : undefined;
  const aliases = isRecord(cliConfig) ? cliConfig['aliases'] : undefined;
  if (!isRecord(aliases)) {
    throw new Error(`${catalogPath}: missing targets.cli.options.cli.aliases`);
  }
  const commands: CliCommandSummary[] = [];
  for (const alias of Object.keys(aliases).toSorted((left, right) => left.localeCompare(right))) {
    const spec = aliases[alias];
    if (!isRecord(spec) || typeof spec['capability'] !== 'string') continue;
    const capId = spec['capability'];
    const cap = capabilities[capId];
    if (!isRecord(cap) || typeof cap['description'] !== 'string') continue;
    const audience = Array.isArray(cap['audience']) ? cap['audience'] : [];
    const hasMcp = audience.includes('mcp');
    const input = isRecord(cap['input']) ? cap['input'] : undefined;
    const required = new Set(
      Array.isArray(input?.['required'])
        ? input['required'].filter((item): item is string => typeof item === 'string')
        : [],
    );
    const args = Array.isArray(spec['arguments'])
      ? spec['arguments'].filter((item): item is string => typeof item === 'string')
      : [];
    const argParts = args.map((arg) => (required.has(arg) ? `<${arg}>` : `[<${arg}>]`));
    const usage =
      argParts.length === 0 ? `flamme ${alias}` : `flamme ${alias} ${argParts.join(' ')}`;
    commands.push({
      alias,
      usage,
      mcpTool: hasMcp ? capId.replaceAll('.', '_') : null,
      description: cap['description'],
    });
  }
  return commands;
}

/**
 * Rewrites root-relative documentation links inside a generated reference file so bundled topics
 * point to sibling `./<slug>.md` files and unbundled routes resolve to `${SITE_ORIGIN}`.
 */
export function rewriteReferenceLinks(
  markdown: string,
  bundledSlugs: ReadonlySet<string>,
  origin: string = SITE_ORIGIN,
): string {
  const base = origin.replace(/\/$/, '');
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  let fenceMarker = '';
  const rewritten = lines.map((line) => {
    const fenceMatch = /^(`{3,})/.exec(line.trimStart());
    if (fenceMatch !== null) {
      const marker = fenceMatch[1] ?? '```';
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker.length >= fenceMarker.length) {
        inFence = false;
        fenceMarker = '';
      }
      return line;
    }
    if (inFence) return line;
    const segments = line.split(/(`+[^`]*`+)/g);
    return segments
      .map((segment, index) => {
        if (index % 2 === 1) return segment;
        return segment.replaceAll(
          /\]\(\/([a-z0-9-]+(?:\/[A-Za-z0-9_-]+)?)(#[^)\s]+)?\)/g,
          (_full, target: string, hash: string | undefined) => {
            const suffix = hash ?? '';
            if (bundledSlugs.has(target)) {
              return `](./${target}.md${suffix})`;
            }
            if (/^errors\/FLM[0-9]{4}$/.test(target)) {
              return `](${base}/${target}.md${suffix})`;
            }
            return `](${base}/${target}${suffix})`;
          },
        );
      })
      .join('');
  });
  return rewritten.join('\n');
}

function escapeTableCell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll(/\s+/g, ' ').trim();
}

function buildSkillEntryMarkdown(
  corpus: NormalizedDocsCorpus,
  topics: readonly NormalizedDocsPage[],
  commands: readonly CliCommandSummary[],
): string {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  const indexPage = corpus.pages.find((page) => page.slug === 'index');
  const intro =
    indexPage?.description ||
    'Flamme connects Vue, GraphQL, and TypeScript directly through native content mappers and Vite virtual modules.';

  const lines: string[] = [
    '---',
    `name: ${DOWNSTREAM_SKILL_NAME}`,
    `description: ${JSON.stringify(DOWNSTREAM_SKILL_DESCRIPTION)}`,
    '---',
    '',
    '# Flamme',
    '',
    intro,
    '',
    '## Workflow',
    '',
    '1. Read the matching topic reference under `references/` before editing configuration, GraphQL documents, Vue components, or runtime calls.',
    '2. Verify changes with the [headless verification loop](references/agents-and-ci.md#headless-verification-loop) using the CLI or MCP tools below.',
    '',
    '## CLI and MCP commands',
    '',
    '| CLI | MCP tool | Purpose |',
    '| --- | --- | --- |',
    ...commands.map((cmd) => {
      const mcpCol = cmd.mcpTool === null ? 'CLI only' : `\`${cmd.mcpTool}\``;
      return `| \`${cmd.usage}\` | ${mcpCol} | ${escapeTableCell(cmd.description)} |`;
    }),
    '',
    '## Topic references',
    '',
    'Each topic below is generated from Flamme documentation. Over `flamme mcp`, read `skill://flamme/SKILL.md` or `skill://flamme/references/<topic>.md` via `resources/list` and `resources/read`.',
  ];

  for (const group of GROUP_ORDER) {
    const groupPages = topics.filter((page) => page.group === group);
    if (groupPages.length === 0) continue;
    lines.push('', `### ${group}`, '');
    for (const page of groupPages) {
      const summary = page.description.trim();
      lines.push(
        summary.length > 0
          ? `- [${page.title}](references/${page.slug}.md): ${summary}`
          : `- [${page.title}](references/${page.slug}.md)`,
      );
    }
  }

  const packageSlugs = corpus.apiPackages.map((pkg) => `\`${pkg.slug}\``).join(', ');
  lines.push(
    '',
    '## Online API and error references',
    '',
    `- Per-package API reference Markdown (${corpus.apiPackages.length} packages: ${packageSlugs}): \`${base}/api-reference/<package>.md\``,
    `- Per-code diagnostic Markdown (${corpus.errorCodes.length} codes): \`${base}/errors/<CODE>.md\` (index in [Errors](references/errors.md))`,
    '',
  );

  return lines.join('\n');
}

function buildCliSkillBundleSource(files: Readonly<Record<string, string>>): string {
  const sortedEntries = Object.keys(files)
    .toSorted((left, right) => left.localeCompare(right))
    .map((key) => `  ${JSON.stringify(key)}: ${JSON.stringify(files[key] ?? '')},`);
  return [
    '/**',
    ' * Generated by `apps/docs/scripts/skill-sync.ts` from `apps/docs/content/` and',
    ' * `packages/cli/src/acidcatgen/flamme.acidcat.json`.',
    ' */',
    '',
    "import { defineSkill, type Skill } from '@acid-cat/core-ts';",
    '',
    '/** Canonical skill identifier exposed by `flamme mcp` (`skill://flamme/...`). */',
    `export const FLAMME_SKILL_NAME = ${JSON.stringify(DOWNSTREAM_SKILL_NAME)} as const;`,
    '',
    'const FLAMME_SKILL_FRONTMATTER = {',
    `  name: ${JSON.stringify(DOWNSTREAM_SKILL_NAME)},`,
    `  description: ${JSON.stringify(DOWNSTREAM_SKILL_DESCRIPTION)},`,
    '} as const;',
    '',
    'const FLAMME_SKILL_FILES: Readonly<Record<string, string>> = {',
    ...sortedEntries,
    '};',
    '',
    '/** Bundled downstream Flamme agent skill served offline by `flamme mcp`. */',
    'export const flammeSkill: Skill = defineSkill(FLAMME_SKILL_FILES, FLAMME_SKILL_FRONTMATTER);',
    '',
  ].join('\n');
}

/** Generates the formatted downstream skill files and bundled CLI TypeScript module in memory. */
export async function generateSkillArtifacts(
  options: SkillSyncOptions = {},
): Promise<GeneratedSkillArtifacts> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const contentDir = resolve(root, 'apps/docs/content');
  const corpus = await buildDocsMarkdown(contentDir);
  const existingSlugs = new Set(corpus.pages.map((page) => page.slug));
  for (const excluded of EXCLUDED_SKILL_SLUGS) {
    if (!existingSlugs.has(excluded)) {
      throw new Error(
        `EXCLUDED_SKILL_SLUGS contains ${JSON.stringify(excluded)}, which does not exist in apps/docs/content/`,
      );
    }
  }
  const topics = corpus.pages.filter((page) => !EXCLUDED_SKILL_SLUGS.has(page.slug));
  const bundledSlugs = new Set(topics.map((page) => page.slug));
  const commands = readCliCommands(root);
  const mdFormat = loadOxfmtOptions(root, '.md');
  const tsFormat = loadOxfmtOptions(root, '.ts');

  const rawFiles: [string, string][] = [
    ['SKILL.md', buildSkillEntryMarkdown(corpus, topics, commands)],
    ...topics.map((page): [string, string] => [
      `references/${page.slug}.md`,
      rewriteReferenceLinks(page.body, bundledSlugs),
    ]),
  ];

  const formattedEntries = await Promise.all(
    rawFiles.map(async ([relPath, body]): Promise<[string, string]> => {
      const formatted = await formatFile(relPath, body, mdFormat);
      return [relPath, formatted];
    }),
  );
  const skillFiles: Record<string, string> = {};
  for (const [relPath, body] of formattedEntries.toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    skillFiles[relPath] = body;
  }

  const cliBundleSource = await formatFile(
    'packages/cli/src/skill-bundle.ts',
    buildCliSkillBundleSource(skillFiles),
    tsFormat,
  );
  return { skillFiles, cliBundleSource };
}

function listFilesRecursive(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.toSorted((left, right) => left.localeCompare(right));
}

/** Verifies internal skill flags, `skills/flamme/`, and `packages/cli/src/skill-bundle.ts` are in sync. */
export async function checkSkillSync(options: SkillSyncOptions = {}): Promise<SkillSyncResult> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const internal = checkInternalSkills(root);
  const generated = await generateSkillArtifacts({ repoRoot: root });
  const issues: string[] = [...internal.issues];

  const skillDir = resolve(root, 'skills', DOWNSTREAM_SKILL_NAME);
  const expectedRelPaths = Object.keys(generated.skillFiles).toSorted((left, right) =>
    left.localeCompare(right),
  );
  const actualRelPaths = listFilesRecursive(skillDir);
  const expectedSet = new Set(expectedRelPaths);

  for (const relPath of actualRelPaths) {
    if (!expectedSet.has(relPath)) {
      issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/${relPath}: unexpected stale skill file`);
    }
  }
  for (const relPath of expectedRelPaths) {
    const targetPath = resolve(skillDir, relPath);
    const expected = generated.skillFiles[relPath] ?? '';
    if (!existsSync(targetPath)) {
      issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/${relPath}: missing generated file`);
      continue;
    }
    const actual = readFileSync(targetPath, 'utf8');
    if (actual !== expected) {
      issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/${relPath}: drifted from apps/docs/content/`);
    }
  }

  const cliBundlePath = resolve(root, 'packages/cli/src/skill-bundle.ts');
  if (!existsSync(cliBundlePath)) {
    issues.push('packages/cli/src/skill-bundle.ts: missing generated CLI skill bundle');
  } else {
    const actualBundle = readFileSync(cliBundlePath, 'utf8');
    if (actualBundle !== generated.cliBundleSource) {
      issues.push(
        'packages/cli/src/skill-bundle.ts: drifted from skills/flamme/ and apps/docs/content/',
      );
    }
  }

  return {
    current: issues.length === 0,
    skillFileCount: expectedRelPaths.length,
    internalSkillCount: internal.count,
    issues,
  };
}

/** Regenerates `skills/flamme/` and `packages/cli/src/skill-bundle.ts` from single-source docs. */
export async function writeSkillSync(options: SkillSyncOptions = {}): Promise<{
  readonly skillFileCount: number;
}> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const generated = await generateSkillArtifacts({ repoRoot: root });
  const skillDir = resolve(root, 'skills', DOWNSTREAM_SKILL_NAME);
  rmSync(skillDir, { recursive: true, force: true });
  for (const [relPath, body] of Object.entries(generated.skillFiles)) {
    const fullPath = resolve(skillDir, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, body, 'utf8');
  }
  const cliBundlePath = resolve(root, 'packages/cli/src/skill-bundle.ts');
  mkdirSync(dirname(cliBundlePath), { recursive: true });
  writeFileSync(cliBundlePath, generated.cliBundleSource, 'utf8');
  return { skillFileCount: Object.keys(generated.skillFiles).length };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const rootFlagIndex = argv.indexOf('--root');
  const root =
    rootFlagIndex !== -1 && argv[rootFlagIndex + 1] !== undefined
      ? resolve(argv[rootFlagIndex + 1] ?? '')
      : defaultRepoRoot;
  const writeMode = argv.includes('--write');
  const checkMode = argv.includes('--check') || !writeMode;

  if (writeMode) {
    const { skillFileCount } = await writeSkillSync({ repoRoot: root });
    console.log(
      `skill-sync: wrote ${skillFileCount} skill files to skills/${DOWNSTREAM_SKILL_NAME}/ and packages/cli/src/skill-bundle.ts`,
    );
    return;
  }

  if (checkMode) {
    const result = await checkSkillSync({ repoRoot: root });
    if (!result.current) {
      for (const issue of result.issues) {
        console.error(`skill-sync: ${issue}`);
      }
      console.error('Run `moon run docs-app:skill-sync-write` to regenerate.');
      process.exit(1);
    }
    console.log(
      `skill-sync: ok (${result.skillFileCount} downstream skill files, ${result.internalSkillCount} internal skills marked internal)`,
    );
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
