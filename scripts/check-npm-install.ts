import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NATIVE_TARGETS,
  WASM_BINARY_NAME,
  WASM_PACKAGE_NAME,
  detectNativeTarget,
} from '../packages/core/src/native.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PUBLISHED_PACKAGES = [
  { name: '@flamme-graphql/runtime', dir: 'packages/runtime' },
  { name: '@flamme-graphql/local', dir: 'packages/local' },
  { name: '@flamme-graphql/vue', dir: 'packages/vue' },
  { name: '@flamme-graphql/core', dir: 'packages/core' },
  { name: '@flamme-graphql/router', dir: 'packages/router' },
  { name: '@flamme-graphql/vite', dir: 'packages/vite' },
  { name: '@flamme-graphql/cli', dir: 'packages/cli' },
  { name: '@flamme-graphql/content-mapper', dir: 'packages/content-mapper' },
  { name: '@flamme-graphql/nuxt', dir: 'packages/nuxt' },
  { name: '@flamme-graphql/effect', dir: 'packages/effect' },
  { name: '@flamme-graphql/pothos', dir: 'packages/pothos' },
] as const;

/** Specifiers whose transitive upstream Nuxt types (`@nuxt/schema`, `unplugin`, `h3`) require `skipLibCheck: true`. */
const NUXT_SKIP_LIB_CHECK_SPECIFIERS = new Set(['@flamme-graphql/nuxt']);

interface PackageManifest {
  name?: unknown;
  version?: unknown;
  private?: unknown;
  license?: unknown;
  publishConfig?: { readonly access?: unknown };
  exports?: Readonly<Record<string, unknown>>;
  dependencies?: Readonly<Record<string, string>>;
  devDependencies?: Readonly<Record<string, string>>;
  peerDependencies?: Readonly<Record<string, string>>;
  optionalDependencies?: Readonly<Record<string, string>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringMap(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const map: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      map[key] = entry;
    }
  }
  return map;
}

