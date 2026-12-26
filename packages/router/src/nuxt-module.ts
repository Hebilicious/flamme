/**
 * The generated page modules of a Nuxt pages tree (`routing.convention: 'nuxt'`).
 *
 * Nuxt owns the route table, so nothing here is a route record. Each page that has a query gets a
 * module under `<runtimeDir>/pages/` that builds the page's loaders with `defineFlammePage` and
 * exports them, and the Vite plugin adds those exports to the page component's `<script>` block,
 * which is where vue-router's `DataLoaderPlugin` collects a lazy page's loaders:
 *
 * ```ts
 * // .flamme/pages/quotes__id_.ts
 * export const flammePage = defineFlammePage({
 *   key: 'quotes/[id].vue',
 *   loaders: [{ load: (client) => createPageLoader(client, DocQuote, [{ variable: 'id', param: 'id', coercion: 'int' }]) }],
 * })
 * export const useFlammePage = flammePage.guards[0]
 * export function usePageQuery(options) { ... }
 * ```
 * ```vue
 * <!-- app/pages/quotes/[id].vue, as the bundler sees it -->
 * <script lang="ts">
 * import { useFlammePage } from '$flamme/pages/quotes__id_'
 * export { useFlammePage }
 * </script>
 * ```
 *
 * The page registry (`<runtimeDir>/routes.ts`) imports every page module, registers the pages by key
 * so a route record can name its page before its component has loaded, and fills the
 * `FlammeGeneratedRoutes` type registry `usePageQuery()` is typed against.
 */

import { relative } from 'node:path';

import { toPosix } from '@flamme-graphql/core';

import {
  composedRecordsOf,
  type ComposedRecord,
  type RouteComposition,
} from './compose-documents.js';
import {
  artifactBinding,
  composedLoaderExpression,
  composedLoaderSource,
  loaderSource,
  objectKey,
  quote,
  uniqueRecordName,
  type EmittedRoutes,
  type RecordModule,
} from './routes-module.js';
import type { PlannedRoute, RoutePlan } from './routes-plan.js';

/** The directory the page modules live in, relative to `runtimeDir`. */
export const PAGES_DIRECTORY = 'pages';

/** The name the first loader a page exports is bound to; the next ones are numbered. */
export const PAGE_LOADER_EXPORT = 'useFlammePage';

/** The names of the loaders one page exports, one per guard. */
function exportNames(count: number): readonly string[] {
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? PAGE_LOADER_EXPORT : `${PAGE_LOADER_EXPORT}${String(index + 1)}`,
  );
}

/** The artifact module a page module imports, relative to `pages/`. */
function artifactSpecifier(name: string, client: string | undefined): string {
  return client === undefined ? `../artifacts/${name}` : `../${client}/artifacts/${name}`;
}

/** Shifts emitted lines two columns left, so a shared loader entry nests one level shallower. */
function outdent(lines: readonly string[]): readonly string[] {
  return lines.map((line) => (line.startsWith('  ') ? line.slice(2) : line));
}

/** One page module, and what the registry needs to know about it. */
interface PageModule {
  readonly route: PlannedRoute;
  readonly name: string;
  readonly source: string;
  readonly guards: number;
  /** The page's own document and its type binding, for a page that has one. */
  readonly own: { readonly document: string; readonly client: string | undefined } | undefined;
}

/** Ancestor layout loaders inherited by a Nuxt page when composition is disabled (`compose: 'document'`). */
function ancestorLayoutLoaders(
  route: PlannedRoute,
  byName: ReadonlyMap<string, PlannedRoute>,
): readonly PlannedRoute['loaders'][number][] {
  const inherited: PlannedRoute['loaders'][number][] = [];
  let current = route.parent === undefined ? undefined : byName.get(route.parent);
  while (current !== undefined) {
    if (current.kind === 'layout') {
      inherited.unshift(...current.loaders);
    }
    current = current.parent === undefined ? undefined : byName.get(current.parent);
  }
  return inherited;
}

