/**
 * The CLI proofs' shared half: a throwaway project on disk, and the three runs every one of them makes.
 *
 * `flamme check` is a program, so the honest way to check it is to run the program: this module writes a
 * three-file project into a temporary directory and executes the **published binary** the package's
 * `bin` field names, in a child process, exactly as a CI job would. Nothing is mocked: the project is a
 * real project, the config is a real config, the diagnostics come from the compiler, and the exit code
 * is the process's own.
 *
 * The runs are shared because they cost a process each and the claims are about different parts of the
 * same output: the default `flamme check` JSON report, the explicit `--json` report, and the exit code.
 *
 * A browser has no filesystem and no child process, so `available()` is false there and a check says so
 * instead of failing: the claim is still CI's to hold, from the same function. The filesystem and the
 * child process live in `project-node.ts`, which is imported lazily and only from here, so the browser
 * bundle never sees a `node:fs` import.
 */

/** One diagnostic as the `--json` channel prints it (`JsonDiagnostic` in the CLI's report module). */
export interface CheckDiagnostic {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly hint: string | null;
}

/** What the three runs observed. */
export interface CheckRun {
  /** The broken document's exit code. */
  readonly brokenCode: number;
  /** Every line the human run wrote to stderr. */
  readonly brokenErr: readonly string[];
  /** Every line the human run wrote to stdout. */
  readonly brokenOut: readonly string[];
  /** The `--json` run's exit code. */
  readonly jsonCode: number;
  /** The `--json` run's parsed diagnostics, or `[]` when stdout was not an array. */
  readonly diagnostics: readonly CheckDiagnostic[];
  /** `true` when the run reached the `--json` channel at all. */
  readonly jsonParsed: boolean;
  /** The clean project's exit code. */
  readonly cleanCode: number;
  /** Every line the clean run wrote to stdout. */
  readonly cleanOut: readonly string[];
  /** Every line the clean run wrote to stderr. */
  readonly cleanErr: readonly string[];
}

/** A document that compiles: the control run's project. */
const CLEAN_DOCUMENT = `query Page($slug: String!) {
  page(slug: $slug) {
    slug
    title
  }
}
`;

/**
 * A document that does not: the operation has no name, which is `FLM1003`, an error with a position.
 * The position is on the second line of the file, so the check can show it is a real position rather
 * than a default.
 */
const BROKEN_DOCUMENT = `# a query the compiler refuses
query {
  page(slug: "x") {
    slug
  }
}
`;

/** `true` when this environment can write a project and run a program that reads it. */
export function available(): boolean {
  return typeof process !== 'undefined' && process.versions?.node !== undefined;
}

/** Why a check in a browser cannot run this: the reader gets a sentence, not a failure. */
export const UNAVAILABLE =
  'This check executes the flamme CLI against a project on disk, so it runs in CI rather than in the browser.';

/** The directory a run happens in, and its teardown. */
export interface Project {
  readonly root: string;
  dispose(): Promise<void>;
}

/** One finished run, as the Node half returns it. */
export interface Finished {
  readonly code: number;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

/** One parsed diagnostic, or `null` when a value is not one. */
function diagnosticOf(value: unknown): CheckDiagnostic | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const code = Reflect.get(value, 'code');
  const severity = Reflect.get(value, 'severity');
  const message = Reflect.get(value, 'message');
  const file = Reflect.get(value, 'file');
  const line = Reflect.get(value, 'line');
  const column = Reflect.get(value, 'column');
  const hint = Reflect.get(value, 'hint');
  if (
    typeof code !== 'string' ||
    typeof severity !== 'string' ||
    typeof message !== 'string' ||
    typeof file !== 'string' ||
    typeof line !== 'number' ||
    typeof column !== 'number'
  ) {
    return null;
  }
  return {
    code,
    severity,
    message,
    file,
    line,
    column,
    hint: typeof hint === 'string' ? hint : null,
  };
}

/**
 * Runs the three commands once: the broken project twice (human, then `--json`) and the clean project
 * once. A check reports the part of the result its claim is about.
 */
export async function runCheckCommands(): Promise<CheckRun> {
  const { runCheck, writeProject } = await import(/* @vite-ignore */ './project-node.js');
  const broken = await writeProject(BROKEN_DOCUMENT);
  const clean = await writeProject(CLEAN_DOCUMENT);
  try {
    const human = await runCheck(broken.root, false);
    const json = await runCheck(broken.root, true);
    const ok = await runCheck(clean.root, false);

    let diagnostics: readonly CheckDiagnostic[] = [];
    let jsonParsed = false;
    try {
      const parsed: unknown = JSON.parse(json.out.join('\n'));
      const rawDiagnostics =
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? Reflect.get(parsed, 'diagnostics')
          : undefined;
      if (Array.isArray(rawDiagnostics)) {
        const records = rawDiagnostics
          .map(diagnosticOf)
          .filter((entry): entry is CheckDiagnostic => entry !== null);
        jsonParsed = records.length === rawDiagnostics.length && records.length > 0;
        diagnostics = records;
      }
    } catch {
      jsonParsed = false;
    }

    return {
      brokenCode: human.code,
      brokenErr: human.err,
      brokenOut: human.out,
      jsonCode: json.code,
      diagnostics,
      jsonParsed,
      cleanCode: ok.code,
      cleanOut: ok.out,
      cleanErr: ok.err,
    };
  } finally {
    await Promise.all([broken.dispose(), clean.dispose()]);
  }
}

/** The one diagnostic a run is expected to carry, or `null` when it carries none. */
export function firstError(run: CheckRun): CheckDiagnostic | null {
  return run.diagnostics.find((entry) => entry.severity === 'error') ?? null;
}