function readManifest(file: string): PackageManifest {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${file}`);
  }
  const manifest: PackageManifest = {
    name: parsed['name'],
    version: parsed['version'],
    private: parsed['private'],
    license: parsed['license'],
  };
  if (isRecord(parsed['publishConfig'])) {
    manifest.publishConfig = { access: parsed['publishConfig']['access'] };
  }
  if (isRecord(parsed['exports'])) {
    manifest.exports = parsed['exports'];
  }
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ] as const) {
    const map = readStringMap(parsed[field]);
    if (map !== undefined) {
      manifest[field] = map;
    }
  }
  return manifest;
}

function installedVersion(fromDir: string, pkgName: string): string {
  const candidates = [
    join(ROOT, fromDir, 'node_modules', pkgName, 'package.json'),
    join(ROOT, 'node_modules', pkgName, 'package.json'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const version = readManifest(candidate).version;
      if (typeof version === 'string') {
        return version;
      }
    }
  }
  throw new Error(`Could not resolve installed version for ${pkgName} from ${fromDir}`);
}

function run(command: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv): void {
  execFileSync(command, args, { cwd, ...(env !== undefined ? { env } : {}), stdio: 'inherit' });
}

function runBin(
  binPath: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv; readonly input?: string },
): string {
  const execOptions = {
    cwd: options.cwd,
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.input !== undefined
      ? {
          input: options.input,
          encoding: 'utf8' as const,
          stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
        }
      : { stdio: 'inherit' as const }),
  };
  if (process.platform === 'win32') {
    const cmdShim = binPath.endsWith('.cmd') ? binPath : `${binPath}.cmd`;
    const result = execFileSync(
      process.env['ComSpec'] ?? 'cmd.exe',
      ['/d', '/s', '/c', cmdShim, ...args],
      execOptions,
    );
    return typeof result === 'string' ? result : '';
  }
  const result = execFileSync(binPath, args, execOptions);
  return typeof result === 'string' ? result : '';
}
function packPackage(dir: string, destDir: string): string {
  const before = new Set(readdirSync(destDir));
  execFileSync('pnpm', ['pack', '--pack-destination', destDir], {
    cwd: join(ROOT, dir),
    stdio: 'pipe',
  });
  const created = readdirSync(destDir).filter(
    (entry) => !before.has(entry) && entry.endsWith('.tgz'),
  );
  if (created.length !== 1 || created[0] === undefined) {
    throw new Error(`Expected one tarball from ${dir}, found: ${created.join(', ')}`);
  }
  return join(destDir, created[0]);
}

function validateManifest(dir: string, expectedName: string, manifest: PackageManifest): void {
  if (manifest.name !== expectedName) {
    throw new Error(
      `${dir}/package.json has name ${String(manifest.name)}, expected ${expectedName}`,
    );
  }
  if (manifest.private === true) {
    throw new Error(`${expectedName} must not set "private": true`);
  }
  if (manifest.publishConfig?.access !== 'public') {
    throw new Error(`${expectedName} must set "publishConfig": { "access": "public" }`);
  }
  if (manifest.license !== 'MIT') {
    throw new Error(`${expectedName} must set "license": "MIT"`);
  }
  for (const requiredFile of ['LICENSE', 'README.md']) {
    if (!existsSync(join(ROOT, dir, requiredFile))) {
      throw new Error(`${expectedName} is missing ${requiredFile}`);
    }
  }
}

function assertNoWorkspaceProtocol(pkgName: string, manifest: PackageManifest): void {
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ] as const) {
    const record = manifest[field];
    if (record === undefined) {
      continue;
    }
    for (const [dep, range] of Object.entries(record)) {
      if (range.startsWith('workspace:')) {
        throw new Error(
          `Packed manifest for ${pkgName} kept unresolved ${field}.${dep} = ${range}`,
        );
      }
    }
  }
}

function collectRuntimeExportNames(
  specifiers: readonly string[],
  cwd: string,
): Record<string, string[]> {
  const script = [
    'const out = {};',
    'for (const specifier of JSON.parse(process.argv[1])) {',
    '  const mod = await import(specifier);',
    '  out[specifier] = Object.keys(mod);',
    '}',
    'console.log(JSON.stringify(out));',
  ].join('\n');
  const raw = execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', script, JSON.stringify(specifiers)],
    { cwd, encoding: 'utf8' },
  );
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error('Expected JSON object from runtime export inspection');
  }
  const result: Record<string, string[]> = {};
  for (const [specifier, names] of Object.entries(parsed)) {
    if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) {
      throw new Error(`Expected string[] export names for ${specifier}`);
    }
    result[specifier] = names;
  }
  return result;
}

function writeExportsCheck(
  dir: string,
  fileName: string,
  targetSpecifiers: readonly string[],
  runtimeExports: Readonly<Record<string, readonly string[]>>,
): void {
  const source = [
    ...targetSpecifiers.flatMap((specifier, index) => {
      const entries = (runtimeExports[specifier] ?? [])
        .map((name) => `${JSON.stringify(name)}: true`)
        .join(', ');
      return [
        `import * as mod${index} from ${JSON.stringify(specifier)};`,
        `export const runtimeNames${index} = { ${entries} } satisfies Record<keyof typeof mod${index}, true>;`,
      ];
    }),
    `export const loadedModules = [${targetSpecifiers.map((_, index) => `mod${index}`).join(', ')}];`,
    '',
  ].join('\n');
  writeFileSync(join(dir, fileName), source);
}

const workDir = join(ROOT, '.tmp', `npm-install-${process.pid}`);
const tarballsDir = join(workDir, 'tarballs');
const consumerDir = join(workDir, 'consumer');

try {
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(tarballsDir, { recursive: true });
  mkdirSync(consumerDir, { recursive: true });

  const packed = PUBLISHED_PACKAGES.map((pkg) => {
    const manifestPath = join(ROOT, pkg.dir, 'package.json');
    const manifest = readManifest(manifestPath);
    validateManifest(pkg.dir, pkg.name, manifest);
    const tarball = packPackage(pkg.dir, tarballsDir);
    return { name: pkg.name, dir: pkg.dir, manifest, tarball: `file:${tarball}` };
  });

  const hostTarget = detectNativeTarget();
  const platformOverrides: Record<string, string> = {};
  for (const target of NATIVE_TARGETS) {
    const platformDir = join('packages/core/npm', target.triplet);
    const platformManifest = readManifest(join(ROOT, platformDir, 'package.json'));
    validateManifest(platformDir, target.packageName, platformManifest);
    if (hostTarget !== undefined && target.triplet === hostTarget.triplet) {
      const platformBinary = join(ROOT, platformDir, target.binaryName);
      if (!existsSync(platformBinary)) {
        throw new Error(
          `Missing staged host platform binary at ${platformBinary}. Run \`moon run core:native\` first.`,
        );
      }
    }
    const platformTarball = packPackage(platformDir, tarballsDir);
    platformOverrides[target.packageName] = `file:${platformTarball}`;
  }

  const wasmDir = 'packages/core/npm/wasm32-wasi';
  const wasmManifest = readManifest(join(ROOT, wasmDir, 'package.json'));
  validateManifest(wasmDir, WASM_PACKAGE_NAME, wasmManifest);
  const wasmStaged = existsSync(join(ROOT, wasmDir, WASM_BINARY_NAME));
  const wasmTarball = packPackage(wasmDir, tarballsDir);
  platformOverrides[WASM_PACKAGE_NAME] = `file:${wasmTarball}`;

  const tarballOverrides = {
    ...Object.fromEntries(packed.map((pkg) => [pkg.name, pkg.tarball])),
    ...platformOverrides,
  };

  const consumerDependencies: Record<string, string> = Object.fromEntries(
    packed.map((pkg) => [pkg.name, pkg.tarball]),
  );

  const peerVersions: Record<string, string> = {
    '@types/node': installedVersion('.', '@types/node'),
    vue: installedVersion('.', 'vue'),
    'vue-router': installedVersion('packages/router', 'vue-router'),
    vite: installedVersion('.', 'vite'),
    '@vue/compiler-sfc': installedVersion('packages/core', '@vue/compiler-sfc'),
    graphql: installedVersion('packages/local', 'graphql'),
    effect: installedVersion('packages/effect', 'effect'),
    '@effect/atom-vue': installedVersion('packages/effect', '@effect/atom-vue'),
    '@pothos/core': installedVersion('packages/pothos', '@pothos/core'),
    '@envelop/core': installedVersion('packages/local', '@envelop/core'),
    nuxt: installedVersion('packages/nuxt', 'nuxt'),
  };

  writeFileSync(
    join(consumerDir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'flamme-tarball-smoke',
        private: true,
        type: 'module',
        dependencies: {
          ...consumerDependencies,
          ...peerVersions,
        },
      },
      null,
      2,
    )}\n`,
  );

  const overrideLines = Object.entries({ ...tarballOverrides, ...peerVersions })
    .map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`)
    .join('\n');
  writeFileSync(
    join(consumerDir, 'pnpm-workspace.yaml'),
    `packages:\n  - '.'\nallowBuilds:\n  esbuild: true\noverrides:\n${overrideLines}\n`,
  );

  run('pnpm', ['install', '--prefer-offline'], consumerDir);

  for (const pkg of packed) {
    const installedDir = join(consumerDir, 'node_modules', ...pkg.name.split('/'));
    for (const requiredFile of ['LICENSE', 'README.md']) {
      if (!existsSync(join(installedDir, requiredFile))) {
        throw new Error(`Installed tarball for ${pkg.name} is missing ${requiredFile}`);
      }
    }
    assertNoWorkspaceProtocol(pkg.name, readManifest(join(installedDir, 'package.json')));
  }

  const installedCoreDir = join(consumerDir, 'node_modules', '@flamme-graphql', 'core');
  if (existsSync(join(installedCoreDir, 'native', 'flamme.node'))) {
    throw new Error(
      '@flamme-graphql/core tarball must not bundle a raw host native/flamme.node binary',
    );
  }
  const installedCoreManifest = readManifest(join(installedCoreDir, 'package.json'));
  const expectedCoreVersion = installedCoreManifest.version;
  if (typeof expectedCoreVersion !== 'string') {
    throw new Error('Installed @flamme-graphql/core manifest is missing string version');
  }
  const coreOptionalDeps = installedCoreManifest.optionalDependencies ?? {};
  for (const target of NATIVE_TARGETS) {
    const declared: string | undefined = coreOptionalDeps[target.packageName];
    if (declared !== expectedCoreVersion) {
      throw new Error(
        `Packed @flamme-graphql/core optionalDependencies.${target.packageName} is ${declared ?? 'missing'}, expected exact version ${expectedCoreVersion}`,
      );
    }
  }
  const declaredWasm: string | undefined = coreOptionalDeps[WASM_PACKAGE_NAME];
  if (declaredWasm !== expectedCoreVersion) {
    throw new Error(
      `Packed @flamme-graphql/core optionalDependencies.${WASM_PACKAGE_NAME} is ${declaredWasm ?? 'missing'}, expected exact version ${expectedCoreVersion}`,
    );
  }
  const installedCliDir = join(consumerDir, 'node_modules', '@flamme-graphql', 'cli');
  if (existsSync(join(installedCliDir, 'native'))) {
    throw new Error('@flamme-graphql/cli tarball must not bundle a raw host native directory');
  }
  const coreRequire = createRequire(realpathSync(join(installedCoreDir, 'package.json')));
  if (hostTarget !== undefined) {
    const resolvedBinary = coreRequire.resolve(hostTarget.packageName);
    const installedPlatformDir = dirname(resolvedBinary);
    for (const requiredFile of ['LICENSE', 'README.md', hostTarget.binaryName]) {
      if (!existsSync(join(installedPlatformDir, requiredFile))) {
        throw new Error(
          `Installed tarball for ${hostTarget.packageName} is missing ${requiredFile}`,
        );
      }
    }
  }
  const resolvedWasmManifest = coreRequire.resolve(`${WASM_PACKAGE_NAME}/package.json`);
  const installedWasmDir = dirname(resolvedWasmManifest);
  for (const requiredFile of [
    'LICENSE',
    'README.md',
    'dist/index.js',
    'dist/index.d.ts',
    'dist/wasi-worker.js',
    ...(wasmStaged ? [WASM_BINARY_NAME] : []),
  ]) {
    if (!existsSync(join(installedWasmDir, requiredFile))) {
      throw new Error(`Installed tarball for ${WASM_PACKAGE_NAME} is missing ${requiredFile}`);
    }
  }

  const CONTEXT_DEPENDENT_SPECIFIERS = new Set([
    '@flamme-graphql/nuxt/runtime/plugin',
    '@flamme-graphql/content-mapper/register',
  ]);
  const isTypesOnlyExport = (entry: unknown): boolean =>
    isRecord(entry) &&
    typeof entry['types'] === 'string' &&
    entry['import'] === undefined &&
    entry['require'] === undefined &&
    entry['default'] === undefined;
  const typesOnlySpecifiers = packed.flatMap((pkg) => {
    const exportsMap = pkg.manifest.exports ?? {};
    return Object.entries(exportsMap)
      .filter(([, entry]) => isTypesOnlyExport(entry))
      .map(([subpath]) => (subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`));
  });
  const specifiers = packed.flatMap((pkg) => {
    const exportsMap = pkg.manifest.exports ?? {};
    return Object.entries(exportsMap)
      .filter(([, entry]) => !isTypesOnlyExport(entry))
      .map(([subpath]) => (subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`))
      .filter((specifier) => !CONTEXT_DEPENDENT_SPECIFIERS.has(specifier));
  });
  const runtimeExports = collectRuntimeExportNames(specifiers, consumerDir);
  for (const specifier of specifiers) {
    const names = runtimeExports[specifier];
    if (names === undefined || names.length === 0) {
      throw new Error(`Runtime import of ${specifier} exported no values`);
    }
  }
  const strictSpecifiers = specifiers.filter(
    (specifier) => !NUXT_SKIP_LIB_CHECK_SPECIFIERS.has(specifier),
  );
  const nuxtSpecifiers = specifiers.filter((specifier) =>
    NUXT_SKIP_LIB_CHECK_SPECIFIERS.has(specifier),
  );

  writeExportsCheck(consumerDir, 'exports.ts', strictSpecifiers, runtimeExports);
  if (typesOnlySpecifiers.length > 0) {
    const virtualCheck = [
      ...typesOnlySpecifiers.map(
        (specifier) => `/// <reference types=${JSON.stringify(specifier)} />`,
      ),
      "import type { FlammeRoute } from '@flamme-graphql/router/auto';",
      "import { cacheKeys, defaultKeys, scalars, snapshotScope } from 'virtual:flamme/runtime';",
      "import routes, { pages, records } from 'virtual:flamme/routes';",
      "import manifest from 'virtual:flamme/manifest';",
      'export const checkedRecords: readonly FlammeRoute[] = records;',
      'export const checkedVirtual = { cacheKeys, defaultKeys, scalars, snapshotScope, routes, pages, manifest };',
      '',
    ].join('\n');
    writeFileSync(join(consumerDir, 'virtual-client-check.ts'), virtualCheck);
  }
  writeExportsCheck(consumerDir, 'exports-nuxt.ts', nuxtSpecifiers, runtimeExports);

  const observerCheckSource = [
    "import { attachObserverPlugin, createClient, type Artifact } from '@flamme-graphql/runtime';",
    '',
    'export async function verifyTarballObservers(): Promise<string[]> {',
    '  const client = createClient({',
    '    fetch: async () => ({ data: { ping: "pong" } }),',
    '    subscribe: (_req, handlers) => {',
    '      handlers.next({ data: { ping: "pong" } });',
    '      handlers.complete();',
    '      return () => undefined;',
    '    },',
    '  });',
    '  const events: string[] = [];',
    '  const detach = attachObserverPlugin(client, {',
    '    name: "tarball-observer",',
    '    start(context) {',
    '      events.push(`${context.artifact.kind}:${context.artifact.name}`);',
    '    },',
    '  });',
    '  const pingQuery: Artifact<"query"> = {',
    '    name: "Ping",',
    '    kind: "query",',
    '    hash: "tarball-ping-query",',
    '    raw: "query Ping { ping }",',
    '    rootType: "Query",',
    '    selection: { fields: { ping: { type: "String", modifiers: "String!", keyRaw: "ping" } } },',
    '    stripVariables: [],',
    '    pluginData: {},',
    '  };',
    '  const pingMutation: Artifact<"mutation"> = {',
    '    name: "PingMut",',
    '    kind: "mutation",',
    '    hash: "tarball-ping-mut",',
    '    raw: "mutation PingMut { ping }",',
    '    rootType: "Mutation",',
    '    selection: { fields: { ping: { type: "String", modifiers: "String!", keyRaw: "ping" } } },',
    '    stripVariables: [],',
    '    pluginData: {},',
    '  };',
    '  const pingSub: Artifact<"subscription"> = {',
    '    name: "PingSub",',
    '    kind: "subscription",',
    '    hash: "tarball-ping-sub",',
    '    raw: "subscription PingSub { ping }",',
    '    rootType: "Subscription",',
    '    selection: { fields: { ping: { type: "String", modifiers: "String!", keyRaw: "ping" } } },',
    '    stripVariables: [],',
    '    pluginData: {},',
    '  };',
    '  await client.query(pingQuery);',
    '  await client.query(pingQuery);',
    '  await client.mutate(pingMutation, { variables: {} });',
    '  await new Promise<void>((resolve) => {',
    '    client.subscribe(pingSub, {}, { next: () => undefined, close: resolve });',
    '  });',
    '  detach();',
    '  client.dispose();',
    '  return events;',
    '}',
    '',
  ].join('\n');
  writeFileSync(join(consumerDir, 'observer-check.ts'), observerCheckSource);

  const smokeSource = [
    "import { buildSchema, introspectionFromSchema } from 'graphql';",
    "import { createClient, readDocument } from '@flamme-graphql/runtime';",
    "import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';",
    "import { createFlamme, isPending } from '@flamme-graphql/vue';",
    "import { useRouteQuery } from '@flamme-graphql/router';",
    "import { createFlammeRouter } from '@flamme-graphql/router/auto';",
    "import { defineConfig, hashDocument, readSchemaSourceForCompiler } from '@flamme-graphql/core';",
    "import { analyzeVueSfc } from '@flamme-graphql/core/sfc';",
    "import { createPersistedOperations } from '@flamme-graphql/core/persisted';",
    "import { flamme } from '@flamme-graphql/vite';",
    "import { cliVersion, flamme as flammeCli } from '@flamme-graphql/cli';",
    "import { flammeLayer, query } from '@flamme-graphql/effect';",
    "import { createFlammeAtoms } from '@flamme-graphql/effect/vue';",
    "import SchemaBuilder from '@pothos/core';",
    "import FlammePlugin, { extractFlammeConfig, printFlammeSchema } from '@flamme-graphql/pothos';",
    "import { flammePothosSchema } from '@flamme-graphql/pothos/vite';",
    "import { verifyTarballObservers } from './observer-check.ts';",
    '',
    'const observedEvents = await verifyTarballObservers();',
    'if (observedEvents.join(",") !== "query:Ping,query:Ping,mutation:PingMut,subscription:PingSub") {',
    '  throw new Error(`Expected observer events in plain Node ESM, got: ${observedEvents.join(",")}`);',
    '}',
    'const client = createClient({',
    '  fetch: async () => ({ data: null }),',
    '});',
    'const local = createLocalFirst({ client, adapter: memoryAdapter() });',
    'await local.restore();',
    "const cfg = defineConfig({ schemaPath: './schema.graphql', include: ['src/**/*.gql'] });",
    "const hash = hashDocument('query Ping { __typename }');",
    "const persisted = createPersistedOperations({ format: 'flamme-persisted-query-manifest', version: 1, idRule: 'sha256(raw)', compiler: '0.0.0', operations: [{ id: hash, name: 'Ping', type: 'query', body: 'query Ping { __typename }' }] });",
    "if (persisted.getPersistedOperation(hash) !== 'query Ping { __typename }') {",
    "  throw new Error('Persisted operations helper smoke assertion failed');",
    '}',
    "const sfc = analyzeVueSfc('<script setup lang=\"ts\">const x = 1;</script>', 'Test.vue');",
    "const introspection = introspectionFromSchema(buildSchema('type Query { ping: String! }'));",
    'const introspected = await readSchemaSourceForCompiler({',
    '  projectDir: process.cwd(),',
    '  schema: introspection,',
    '});',
    "if (!introspected.sdl.includes('type Query') || !introspected.sdl.includes('ping: String!')) {",
    "  throw new Error('Introspection JSON smoke assertion failed');",
    '}',
    'const pothosBuilder = new SchemaBuilder({ plugins: [FlammePlugin] });',
    'const pothosArticle = pothosBuilder.objectRef<{ readonly slug: string }>("Article");',
    'pothosBuilder.objectType(pothosArticle, { flamme: { keys: ["slug"] }, fields: (t) => ({ slug: t.exposeString("slug") }) });',
    'pothosBuilder.queryType({ fields: (t) => ({ article: t.field({ type: pothosArticle, resolve: () => ({ slug: "hello" }) }) }) });',
    'const pothosSchema = pothosBuilder.toSchema();',
    'const pothosSdl = printFlammeSchema(pothosSchema);',
    'const pothosConfig = extractFlammeConfig(pothosSchema);',
    'const pothosVitePlugin = flammePothosSchema({ schema: pothosSchema });',
    'if (!pothosSdl.includes(\'@key(fields: ["slug"])\') || pothosConfig.types.Article?.keys?.[0] !== "slug" || pothosVitePlugin.name !== "vite:flamme-pothos-schema") {',
    "  throw new Error('Pothos smoke assertion failed');",
    '}',
    'const plugins = flamme();',
    'const version = cliVersion();',
    'const flammeApp = createFlamme({ client });',
    "const layer = flammeLayer({ url: 'https://example.invalid/graphql' });",
    'const atoms = createFlammeAtoms(layer);',
    '',
    'if (!cfg.schemaPath || hash.length === 0 || sfc.scripts.length !== 1 || plugins.length !== 2) {',
    "  throw new Error('Core/Vite smoke assertions failed');",
    '}',
    'if (version.length === 0 || !flammeCli.capabilities.some((cap) => cap.id === "project.check")) {',
    "  throw new Error('CLI smoke assertion failed');",
    '}',
    'if (typeof readDocument !== "function" || typeof isPending !== "function" || typeof useRouteQuery !== "function" || typeof createFlammeRouter !== "function" || typeof query !== "function" || !flammeApp || !atoms) {',
    "  throw new Error('Runtime/Vue/Router/Effect smoke assertions failed');",
    '}',
    'await local.dispose();',
    'client.dispose();',
    "console.log('flamme tarball smoke passed');",
    '',
  ].join('\n');
  writeFileSync(join(consumerDir, 'smoke.ts'), smokeSource);

  const nuxtSmokeSource = [
    "import nuxtModule from '@flamme-graphql/nuxt';",
    'if (typeof nuxtModule !== "function") {',
    "  throw new Error('Nuxt module smoke assertion failed');",
    '}',
    "console.log('flamme nuxt tarball smoke passed');",
    '',
  ].join('\n');
  writeFileSync(join(consumerDir, 'smoke-nuxt.ts'), nuxtSmokeSource);

  writeFileSync(
    join(consumerDir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          lib: ['ES2023', 'DOM', 'DOM.Iterable'],
          module: 'nodenext',
          moduleResolution: 'nodenext',
          strict: true,
          skipLibCheck: false,
          noEmit: true,
          allowImportingTsExtensions: true,
          types: ['node'],
        },
        include: [
          'exports.ts',
          'observer-check.ts',
          'smoke.ts',
          ...(typesOnlySpecifiers.length > 0 ? ['virtual-client-check.ts'] : []),
        ],
      },
      null,
      2,
    )}\n`,
  );

  writeFileSync(
    join(consumerDir, 'tsconfig.nuxt.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          lib: ['ES2023', 'DOM', 'DOM.Iterable'],
          module: 'nodenext',
          moduleResolution: 'nodenext',
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: ['node'],
        },
        include: ['exports-nuxt.ts', 'smoke-nuxt.ts'],
      },
      null,
      2,
    )}\n`,
  );

  const vitestObserverSource = [
    "import { describe, expect, it } from 'vitest';",
    "import { verifyTarballObservers } from './observer-check.ts';",
    '',
    "describe('installed @flamme-graphql/runtime tarball observers', () => {",
    "  it('dispatches query, cache hit, mutation, and subscription observer events in Vitest', async () => {",
    '    expect(await verifyTarballObservers()).toEqual([',
    '      "query:Ping",',
    '      "query:Ping",',
    '      "mutation:PingMut",',
    '      "subscription:PingSub",',
    '    ]);',
    '  });',
    '});',
    '',
  ].join('\n');
  writeFileSync(join(consumerDir, 'vitest.config.mjs'), 'export default {};\n');
  writeFileSync(join(consumerDir, 'observer.test.ts'), vitestObserverSource);

  runBin(join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', '.'], { cwd: consumerDir });
  runBin(join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.nuxt.json'], {
    cwd: consumerDir,
  });
  run(process.execPath, ['--experimental-strip-types', 'smoke.ts'], consumerDir);
  run(process.execPath, ['--experimental-strip-types', 'smoke-nuxt.ts'], consumerDir);
  runBin(
    join(ROOT, 'node_modules', '.bin', 'vitest'),
    ['run', '--config', 'vitest.config.mjs', 'observer.test.ts'],
    { cwd: consumerDir },
  );
  runBin(join(consumerDir, 'node_modules', '.bin', 'flamme'), ['--version'], { cwd: consumerDir });

  const offlineMcpDir = join(workDir, 'mcp-offline');
  mkdirSync(offlineMcpDir, { recursive: true });
  const mcpMeta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
  const mcpRequests = [
    { jsonrpc: '2.0', id: 1, method: 'resources/list', params: { _meta: mcpMeta } },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'resources/read',
      params: { _meta: mcpMeta, uri: 'skill://flamme/SKILL.md' },
    },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'resources/read',
      params: { _meta: mcpMeta, uri: 'skill://flamme/references/agents-and-ci.md' },
    },
  ]
    .map((message) => JSON.stringify(message))
    .join('\n');
  const mcpStdout = runBin(join(consumerDir, 'node_modules', '.bin', 'flamme'), ['mcp'], {
    cwd: offlineMcpDir,
    input: `${mcpRequests}\n`,
  });
  const mcpResponses = mcpStdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line))
    .filter(isRecord);
  const byId = new Map<number, Record<string, unknown>>();
  for (const response of mcpResponses) {
    if (typeof response['id'] === 'number') {
      byId.set(response['id'], response);
    }
  }
  const listResult = byId.get(1)?.['result'];
  const listedResources =
    isRecord(listResult) && Array.isArray(listResult['resources']) ? listResult['resources'] : [];
  const listedUris = new Set(
    listedResources
      .filter(isRecord)
      .map((entry) => entry['uri'])
      .filter((uri): uri is string => typeof uri === 'string'),
  );
  if (
    !listedUris.has('skill://flamme/SKILL.md') ||
    !listedUris.has('skill://flamme/references/agents-and-ci.md')
  ) {
    throw new Error(
      `Packed flamme mcp resources/list missing expected skill URIs: ${[...listedUris].join(', ')}`,
    );
  }
  const expectedSkillMd = readFileSync(join(ROOT, 'skills', 'flamme', 'SKILL.md'), 'utf8');
  const readSkillResult = byId.get(2)?.['result'];
  const skillContents =
    isRecord(readSkillResult) && Array.isArray(readSkillResult['contents'])
      ? readSkillResult['contents']
      : [];
  const skillFirst = skillContents[0];
  const skillUri =
    isRecord(skillFirst) && typeof skillFirst['uri'] === 'string' ? skillFirst['uri'] : '';
  const skillText =
    isRecord(skillFirst) && typeof skillFirst['text'] === 'string' ? skillFirst['text'] : '';
  if (skillUri !== 'skill://flamme/SKILL.md' || skillText !== expectedSkillMd) {
    throw new Error(
      `Packed flamme mcp resources/read (id=2) returned uri=${JSON.stringify(skillUri)} or mismatched SKILL.md bytes`,
    );
  }

  const readRefResult = byId.get(3)?.['result'];
  const refContents =
    isRecord(readRefResult) && Array.isArray(readRefResult['contents'])
      ? readRefResult['contents']
      : [];
  const refFirst = refContents[0];
  const refUri = isRecord(refFirst) && typeof refFirst['uri'] === 'string' ? refFirst['uri'] : '';
  const refText =
    isRecord(refFirst) && typeof refFirst['text'] === 'string' ? refFirst['text'] : '';
  if (
    refUri !== 'skill://flamme/references/agents-and-ci.md' ||
    refText === expectedSkillMd ||
    !refText.startsWith('# For agents and CI\n') ||
    !refText.includes('flamme mcp') ||
    refText.includes(':::')
  ) {
    throw new Error(
      `Packed flamme mcp resources/read (id=3) returned invalid offline reference uri=${JSON.stringify(refUri)}`,
    );
  }

  if (hostTarget !== undefined) {
    const fixtureDir = join(consumerDir, 'fixture');
    mkdirSync(join(fixtureDir, 'src'), { recursive: true });
    writeFileSync(join(fixtureDir, 'schema.graphql'), 'type Query { ping: String! }\n');
    writeFileSync(join(fixtureDir, 'src', 'Ping.gql'), 'query Ping { ping }\n');
    writeFileSync(
      join(fixtureDir, 'flamme.config.json'),
      `${JSON.stringify({ schemaPath: './schema.graphql', include: ['src/**/*.gql'] }, null, 2)}\n`,
    );
    const cleanEnv = { ...process.env };
    delete cleanEnv['FLAMME_NATIVE_PATH'];
    run(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        [
          "import { nativeModuleBuilt, nativeModulePath } from '@flamme-graphql/core';",
          'const expected = process.argv[1];',
          'if (!nativeModuleBuilt()) throw new Error("nativeModuleBuilt() returned false for installed platform tarball");',
          'const resolved = nativeModulePath();',
          'if (!resolved.endsWith(expected)) throw new Error(`nativeModulePath() returned ${resolved}, expected *${expected}`);',
        ].join('\n'),
        hostTarget.binaryName,
      ],
      consumerDir,
      cleanEnv,
    );
    runBin(
      join(consumerDir, 'node_modules', '.bin', 'flamme'),
      ['generate', '--config', 'flamme.config.json'],
      { cwd: fixtureDir, env: cleanEnv },
    );
    if (!existsSync(join(fixtureDir, '.flamme', 'artifacts', 'Ping.ts'))) {
      throw new Error(
        'flamme generate from installed tarball did not emit .flamme/artifacts/Ping.ts',
      );
    }
  }
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
