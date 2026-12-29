import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const TMP_ROOT = join(REPO_ROOT, '.tmp');
const VUE_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/vue/src/index.ts');
const RUNTIME_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/runtime/src/index.ts');
const LOCAL_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/local/src/index.ts');
const LOCAL_VUE_ENTRY = join(REPO_ROOT, 'packages/local/src/vue.ts');
const ROUTER_PACKAGE_ENTRY = join(REPO_ROOT, 'packages/router/src/index.ts');

const INSTRUMENTATION_IDENTIFIERS = [
  'flamme-graphql:operations',
  'Flamme Operations',
  'Filter records, layers, operations...',
  '__VUE_DEVTOOLS_GLOBAL_HOOK__',
  '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__',
  '__VUE_DEVTOOLS_HOOK_REPLAY__',
  '__VUE_DEVTOOLS_PLUGINS__',
  'setupFlammeDevtools',
  'extractDevtoolsSnapshot',
  'createDevtoolsTracker',
  'flamme.localLayer',
  'markLocalLayer',
  'observerPlugins',
  'attachObserverPlugin',
  'devSubscriptionEntries',
  'subscriptionEntriesOf',
  'storeMeta',
  'activeStoresOf',
  'liveSubscriptions',
  'subscriptionObservers',
  'observeSubscriptions',
  'notifySubscriptionObservers',
  'registerLiveSubscription',
  'devtoolsHandle',
  'activeVars',
];

const TESTING_IDENTIFIERS = [
  'createMockClient',
  'mockFragment',
  'mountWithFlamme',
  'createFlammeTestingPlugin',
  'requestLog',
  'formatRequestTraceLine',
];

const CAUSAL_IDENTIFIERS = [
  'observeRequestTrace',
  'emitRequestTrace',
  'allocateCorrelationId',
  'clientTraceListeners',
  'clientCorrelationCounters',
  'changedVariableNames',
  'changedVariables',
  'formatRequestCause',
  'safeErrorMessage',
  'batcherInFlightMeta',
  'routeCauseDetail',
  'traceOfflineDelivery',
];

const CAUSAL_REASON_LITERALS = [
  '"route-load"',
  '"route-prefetch"',
  '"offline-replay"',
  '"missing-fields"',
  '"client-defer"',
  '"cache-hit"',
  '"deduped"',
  '"poll"',
  '"reconnect"',
];

interface BundleReport {
  readonly code: string;
  readonly renderedBytesBySuffix: ReadonlyMap<string, number>;
}

const ZERO_BYTE_PROD_MODULES = [
  'packages/runtime/src/causality.ts',
  'packages/runtime/src/testing.ts',
  'packages/vue/src/devtools.ts',
  'packages/vue/src/testing.ts',
  'packages/router/src/dev.ts',
];

async function bundleApp(
  source: string,
  mode: 'production' | 'development',
  minify: boolean,
): Promise<BundleReport> {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, 'flamme-treeshake-'));
  const previousNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = mode;
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, source, 'utf8');
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      mode,
      resolve: {
        alias: [
          { find: /^@flamme-graphql\/vue$/, replacement: VUE_PACKAGE_ENTRY },
          { find: /^@flamme-graphql\/runtime$/, replacement: RUNTIME_PACKAGE_ENTRY },
          { find: /^@flamme-graphql\/local$/, replacement: LOCAL_PACKAGE_ENTRY },
          { find: /^@flamme-graphql\/local\/vue$/, replacement: LOCAL_VUE_ENTRY },
          { find: /^@flamme-graphql\/router$/, replacement: ROUTER_PACKAGE_ENTRY },
        ],
      },
      build: {
        write: false,
        minify,
        rollupOptions: {
          input: entry,
          external: ['vue', 'vue-router', 'vue-router/experimental'],
        },
      },
    });
    const output = Array.isArray(result) ? result[0] : result;
    if (output === undefined || !('output' in output)) {
      throw new Error('Vite build produced no bundle output');
    }
    const chunks = output.output.filter((chunk) => chunk.type === 'chunk');
    const renderedBytesBySuffix = new Map<string, number>();
    for (const suffix of ZERO_BYTE_PROD_MODULES) {
      let bytes = 0;
      for (const chunk of chunks) {
        for (const [id, mod] of Object.entries(chunk.modules)) {
          if (id.endsWith(suffix)) {
            bytes += mod.renderedLength;
          }
        }
      }
      renderedBytesBySuffix.set(suffix, bytes);
    }
    return {
      code: chunks.map((chunk) => chunk.code).join('\n'),
      renderedBytesBySuffix,
    };
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = previousNodeEnv;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

