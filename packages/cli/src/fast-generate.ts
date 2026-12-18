/**
 * Thin fast path for clean `flamme generate --config <file>.json` runs.
 *
 * Compiled to CommonJS under `dist/bin/` alongside `bin.ts` so the CLI avoids
 * Node's ESM loader on the hot path and loads `flamme.<triplet>.node` through
 * `@flamme-graphql/core`'s resolution root. Delegates to the full CLI (`runBin`)
 * for existing trees, `src/pages`, diagnostics, TS configs, plugins,
 * multi-client configs, or any extra flags.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

interface FastArgs {
  readonly configFile: string;
  readonly silent: boolean;
}

interface DeclarativeConfig {
  readonly schemaPath: string;
  readonly include: readonly string[];
  readonly inlineLeafFragments: boolean;
}

interface NativeOutFile {
  readonly path: string;
  readonly contents: string;
}

interface NativeCompileResult {
  readonly files: readonly NativeOutFile[];
  readonly diagnostics: readonly unknown[];
}

interface NativeAddon {
  compileProject(requestJson: string): string;
}

/** Optional working directory and stdout sink for {@link tryFastGenerate}. */
export interface FastGenerateIo {
  readonly cwd?: string;
  readonly writeStdout?: (text: string) => void;
}

const ALLOWED_KEYS = new Set(['schemaPath', 'include', 'inlineLeafFragments']);
const CONFIG_PREFIX = '--config=';

const PLATFORM_PACKAGES: Readonly<Record<string, string>> = {
  'linux-x64-gnu': '@flamme-graphql/core-linux-x64-gnu',
  'linux-arm64-gnu': '@flamme-graphql/core-linux-arm64-gnu',
  'linux-x64-musl': '@flamme-graphql/core-linux-x64-musl',
  'darwin-arm64': '@flamme-graphql/core-darwin-arm64',
  'darwin-x64': '@flamme-graphql/core-darwin-x64',
  'win32-x64': '@flamme-graphql/core-win32-x64-msvc',
};

function isMuslLinux(): boolean {
  try {
    const content = readFileSync('/usr/bin/ldd', 'utf8');
    if (content.includes('musl')) {
      return true;
    }
    if (content.includes('GNU') || content.includes('GLIBC')) {
      return false;
    }
  } catch {
    return false;
  }
  const report: unknown = process.report?.getReport();
  if (typeof report === 'object' && report !== null) {
    const header: unknown = Reflect.get(report, 'header');
    if (typeof header === 'object' && header !== null) {
      const glibc: unknown = Reflect.get(header, 'glibcVersionRuntime');
      if (typeof glibc === 'string' && glibc.length > 0) {
        return false;
      }
    }
  }
  return true;
}

function isNativeAddon(value: unknown): value is NativeAddon {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'compileProject') === 'function'
  );
}

function cliRequire(): NodeRequire {
  return createRequire(
    typeof __filename === 'string' ? __filename : resolve(process.cwd(), 'package.json'),
  );
}

function loadFastNativeAddon(): NativeAddon | undefined {
  const localRequire = cliRequire();
  const override = process.env['FLAMME_NATIVE_PATH'];
  if (override !== undefined && override.length > 0) {
    try {
      const loaded: unknown = localRequire(override);
      return isNativeAddon(loaded) ? loaded : undefined;
    } catch {
      return undefined;
    }
  }
  let coreRequire: NodeRequire;
  try {
    coreRequire = createRequire(localRequire.resolve('@flamme-graphql/core'));
  } catch {
    return undefined;
  }
  const key =
    process.platform === 'linux'
      ? `linux-${process.arch}-${isMuslLinux() ? 'musl' : 'gnu'}`
      : `${process.platform}-${process.arch}`;
  const packageName = PLATFORM_PACKAGES[key];
  if (packageName !== undefined) {
    try {
      const loaded: unknown = coreRequire(packageName);
      if (isNativeAddon(loaded)) {
        return loaded;
      }
    } catch {}
  }
  try {
    const loaded: unknown = coreRequire('../native/flamme.node');
    return isNativeAddon(loaded) ? loaded : undefined;
  } catch {
    return undefined;
  }
}

function parseFastGenerateArgs(argv: readonly string[]): FastArgs | undefined {
  if (argv[0] !== 'generate') {
    return undefined;
  }
  let configFile: string | undefined;
  let silent = false;
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) {
      return undefined;
    }
    if (token === '--silent') {
      silent = true;
      continue;
    }
    if (token === '--config') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('-')) {
        return undefined;
      }
      configFile = value;
      index += 1;
      continue;
    }
    if (token.startsWith(CONFIG_PREFIX)) {
      const value = token.slice(CONFIG_PREFIX.length);
      if (value.length === 0) {
        return undefined;
      }
      configFile = value;
      continue;
    }
    return undefined;
  }
  if (configFile === undefined || !configFile.endsWith('.json')) {
    return undefined;
  }
  return { configFile, silent };
}

