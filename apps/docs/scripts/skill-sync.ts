#!/usr/bin/env node
/**
 * Generates and checks the single-file downstream Flamme agent skill (`skills/flamme/SKILL.md`)
 * and builds the gitignored offline `@flamme-graphql/cli` AcidCat skill bundle
 * (`packages/cli/src/generated/skill-bundle.ts`) directly from `apps/docs/content/` and
 * `packages/cli/src/acidcatgen/flamme.acidcat.json`, and verifies that every internal
 * repository-maintainer skill under `.agents/skills/` carries `metadata.internal: true`.
 *
 * Usage:  node --experimental-strip-types apps/docs/scripts/skill-sync.ts [--check | --write | --bundle]
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, type FormatOptions } from 'oxfmt';
import { parseDocument } from 'yaml';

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

const DOWNSTREAM_SKILL_DESCRIPTION =
  'Use when building or modifying a Vue or Nuxt app with Flamme (@flamme-graphql/*): setup, .gql queries, <fragment lang="graphql"> SFC blocks, cache/directives/pagination, routing, SSR/Nuxt, local-first/Effect, testing, or flamme CLI/MCP diagnostics.';

const EXCLUDED_SKILL_SLUGS: ReadonlySet<string> = new Set([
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

interface GeneratedSkillArtifacts {
  readonly skillEntry: string;
  readonly bundleFiles: Readonly<Record<string, string>>;
  readonly cliBundleSource: string;
}

/** Verification result returned by `checkSkillSync`. */
export interface SkillSyncResult {
  readonly current: boolean;
  readonly topicCount: number;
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

/**
 * Checks whether a `SKILL.md` file declares `metadata.internal: true` in its YAML frontmatter.
 */
export function hasInternalSkillMetadata(markdown: string): boolean {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (match === null) return false;
  const document = parseDocument(match[1] ?? '', { version: '1.2', schema: 'core' });
  if (document.errors.length > 0) return false;
  let parsed: unknown;
  try {
    parsed = document.toJS();
  } catch {
    return false;
  }
  return (
    isRecord(parsed) && isRecord(parsed['metadata']) && parsed['metadata']['internal'] === true
  );
}

function checkInternalSkills(root: string): {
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

function extractMarkdownSection(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    throw new Error(`Missing required section ${JSON.stringify(heading)} in agents-and-ci.md`);
  }
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^##\s/.test(line)) break;
    body.push(line);
  }
  const trimmed = body.join('\n').trim();
  if (trimmed.length === 0) {
    throw new Error(`Section ${JSON.stringify(heading)} in agents-and-ci.md must not be empty`);
  }
  return trimmed;
}