/** Renders one page's module, or `undefined` for a page no loader reaches. */
function pageModule(
  route: PlannedRoute,
  name: string,
  composed: readonly ComposedRecord[],
  plan: RoutePlan,
  byName: ReadonlyMap<string, PlannedRoute>,
): PageModule | undefined {
  const own = route.loaders[0];
  const directLoaders =
    composed.length === 0
      ? [...ancestorLayoutLoaders(route, byName), ...route.loaders]
      : route.loaders;
  if (directLoaders.length === 0 && composed.length === 0) {
    return undefined;
  }
  const background = plan.loaders === 'background';
  const imports = new Map<string, string>();
  const artifactOf = (document: string, client?: string): string => {
    const local =
      client === undefined
        ? artifactBinding(document)
        : artifactBinding(`${client.charAt(0).toUpperCase()}${client.slice(1)}${document}`);
    imports.set(local, artifactSpecifier(document, client));
    return local;
  };

  const definition: string[] = [`  key: ${quote(pageKeyOf(route, plan))},`];
  if (composed.length === 0) {
    definition.push('  loaders: [');
    for (const loader of directLoaders) {
      definition.push(...outdent(loaderSource(loader, artifactOf, background)));
    }
    definition.push('  ],');
  } else {
    definition.push('  loaders: [');
    if (composed.length === 1) {
      definition.push(...outdent(composedLoaderSource(composed[0]!, artifactOf, background)));
    } else {
      definition.push('    {');
      definition.push('      load: (client) => [');
      for (const entry of composed) {
        definition.push(`        ${composedLoaderExpression(entry, artifactOf, background)},`);
      }
      definition.push('      ],');
      definition.push('    },');
    }
    definition.push('  ],');
    if (route.loaders.length > 0) {
      definition.push('  unattachedLoaders: [');
      for (const loader of route.loaders) {
        definition.push(...outdent(loaderSource(loader, artifactOf, background)));
      }
      definition.push('  ],');
    }
    definition.push(
      `  composedChain: [${composed
        .flatMap((entry) => entry.chain)
        .map((document) => quote(document))
        .join(', ')}],`,
    );
  }
  const guards = composed.length === 0 ? directLoaders.length : composed.length;
  const names = exportNames(guards);
  const ownBinding = own === undefined ? undefined : artifactOf(own.document, own.client);
  const usesComposed = composed.length > 0;
  const usesPage = directLoaders.length > 0;
  const component = toPosix(relative(plan.projectDir, route.component));

  const lines = [
    '/**',
    ` * The loaders of the Nuxt page ${quote(component)}. The page component exports them from its`,
    " * `<script>` block (the Flamme Vite plugin adds the export), which is where vue-router's",
    ' * `DataLoaderPlugin` collects them. Edit the page and the document beside it instead.',
    ' */',
    '',
    'import {',
    ...(usesComposed ? ['  createComposedPageLoader,'] : []),
    ...(usesPage ? ['  createPageLoader,'] : []),
    '  defineFlammePage,',
    ...(ownBinding === undefined
      ? []
      : [
          '  usePageQuery as usePagesQuery,',
          '  type PageData,',
          '  type RouteQueryHandle,',
          '  type UseRouteQueryOptions,',
        ]),
    "} from '@flamme-graphql/router/auto'",
    ...[...imports]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([local, specifier]) => `import ${local} from ${quote(specifier)}`),
    '',
    '/** The page, with the loaders the navigation runs and the read its component renders. */',
    'export const flammePage = defineFlammePage({',
    ...definition,
    '})',
    '',
    ...names.flatMap((exported, index) => [
      `/** A loader of this page, for \`DataLoaderPlugin\` (and for \`useRouteQuery(${exported})\`). */`,
      `export const ${exported} = flammePage.guards[${String(index)}]`,
      '',
    ]),
  ];
  if (ownBinding !== undefined) {
    lines.push(
      `/** The data this page's own document produces. */`,
      `export type PageQueryData = PageData<typeof ${ownBinding}>`,
      '',
      "/** `usePageQuery()` typed to this page's own document. */",
      'export function usePageQuery(options?: UseRouteQueryOptions): RouteQueryHandle<PageQueryData> {',
      `  return usePagesQuery(${ownBinding}, options)`,
      '}',
      '',
    );
  }
  return {
    route,
    name,
    source: lines.join('\n'),
    guards,
    own: own === undefined ? undefined : { document: own.document, client: own.client },
  };
}

/**
 * The key of one page: its component file relative to the pages directory (`quotes/[id].vue`).
 *
 * `@flamme-graphql/nuxt` stamps the same key on the record Nuxt generates for the page (`meta.flammePage`),
 * which is how a navigation finds the page's loaders before its component has loaded.
 */
