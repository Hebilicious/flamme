/**
 * CLI runner for the FLM-191 unread-fragment-fields prototype.
 *
 * Run from repository root:
 *   node --experimental-strip-types prototypes/flm-191-unread-fragment-fields/run.ts --variant all
 */

import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeProjectFragments,
  type AnalysisVariant,
  type AnalyzedField,
  type ProjectAnalysisReport,
} from './analyzer.ts';
import { runStressSuite, type StressSuiteResult } from './stress-suite.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WORKSPACE_APPS = ['apps/pokedex', 'apps/storefront', 'apps/docs'] as const;
const ALL_VARIANTS: readonly AnalysisVariant[] = [
  'naive-ts7',
  'escape-aware-ts7',
  'escape-aware-nonkey',
];

function parseArgs(argv: readonly string[]): {
  readonly variants: readonly AnalysisVariant[];
  readonly json: boolean;
  readonly stress: boolean;
  readonly apps: readonly string[];
} {
  let variantArg = 'all';
  let json = false;
  let stress = false;
  const apps: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--variant' && i + 1 < argv.length) {
      variantArg = argv[i + 1] ?? 'all';
      i += 1;
    } else if (token === '--json') {
      json = true;
    } else if (token === '--stress') {
      stress = true;
    } else if (token !== undefined && !token.startsWith('--')) {
      apps.push(token);
    }
  }

  const variants: readonly AnalysisVariant[] =
    variantArg === 'all' ? ALL_VARIANTS : ALL_VARIANTS.filter((entry) => entry === variantArg);

  if (variants.length === 0) {
    throw new Error(
      `Unknown --variant "${variantArg}". Expected one of: all, ${ALL_VARIANTS.join(', ')}`,
    );
  }

  return {
    variants,
    json,
    stress,
    apps: apps.length > 0 ? apps : [...WORKSPACE_APPS],
  };
}

function formatLocation(field: AnalyzedField): string {
  if (field.line === undefined || field.column === undefined) {
    return field.fragmentFile;
  }
  return `${field.fragmentFile}:${String(field.line)}:${String(field.column)}`;
}

function printReport(report: ProjectAnalysisReport): void {
  const relApp = relative(REPO_ROOT, report.appDir) || '.';
  console.log(
    `\n[${report.variant}] ${relApp}: ` +
      `fragments=${String(report.fragmentCount)}, ` +
      `fields=${String(report.totalFields)} (leaf=${String(report.leafFields)}), ` +
      `reported=${String(report.reported.length)}, ` +
      `suppressed=${String(report.suppressed.length)} ` +
      `(rust=${report.rustUsageMs.toFixed(0)}ms, ts7=${report.tsAnalysisMs.toFixed(0)}ms, total=${report.durationMs.toFixed(0)}ms)`,
  );

  if (report.reported.length > 0) {
    console.log('  Reported unread candidates:');
    for (const field of report.reported) {
      const kindTag = field.isTypename
        ? 'typename'
        : field.isCacheKey
          ? 'cache-key'
          : field.isLeaf
            ? 'leaf'
            : 'object';
      const coord = field.coordinate ?? '<unmapped>';
      console.log(
        `    - ${field.fragment}.${field.path} [${kindTag}] (${coord} @ ${formatLocation(field)})`,
      );
    }
  }

  if (report.suppressed.length > 0) {
    console.log('  Suppressed non-direct-read fields:');
    for (const field of report.suppressed) {
      console.log(
        `    ~ ${field.fragment}.${field.path} -> ${field.resolution} (${field.evidence})`,
      );
    }
  }
}

function printStressResults(results: readonly StressSuiteResult[]): void {
  console.log('\n=== Synthetic Stress Suite Results ===');
  for (const suite of results) {
    const precision = suite.tp + suite.fp === 0 ? 100 : (suite.tp / (suite.tp + suite.fp)) * 100;
    const recall = suite.tp + suite.fn === 0 ? 100 : (suite.tp / (suite.tp + suite.fn)) * 100;
    console.log(
      `\n[${suite.variant}] TP=${String(suite.tp)} TN=${String(suite.tn)} FP=${String(suite.fp)} FN=${String(suite.fn)} ` +
        `precision=${precision.toFixed(1)}% recall=${recall.toFixed(1)}% ` +
        `(ts7=${suite.report.tsAnalysisMs.toFixed(0)}ms)`,
    );
    for (const check of suite.checks) {
      const marker = check.outcome === 'TP' || check.outcome === 'TN' ? 'OK' : check.outcome;
      console.log(
        `  [${marker.padEnd(2)}] ${check.expectation.id.padEnd(28)} ` +
          `(${check.expectation.category.padEnd(21)}) ` +
          `resolution=${check.resolution.padEnd(21)} — ${check.expectation.note}`,
      );
    }
  }
}

async function main(): Promise<void> {
  const { variants, json, stress, apps } = parseArgs(process.argv.slice(2));
  const jobs = variants.flatMap((variant) => apps.map((app) => ({ variant, app })));
  const results = await Promise.all(
    jobs.map(({ variant, app }) => analyzeProjectFragments(resolve(REPO_ROOT, app), variant)),
  );
  if (!json) {
    for (const report of results) {
      printReport(report);
    }
  }

  const stressResults = stress ? await runStressSuite(variants) : [];

  if (json) {
    console.log(JSON.stringify({ apps: results, stress: stressResults }, null, 2));
    return;
  }

  console.log('\n=== Variant Totals Across Workspace Apps ===');
  for (const variant of variants) {
    const group = results.filter((entry) => entry.variant === variant);
    const fragments = group.reduce((sum, entry) => sum + entry.fragmentCount, 0);
    const totalFields = group.reduce((sum, entry) => sum + entry.totalFields, 0);
    const reported = group.reduce((sum, entry) => sum + entry.reported.length, 0);
    const suppressed = group.reduce((sum, entry) => sum + entry.suppressed.length, 0);
    const rustMs = group.reduce((sum, entry) => sum + entry.rustUsageMs, 0);
    const tsMs = group.reduce((sum, entry) => sum + entry.tsAnalysisMs, 0);
    console.log(
      `  ${variant.padEnd(20)} fragments=${String(fragments).padEnd(3)} ` +
        `fields=${String(totalFields).padEnd(4)} reported=${String(reported).padEnd(3)} ` +
        `suppressed=${String(suppressed).padEnd(3)} rust=${rustMs.toFixed(0)}ms ts7=${tsMs.toFixed(0)}ms`,
    );
  }

  if (stressResults.length > 0) {
    printStressResults(stressResults);
  }
}

await main();