function readDeclarativeConfig(configPath: string): DeclarativeConfig | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      return undefined;
    }
  }
  const schemaPath: unknown = Reflect.get(raw, 'schemaPath');
  const include: unknown = Reflect.get(raw, 'include');
  const rawInline: unknown = Reflect.get(raw, 'inlineLeafFragments');
  if (rawInline !== undefined && typeof rawInline !== 'boolean') {
    return undefined;
  }
  const inlineLeafFragments = rawInline ?? false;
  if (
    typeof schemaPath !== 'string' ||
    schemaPath.length === 0 ||
    !Array.isArray(include) ||
    include.length === 0 ||
    !include.every(
      (pattern): pattern is string =>
        typeof pattern === 'string' &&
        pattern.length > 0 &&
        /^[A-Za-z0-9]/u.test(pattern) &&
        !pattern.includes('..') &&
        !pattern.includes('\\') &&
        !pattern.includes('.flamme'),
    )
  ) {
    return undefined;
  }
  return { schemaPath, include, inlineLeafFragments };
}

function isSafeRelativePath(filePath: string): boolean {
  if (filePath.length === 0 || isAbsolute(filePath) || filePath.includes('\\')) {
    return false;
  }
  const segments = filePath.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function publishFiles(
  files: readonly NativeOutFile[],
  projectDir: string,
  output: string,
): boolean {
  let staging: string;
  try {
    staging = mkdtempSync(join(projectDir, '.flamme-'));
  } catch {
    return false;
  }
  try {
    for (const file of files) {
      if (!isSafeRelativePath(file.path)) {
        rmSync(staging, { recursive: true, force: true });
        return false;
      }
      const destination = join(staging, file.path);
      const rel = relative(staging, destination);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        rmSync(staging, { recursive: true, force: true });
        return false;
      }
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.contents, 'utf8');
    }
    renameSync(staging, output);
    return true;
  } catch {
    rmSync(staging, { recursive: true, force: true });
    return false;
  }
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Attempts a fast in-process native generate for a clean declarative JSON config.
 * Returns exit code `0` when handled, or `undefined` to fall through to `runBin`.
 */
export function tryFastGenerate(
  argv: readonly string[],
  io: FastGenerateIo = {},
): number | undefined {
  const parsed = parseFastGenerateArgs(argv);
  if (parsed === undefined) {
    return undefined;
  }
  const cwd = io.cwd ?? process.cwd();
  const configPath = isAbsolute(parsed.configFile)
    ? parsed.configFile
    : resolve(cwd, parsed.configFile);
  if (!existsSync(configPath)) {
    return undefined;
  }
  const projectDir = dirname(configPath);
  const runtimeDir = join(projectDir, '.flamme');
  if (existsSync(runtimeDir) || existsSync(join(projectDir, 'src', 'pages'))) {
    return undefined;
  }
  const config = readDeclarativeConfig(configPath);
  if (config === undefined) {
    return undefined;
  }
  const native = loadFastNativeAddon();
  if (native === undefined) {
    return undefined;
  }
  const schemaFile = isAbsolute(config.schemaPath)
    ? config.schemaPath
    : resolve(projectDir, config.schemaPath);
  let sdl: string;
  try {
    sdl = readFileSync(schemaFile, 'utf8');
  } catch {
    return undefined;
  }
  if (sdl.trimStart().startsWith('{')) {
    return undefined;
  }
  const request = {
    config: {
      projectDir,
      runtimeDir,
      include: config.include,
      exclude: ['**/*.d.ts', '**/node_modules/**', '.flamme/**'],
      scalars: {},
      types: {},
      defaultKeys: ['id'],
      defaultCachePolicy: 'CacheOrNetwork',
      defaultPartial: false,
      defaultPaginateMode: 'Infinite',
      defaultListPosition: 'last',
      defaultListTarget: 'single',
      defaultFragmentMasking: 'enable',
      inlineLeafFragments: config.inlineLeafFragments,
      logLevel: 'info',
      routing: {},
    },
    schema: { sdl, file: schemaFile.split(sep).join('/') },
    options: { check: false, persisted: false, includeIr: false, saveCache: false },
    persistedCommitted: null,
    persistedPath: '.flamme/persisted.json',
    cache: null,
  };
  let response: NativeCompileResult;
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native compileProject JSON contract
    response = JSON.parse(native.compileProject(JSON.stringify(request))) as NativeCompileResult;
  } catch {
    return undefined;
  }
  if (response.diagnostics.length > 0 || response.files.length === 0) {
    return undefined;
  }
  if (!publishFiles(response.files, projectDir, runtimeDir)) {
    return undefined;
  }
  if (!parsed.silent) {
    const lines = response.files.map((file) => `.flamme/${file.path}`).toSorted(compareCodeUnits);
    const write = io.writeStdout ?? ((text: string) => process.stdout.write(text));
    write(`${lines.join('\n')}\n`);
  }
  return 0;
}