export function pageKeyOf(route: PlannedRoute, plan: RoutePlan): string {
  const pagesDir = plan.pagesDir === '' ? plan.projectDir : `${plan.projectDir}/${plan.pagesDir}`;
  return toPosix(relative(pagesDir, route.component));
}

/** Renders the page modules and the page registry of a Nuxt plan. */
export function emitNuxtPagesModule(
  plan: RoutePlan,
  composition?: RouteComposition,
): EmittedRoutes {
  const byName = new Map(plan.routes.map((route) => [route.name, route]));
  const used = new Set<string>();
  const modules: PageModule[] = [];
  for (const route of plan.routes) {
    if (route.kind === 'layout') {
      continue;
    }
    const composed = composition === undefined ? [] : composedRecordsOf(composition, route.name);
    const name = uniqueRecordName(
      route.name.replace(/\.(?:vue|tsx|ts|jsx|js|mjs|mts)$/u, ''),
      used,
    );
    const module = pageModule(route, name, composed, plan, byName);
    if (module !== undefined) {
      modules.push(module);
    }
  }

  const files = new Map<string, string>();
  const records = new Map<string, RecordModule>();
  for (const module of modules) {
    const file = `${PAGES_DIRECTORY}/${module.name}.ts`;
    files.set(file, module.source);
    records.set(module.route.component, {
      specifier: `$flamme/${PAGES_DIRECTORY}/${module.name}`,
      file,
      document: module.own?.document ?? module.route.loaders[0]?.document ?? '',
      exports: exportNames(module.guards),
    });
  }

  const typed = modules.flatMap((module) =>
    module.own === undefined ? [] : [{ module, own: module.own }],
  );
  const artifacts = new Map<string, string>();
  const typeImports = new Map<string, string>();
  for (const { own } of typed) {
    const local =
      own.client === undefined
        ? artifactBinding(own.document)
        : artifactBinding(
            `${own.client.charAt(0).toUpperCase()}${own.client.slice(1)}${own.document}`,
          );
    artifacts.set(own.client === undefined ? own.document : `${own.client}/${own.document}`, local);
    typeImports.set(
      local,
      own.client === undefined
        ? `./artifacts/${own.document}`
        : `./${own.client}/artifacts/${own.document}`,
    );
  }
  const bindingOf = (own: {
    readonly document: string;
    readonly client: string | undefined;
  }): string =>
    artifacts.get(own.client === undefined ? own.document : `${own.client}/${own.document}`) ??
    'never';

  const code = [
    '/**',
    ` * The Flamme pages of the Nuxt pages directory ${quote(plan.pagesDir)}: every page that has a`,
    ' * query, registered by key so a route record can name its page before its component loads.',
    ' */',
    '',
    "import { registerFlammePages, type FlammePage, type PageData } from '@flamme-graphql/router/auto'",
    ...modules.map(
      (module, index) =>
        `import { flammePage as page${String(index)} } from './${PAGES_DIRECTORY}/${module.name}'`,
    ),
    ...[...typeImports]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([local, specifier]) => `import type ${local} from ${quote(specifier)}`),
    '',
    '/** Every Flamme page, in the order the pages directory sorts them. */',
    `export const flammePages: readonly FlammePage[] = [${modules.map((_, index) => `page${String(index)}`).join(', ')}]`,
    '',
    'registerFlammePages(flammePages)',
    '',
    '/** What the generator knew about each page: its file, its path and the documents it loads. */',
    'export const pages = {',
    ...modules.map(({ route }) => {
      const documents = route.loaders.map((loader) => quote(loader.document));
      return `  ${objectKey(pageKeyOf(route, plan))}: { path: ${quote(route.path)}, documents: [${documents.join(', ')}] },`;
    }),
    '} as const',
    '',
    "declare module '@flamme-graphql/router/auto' {",
    '  /** The pages this app declares, keyed by page file: what `usePageQuery()` is typed against. */',
    '  interface FlammeGeneratedRoutes {',
    ...typed.map(
      ({ module, own }) =>
        `    readonly ${objectKey(pageKeyOf(module.route, plan))}: PageData<typeof ${bindingOf(own)}>`,
    ),
    '  }',
    '}',
    '',
  ].join('\n');

  return {
    code,
    artifacts,
    components: new Map(),
    files,
    records,
  };
}
