/**
 * The generated root of a multi-client tree (`spec/spec.md` §4.10).
 *
 * Each client's own tree is a complete single-schema tree (artifacts, types, manifest, persisted
 * manifest, schema) written under `<runtimeDir>/<client>`, so `$flamme/shop` is the bench the
 * single-schema barrel has always been. What cannot be per client is synthesized here:
 *
 * - `clients.ts`, the generated client names the runtime record is typed against;
 * - `index.ts`, the root barrel that exports only those names, so `$flamme` can never hand a
 *   document to the wrong schema;
 * - `tsconfig.json`, one program that includes every client tree (the per-client files the compiler
 *   emits would resolve their `../src` includes against the client directory);
 * - `ambient.d.ts`, the `.gql` module declarations, with the one ambiguity the ambient mechanism
 *   cannot express reported instead of silently resolved;
 * - `manifest.json`, the aggregate the Vite plugin's no-codegen path reads.
 */

import { createDiagnostic, type Diagnostic } from './diagnostics.js';
import { clientsOf, type ResolvedConfig } from './config.js';
import { GENERATED_BANNER, COMPILER_VERSION, RUNTIME_VERSION } from './generated.js';
import { compareNames } from './naming.js';

/** Escapes a module specifier for a single-quoted TypeScript string literal. */
function escapeSingleQuoted(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

/**
 * `clients.ts`: the client names, as a value and as a type.
 *
 * The runtime takes `Record<ClientName, …>`, so a client the build declares and the runtime forgets
 * (or the reverse) is a type error rather than a request against the wrong endpoint.
 */
export function emitClientsModule(config: ResolvedConfig): string {
  const names = clientsOf(config).map((client) => client.name);
  const literals = names.map((name) => `  '${name}',`).join('\n');
  return [
    GENERATED_BANNER,
    '//',
    '// The GraphQL clients this project declares. One document belongs to exactly one of them,',
    '// and the runtime record is typed against these names: forgetting a client in',
    '// `createFlamme({ clients })` is a type error, not a request against the wrong endpoint.',
    '',
    '/** Every client name, in declaration order. */',
    `export const clients = [\n${literals}\n] as const`,
    '',
    '/** The union of the generated client names. */',
    'export type ClientName = (typeof clients)[number]',
    '',
  ].join('\n');
}

/**
 * The root barrel: the client names, and nothing that carries a document.
 *
 * A component imports its document from `$flamme/<client>`, which is what keeps the artifact and the
 * schema it was validated against together. `$flamme` deliberately exports no `graphql()` and no
 * artifact: a root barrel over every client's documents would let a shop document be read through
 * the CMS client.
 */
export function emitRootIndex(): string {
  return [GENERATED_BANNER, '', "export * from './clients'", ''].join('\n');
}

/**
 * The one `tsconfig.json` of a multi-client tree.
 *
 * It is the single-schema file with the client directories added to `include`, because a per-client
 * copy would resolve `../src/**` against `<runtimeDir>/<client>` and typecheck the wrong program.
 */
export function emitRootTsconfig(config: ResolvedConfig): string {
  const names = clientsOf(config).map((client) => client.name);
  const include = [
    'ambient.d.ts',
    'clients.ts',
    'index.ts',
    'routes.ts',
    'auto-routes.ts',
    'records.ts',
    'records/**/*.ts',
    ...names.map((name) => `${name}/**/*.ts`),
    '../src/**/*.ts',
    '../src/**/*.vue',
    '../test/**/*.ts',
    '../vite.config.ts',
  ];
  return `${JSON.stringify(
    {
      compilerOptions: {
        paths: {
          $flamme: ['./index.ts'],
          '$flamme/*': ['./*'],
        },
        rootDirs: ['..', '.'],
        target: 'ES2023',
        lib: ['ES2023'],
        module: 'ESNext',
        moduleResolution: 'bundler',
        moduleDetection: 'force',
        resolveJsonModule: true,
        types: [],
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        noImplicitOverride: true,
        noImplicitReturns: true,
        noFallthroughCasesInSwitch: true,
        noUnusedLocals: true,
        noUnusedParameters: true,
        useUnknownInCatchVariables: true,
        verbatimModuleSyntax: true,
        isolatedModules: true,
        noEmit: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
      },
      include,
    },
    null,
    2,
  )}\n`;
}

/** One client's contribution to the merged declarations. */
export interface ClientAmbientDeclaration {
  /** The client the document belongs to. */
  readonly client: string;
  /** The document's artifact name. */
  readonly name: string;
  /** The actual source file basename (for example `pendingInvites.graphql`). */
  readonly filename: string;
  /** The client-relative artifact module (`/artifacts/Info`). */
  readonly modulePath: string;
  /** The document's artifact kind (defaults to operation when omitted). */
  readonly kind?: 'query' | 'mutation' | 'subscription' | 'fragment';
  /** True when a fragment artifact exports a `$input` type (fragment arguments). */
  readonly hasInput?: boolean;
  /** The `.gql` import that resolves to this document, when one exists. */
  readonly imported: boolean;
}

/** One non-content-mapped fragment registered in the global `FlammeFragmentRegistry`. */
export interface ClientFragmentRegistryDeclaration {
  /** The client the fragment belongs to. */
  readonly client: string;
  /** The fragment's artifact name. */
  readonly name: string;
  /** The fragment's GraphQL owner type (`on <Owner>`). */
  readonly owner: string;
  /** The root-relative artifact module (`./<client>/artifacts/<Name>`). */
  readonly modulePath: string;
  /** True when `$data` can be used directly as the `inlined` registry view. */
  readonly inlineData: boolean;
}

/** The merged `ambient.d.ts` plus the diagnostics its ambiguities produced. */
export interface MergedAmbient {
  readonly contents: string;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Merges every client's `.gql` module declarations into one file.
 *
 * The ambient mechanism matches a module **specifier** (`./Info.gql`), not the file it resolves to,
 * so two clients that both expose a document file with the same basename cannot both be expressed
 * in one program (`TS2300`). Two things are true about such a pair, and the run decides which it is:
 *
 * - a `.gql` import in one of the clients actually resolves to it (the status quo cannot say which
 *   artifact the import means), so the run fails with `FLM2008` and names both files;
 * - nothing imports it (the project reaches its documents through `graphql()` and the client
 *   barrel), so the declaration is emitted for the first client and no error is reported: the
 *   ambiguity has no reader whose meaning could change.
 */
/** Shortest unique trailing POSIX path suffix, or `undefined` when a path is a strict suffix of another. */
function shortestUniqueSuffixes(paths: readonly string[]): readonly (string | undefined)[] {
  const segments = paths.map((path) => path.split('/'));
  return segments.map((segs, index) => {
    for (let len = 1; len <= segs.length; len += 1) {
      const tail = segs.slice(segs.length - len);
      const unique = segments.every(
        (other, otherIndex) =>
          otherIndex === index ||
          other.length < len ||
          !tail.every((part, offset) => other[other.length - len + offset] === part),
      );
      if (unique) {
        return tail.join('/');
      }
    }
    return undefined;
  });
}

export function mergeAmbient(
  declarations: readonly ClientAmbientDeclaration[],
  fragmentRegistries: readonly ClientFragmentRegistryDeclaration[] = [],
): MergedAmbient {
  const byBasename = new Map<string, ClientAmbientDeclaration[]>();
  for (const declaration of declarations) {
    const basename = declaration.filename.split('/').at(-1) ?? declaration.filename;
    const list = byBasename.get(basename) ?? [];
    list.push(declaration);
    byBasename.set(basename, list);
  }
  const diagnostics: Diagnostic[] = [];
  const emitted: ClientAmbientDeclaration[] = [];
  for (const [basename, entries] of byBasename) {
    const clients = [...new Set(entries.map((entry) => entry.client))];
    const chosen = entries[0]!;
    if (clients.length > 1) {
      const imported = entries.filter((entry) => entry.imported);
      if (imported.length > 0) {
        diagnostics.push(
          createDiagnostic({
            code: 'FLM2008',
            severity: 'error',
            message:
              `Clients ${clients.map((name) => `"${name}"`).join(' and ')} both expose a document ` +
              `file named "${basename}", and a ".gql" import cannot say which one it means. ` +
              'Rename one of the files, or import the artifact from its client barrel ' +
              `(\`import { ${chosen.name} } from '$flamme/${chosen.client}'\`) instead of the document path.`,
            hint: 'the ambient declaration matches the import specifier, not the file it resolves to',
            location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
          }),
        );
      }
      emitted.push(...entries.filter((entry) => entry.client === chosen.client));
    } else {
      emitted.push(...entries);
    }
  }
  const byFile = new Map<string, ClientAmbientDeclaration[]>();
  for (const entry of emitted) {
    const key = `${entry.client}\0${entry.filename}`;
    const group = byFile.get(key) ?? [];
    if (!group.some((existing) => existing.name === entry.name)) {
      group.push(entry);
    }
    byFile.set(key, group);
  }
  const fileGroups = [...byFile.values()];
  const suffixes = shortestUniqueSuffixes(fileGroups.map((group) => group[0]!.filename));
  const lines: string[] = [GENERATED_BANNER, ''];
  for (let index = 0; index < fileGroups.length; index += 1) {
    const suffix = suffixes[index];
    if (suffix === undefined) {
      continue;
    }
    const group = fileGroups[index]!.toSorted((a, b) => compareNames(a.name, b.name));
    lines.push(`declare module '${escapeSingleQuoted(`*/${suffix}`)}' {`);
    if (group.length === 1) {
      const chosen = group[0]!;
      lines.push(`\tconst document: typeof import('${chosen.modulePath}')['default']`);
      lines.push(`\texport { document as ${chosen.name} }`);
      lines.push('\texport default document');
    } else {
      for (const item of group) {
        lines.push(`\tconst ${item.name}: typeof import('${item.modulePath}')['default']`);
      }
      lines.push(`\texport { ${group.map((item) => item.name).join(', ')} }`);
      const operations = group.filter((item) => item.kind !== 'fragment');
      if (operations.length === 1) {
        lines.push(`\texport default ${operations[0]!.name}`);
      }
    }
    for (const item of group) {
      if (item.kind === 'fragment') {
        lines.push(
          `\texport type ${item.name}$data = import('${item.modulePath}').${item.name}$data`,
        );
        lines.push(
          `\texport type ${item.name}$key = import('${item.modulePath}').${item.name}$key`,
        );
        if (item.hasInput === true) {
          lines.push(
            `\texport type ${item.name}$input = import('${item.modulePath}').${item.name}$input`,
          );
        }
      } else {
        lines.push(
          `\texport type ${item.name}$result = import('${item.modulePath}').${item.name}$result`,
        );
        lines.push(
          `\texport type ${item.name}$input = import('${item.modulePath}').${item.name}$input`,
        );
      }
    }
    lines.push('}');
    lines.push('');
  }
  const sortedFragments = [...fragmentRegistries].toSorted((a, b) =>
    a.client === b.client ? compareNames(a.name, b.name) : compareNames(a.client, b.client),
  );
  if (sortedFragments.length > 0) {
    lines.push('interface FlammeFragmentRegistry {');
    for (const entry of sortedFragments) {
      const entryKey = JSON.stringify(`${entry.client}:${entry.name}`);
      const owner = JSON.stringify(entry.owner);
      const moduleSpecifier = escapeSingleQuoted(entry.modulePath);
      lines.push(`\treadonly ${entryKey}: {`);
      lines.push(`\t\treadonly owner: ${owner};`);
      lines.push(`\t\treadonly key: import('${moduleSpecifier}').${entry.name}$key;`);
      lines.push(
        `\t\treadonly spreads: import('${moduleSpecifier}').${entry.name}$key[' $fragments'];`,
      );
      lines.push(
        `\t\treadonly nestedSpreads: Omit<import('${moduleSpecifier}').${entry.name}$key[' $fragments'], ${JSON.stringify(entry.name)}>;`,
      );
      if (entry.inlineData) {
        lines.push(`\t\treadonly inlined: import('${moduleSpecifier}').${entry.name}$data;`);
      }
      lines.push(`\t\treadonly unmasked: import('${moduleSpecifier}').${entry.name}$unmasked;`);
      lines.push('\t};');
    }
    lines.push('}');
    lines.push('');
  }
  return { contents: lines.join('\n'), diagnostics };
}

/** One artifact of one client, as the aggregate manifest reports it. */
export interface AggregateManifestDocument {
  readonly client: string;
  readonly name: string;
  readonly kind: string;
  readonly hash: string;
  readonly file: string;
  readonly sources: readonly string[];
}

/**
 * The root `manifest.json`: every client's documents, each with the client that compiled it and the
 * client-qualified path of its module.
 *
 * The readers are the Vite plugin's no-codegen path and tooling; the per-client manifests stay under
 * `<client>/manifest.json`, where their artifact paths are the ones a reader next to them resolves.
 */
export function emitAggregateManifest(
  config: ResolvedConfig,
  schemaHashes: Readonly<Record<string, string>>,
  documents: readonly AggregateManifestDocument[],
): string {
  return `${JSON.stringify(
    {
      version: 1,
      compiler: COMPILER_VERSION,
      runtime: RUNTIME_VERSION,
      clients: clientsOf(config).map((client) => ({
        name: client.name,
        schemaHash: schemaHashes[client.name] ?? '',
      })),
      documents: [...documents].toSorted((a, b) =>
        a.client === b.client
          ? a.name < b.name
            ? -1
            : a.name > b.name
              ? 1
              : 0
          : a.client < b.client
            ? -1
            : 1,
      ),
    },
    null,
    2,
  )}\n`;
}

/**
 * `<client>/bindings.ts`: the client's composables, bound to it.
 *
 * The barrel re-exports this module, so `import { Info, useQuery } from '$flamme/shop'` is the whole
 * shop surface: the artifact and the client it was validated against are imported together, and
 * `bindClient` refuses a document compiled for another client.
 */
export function emitClientBindings(name: string): string {
  return [
    GENERATED_BANNER,
    '//',
    '// The composables of this client, bound to it: an artifact imported from this barrel is read',
    '// through the cache and transport it was compiled for, with no client argument at the call site.',
    '',
    "import { bindClient } from '@flamme-graphql/vue'",
    '',
    `export const { useQuery, useFragment, useFragments, useRefetchableFragment, usePaginatedFragment, useMutation, useSubscription } =`,
    `  bindClient('${name}')`,
    '',
  ].join('\n');
}

/**
 * `vue.ts`: the generated `$flamme/vue` entry for a multi-client project (always normalized).
 */
export function emitRootVueEntry(): string {
  return [
    GENERATED_BANNER,
    '',
    'export {',
    '  FlammePlugin,',
    '  createFlamme,',
    '  useFlamme,',
    '  useMutation,',
    '  useQuery,',
    "} from '@flamme-graphql/vue'",
    'export type {',
    '  Artifact,',
    '  ArtifactData,',
    '  ArtifactInput,',
    '  CachePolicy,',
    '  Client,',
    '  DataSource,',
    '  FlammeApp,',
    '  FlammeOptions,',
    '  FlammePluginOptions,',
    '  GraphQLResponseError,',
    '  MutateArgs,',
    '  MutateOptions,',
    '  MutationHandle,',
    '  MutationOutcome,',
    '  QueryHandle,',
    '  QueryResult,',
    '  UseMutationOptions,',
    '  UseQueryOptions,',
    '  Variables,',
    "} from '@flamme-graphql/vue'",
    '',
  ].join('\n');
}

/** `true` for a file the root synthesizer owns, which a client's own tree must not contribute. */
export function rootOwnedPath(path: string): boolean {
  return path === 'tsconfig.json' || path === 'vue.ts';
}