function buildSkillEntryMarkdown(
  corpus: NormalizedDocsCorpus,
  topics: readonly NormalizedDocsPage[],
  commands: readonly CliCommandSummary[],
): string {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  const indexPage = corpus.pages.find((page) => page.slug === 'index');
  const intro = indexPage?.description.trim() ?? '';
  if (intro.length === 0) {
    throw new Error('apps/docs/content/index.md must provide a non-empty summary paragraph');
  }
  const agentsPage = corpus.pages.find((page) => page.slug === 'agents-and-ci');
  if (agentsPage === undefined) {
    throw new Error('apps/docs/content/agents-and-ci.md must exist');
  }
  const quickReference = extractMarkdownSection(agentsPage.body, '## Quick reference');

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
    `1. Verify GraphQL documents, types, and unread fragment fields with \`flamme check\` and \`flamme typecheck\` ([headless verification loop](${base}/agents-and-ci.md#headless-verification-loop)).`,
    '2. Inspect compiled wire queries, cache keys, and fragment spreads with `flamme explain <name>` and `flamme refs <fragment>`.',
    '3. When `flamme mcp` is connected, read full offline topic docs via `resources/read` (`skill://flamme/references/<topic>.md`).',
    '',
    '## Quick reference',
    '',
    quickReference,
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
    'Read each topic offline via `flamme mcp` (`skill://flamme/references/<topic>.md`) or online as Markdown:',
  ];

  for (const group of GROUP_ORDER) {
    const groupPages = topics.filter((page) => page.group === group);
    if (groupPages.length === 0) continue;
    lines.push('', `### ${group}`, '');
    for (const page of groupPages) {
      const summary = page.description.trim();
      const url = `${base}/${page.slug}.md`;
      lines.push(
        summary.length > 0 ? `- [${page.title}](${url}): ${summary}` : `- [${page.title}](${url})`,
      );
    }
  }

  const packageSlugs = corpus.apiPackages.map((pkg) => `\`${pkg.slug}\``).join(', ');
  lines.push(
    '',
    '## API and error references',
    '',
    `- Per-package API reference Markdown (${corpus.apiPackages.length} packages: ${packageSlugs}): \`${base}/api-reference/<package>.md\``,
    `- Per-code diagnostic Markdown (${corpus.errorCodes.length} codes): \`${base}/errors/<CODE>.md\` (index: [Errors](${base}/errors.md))`,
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

async function generateSkillArtifacts(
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
  const bundleFiles: Record<string, string> = {};
  for (const [relPath, body] of formattedEntries.toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    bundleFiles[relPath] = body;
  }

  const cliBundleSource = await formatFile(
    'packages/cli/src/generated/skill-bundle.ts',
    buildCliSkillBundleSource(bundleFiles),
    tsFormat,
  );
  return {
    skillEntry: bundleFiles['SKILL.md'] ?? '',
    bundleFiles,
    cliBundleSource,
  };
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

/** Verifies internal skill flags and `skills/flamme/SKILL.md` are in sync with docs sources. */
export async function checkSkillSync(options: SkillSyncOptions = {}): Promise<SkillSyncResult> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const internal = checkInternalSkills(root);
  const generated = await generateSkillArtifacts({ repoRoot: root });
  const issues: string[] = [...internal.issues];

  const skillDir = resolve(root, 'skills', DOWNSTREAM_SKILL_NAME);
  const actualRelPaths = listFilesRecursive(skillDir);
  for (const relPath of actualRelPaths) {
    if (relPath !== 'SKILL.md') {
      issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/${relPath}: unexpected stale skill file`);
    }
  }

  const entryPath = resolve(skillDir, 'SKILL.md');
  if (!existsSync(entryPath)) {
    issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/SKILL.md: missing generated file`);
  } else {
    const actual = readFileSync(entryPath, 'utf8');
    if (actual !== generated.skillEntry) {
      issues.push(`skills/${DOWNSTREAM_SKILL_NAME}/SKILL.md: drifted from apps/docs/content/`);
    }
  }

  return {
    current: issues.length === 0,
    topicCount: Object.keys(generated.bundleFiles).length - 1,
    internalSkillCount: internal.count,
    issues,
  };
}

/** Regenerates the committed `skills/flamme/SKILL.md` entry point from single-source docs. */
export async function writeSkillSync(options: SkillSyncOptions = {}): Promise<{
  readonly topicCount: number;
}> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const generated = await generateSkillArtifacts({ repoRoot: root });
  const skillDir = resolve(root, 'skills', DOWNSTREAM_SKILL_NAME);
  rmSync(skillDir, { recursive: true, force: true });
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(resolve(skillDir, 'SKILL.md'), generated.skillEntry, 'utf8');
  return { topicCount: Object.keys(generated.bundleFiles).length - 1 };
}

/** Generates the gitignored offline CLI MCP skill bundle (`packages/cli/src/generated/skill-bundle.ts`). */
export async function writeSkillBundle(options: SkillSyncOptions = {}): Promise<{
  readonly resourceCount: number;
}> {
  const root = options.repoRoot ?? defaultRepoRoot;
  const generated = await generateSkillArtifacts({ repoRoot: root });
  const cliBundlePath = resolve(root, 'packages/cli/src/generated/skill-bundle.ts');
  mkdirSync(dirname(cliBundlePath), { recursive: true });
  writeFileSync(cliBundlePath, generated.cliBundleSource, 'utf8');
  return { resourceCount: Object.keys(generated.bundleFiles).length };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--bundle')) {
    const { resourceCount } = await writeSkillBundle();
    console.log(
      `skill-bundle: wrote ${resourceCount} offline MCP resources to packages/cli/src/generated/skill-bundle.ts`,
    );
    return;
  }
  if (args.has('--write')) {
    const { topicCount } = await writeSkillSync();
    console.log(
      `skill-sync: wrote skills/${DOWNSTREAM_SKILL_NAME}/SKILL.md (${topicCount} indexed topics)`,
    );
    return;
  }

  const result = await checkSkillSync();
  if (!result.current) {
    for (const issue of result.issues) {
      console.error(`skill-sync: ${issue}`);
    }
    console.error('Run `moon run docs-app:skill-sync-write` to regenerate.');
    process.exit(1);
  }
  console.log(
    `skill-sync: ok (skills/${DOWNSTREAM_SKILL_NAME}/SKILL.md, ${result.topicCount} indexed topics, ${result.internalSkillCount} internal skills marked internal)`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