function appFixture(devtoolsLine: string): string {
  return [
    "import { createFlamme, useFragment, useMutation, useQuery, useSubscription } from '@flamme-graphql/vue';",
    "import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';",
    "import { prefetch, prefetchRoute, queryLoader } from '@flamme-graphql/router';",
    'function boot(q: any, f: any, m: any, s: any, ref: any, router: any) {',
    '  const flamme = createFlamme({',
    '    fetch: async () => ({ data: {} }),',
    '    subscribe: () => () => undefined,',
    '    local: createLocalFirst({ adapter: memoryAdapter(), key: "prod-tree-shake" }),',
    devtoolsLine,
    '  });',
    '  const loader = queryLoader({ client: flamme.client, artifact: q });',
    '  return { flamme, loader, prefetch: () => prefetch(flamme.client, q, {}), warm: () => prefetchRoute(flamme.client, router, "/"), q: useQuery(q), f: useFragment(f, ref), m: useMutation(m), s: useSubscription(s) };',
    '}',
    'Reflect.set(globalThis, "__flammeBoot", boot);',
  ].join('\n');
}

describe('Vue DevTools production tree-shaking', () => {
  it('eliminates 100% of DevTools, causal tracing, and dev-only instrumentation (0 bytes overhead) in production builds', async () => {
    const devReport = await bundleApp(appFixture('    devtools: true,'), 'development', false);
    const devBundle = devReport.code;
    expect(devBundle.length).toBeGreaterThan(10_000);
    expect(
      devReport.renderedBytesBySuffix.get('packages/runtime/src/causality.ts'),
    ).toBeGreaterThan(0);
    expect(devReport.renderedBytesBySuffix.get('packages/vue/src/devtools.ts')).toBeGreaterThan(0);
    expect(devReport.renderedBytesBySuffix.get('packages/router/src/dev.ts')).toBeGreaterThan(0);
    for (const identifier of INSTRUMENTATION_IDENTIFIERS) {
      expect(devBundle).toContain(identifier);
    }
    for (const identifier of CAUSAL_IDENTIFIERS) {
      expect(devBundle).toContain(identifier);
    }
    for (const literal of CAUSAL_REASON_LITERALS) {
      expect(devBundle).toContain(literal);
    }

    const unminifiedDefault = await bundleApp(appFixture(''), 'production', false);
    const unminifiedEnabled = await bundleApp(
      appFixture('    devtools: true,'),
      'production',
      false,
    );
    const unminifiedDisabled = await bundleApp(
      appFixture('    devtools: false,'),
      'production',
      false,
    );
    for (const report of [unminifiedDefault, unminifiedEnabled, unminifiedDisabled]) {
      const bundle = report.code;
      expect(bundle.length).toBeGreaterThan(10_000);
      for (const suffix of ZERO_BYTE_PROD_MODULES) {
        expect(report.renderedBytesBySuffix.get(suffix)).toBe(0);
      }
      for (const identifier of INSTRUMENTATION_IDENTIFIERS) {
        expect(bundle).not.toContain(identifier);
      }
      for (const identifier of TESTING_IDENTIFIERS) {
        expect(bundle).not.toContain(identifier);
      }
      for (const identifier of CAUSAL_IDENTIFIERS) {
        expect(bundle).not.toContain(identifier);
      }
      for (const literal of CAUSAL_REASON_LITERALS) {
        expect(bundle).not.toContain(literal);
      }
      expect(bundle).not.toContain('onRefetch(reason)');
      expect(bundle).not.toContain('triggerRefetch(void 0)');
    }
    expect(unminifiedDefault.code).not.toContain('devtools');

    const defaultBundle = await bundleApp(appFixture(''), 'production', true);
    const enabledBundle = await bundleApp(appFixture('    devtools: true,'), 'production', true);
    const disabledBundle = await bundleApp(appFixture('    devtools: false,'), 'production', true);
    for (const report of [defaultBundle, enabledBundle, disabledBundle]) {
      const bundle = report.code;
      expect(bundle.length).toBeGreaterThan(10_000);
      for (const suffix of ZERO_BYTE_PROD_MODULES) {
        expect(report.renderedBytesBySuffix.get(suffix)).toBe(0);
      }
      for (const identifier of CAUSAL_IDENTIFIERS) {
        expect(bundle).not.toContain(identifier);
      }
      for (const literal of CAUSAL_REASON_LITERALS) {
        expect(bundle).not.toContain(literal);
      }
    }
    expect(defaultBundle.code).not.toContain('devtools');

    const defaultBytes = Buffer.byteLength(defaultBundle.code, 'utf8');
    const enabledBytes = Buffer.byteLength(enabledBundle.code, 'utf8');
    const disabledBytes = Buffer.byteLength(disabledBundle.code, 'utf8');
    expect(enabledBytes).toBe(disabledBytes);
    expect(defaultBytes).toBeLessThanOrEqual(disabledBytes);
  });
});
