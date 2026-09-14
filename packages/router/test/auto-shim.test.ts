/**
 * The `$flamme/auto-routes` shim: absent is the opt-out, broken is a failure.
 *
 * `createFlammeRouter()` reads the generated route table by importing the shim. Two ways that
 * import can end without a table, and they must not be treated alike:
 *
 *   - the module does not exist, which is what a project with no `src/pages` has: with hand-written
 *     records to install, that is the documented opt-out and the base is empty (`FLM4011` without
 *     them, because there is then nothing to install at all);
 *   - the module exists and throws while it evaluates. The app *does* have a generated tree, and
 *     swallowing that error silently drops every generated route, so it is reported (`FLM4011`)
 *     with the original error as its cause.
 *
 * The import is substituted through `setGeneratedShimImporter`, the seam `src/auto-shim.ts` leaves
 * for this suite. The production importer is a literal dynamic import, which is what lets a bundler
 * resolve the specifier through the Flamme Vite plugin; this test process has no Flamme plugin and
 * no `$flamme` alias, so the literal is only ever a rejection here, and every spelling a runtime
 * rejects it with is raised explicitly instead. A mock of the `$flamme/auto-routes` specifier itself
 * could not intercept: the specifier resolves to nothing outside a Flamme build, so the mocked
 * module would never load. `isMissingShimError`, which draws the line between the two cases, stays
 * the router's own code.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createMemoryHistory } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FlammeRouter, FlammeRouterOptions } from '../src/auto.js';
import { GENERATED_SHIM_ID } from '../src/auto-shim.js';
import type { FlammeRoute } from '../src/define.js';
import { FakeClient } from './fake-client.js';

/** What the substituted shim import does next: nothing, or one of the failures below. */
const shim = vi.hoisted(() => ({
  failure: undefined as unknown,
}));

/** The error Node and the dev server raise for a specifier nothing resolves. */
function missingModule(): Error {
  return Object.assign(new Error("Cannot find module '$flamme/auto-routes'"), {
    code: 'ERR_MODULE_NOT_FOUND',
  });
}

/**
 * The three spellings a browser's own module loader rejects a bare specifier with, one per engine.
 *
 * A production chunk that still carried the specifier (the plugin did not resolve it) hands the
 * browser a bare specifier, and each engine words that failure differently: Chromium and WebKit name
 * the specifier, Firefox does not.
 */
function browserFailures(): readonly { readonly engine: string; readonly failure: TypeError }[] {
  return [
    {
      engine: 'Chromium',
      failure: new TypeError(
        "Failed to resolve module specifier '$flamme/auto-routes?import'. Relative references must " +
          'start with either "/", "./", or "../".',
      ),
    },
    {
      engine: 'Firefox',
      failure: new TypeError('invalid module specifier'),
    },
    {
      engine: 'WebKit',
      failure: new TypeError(
        "Module specifier, '$flamme/auto-routes?import' is not a valid absolute URL.",
      ),
    },
  ];
}

/** Narrows a caught rejection without an assertion, failing the test when it is not an `Error`. */
function errorOf(value: unknown): Error {
  if (!(value instanceof Error)) {
    throw new Error(`expected an Error, received ${String(value)}`);
  }
  return value;
}

/** One hand-written record: the shape a project with no `src/pages` installs. */
const legacy: FlammeRoute = {
  name: 'legacy',
  path: '/legacy',
  component: { render: () => null },
  meta: { flamme: 'page' },
};

/**
 * A fresh `@flamme/router/auto` for one test: the module caches the shim's table in module state, so
 * a test that installs one would otherwise leak it into the next. The replacement importer is
 * installed on the same fresh `src/auto-shim.ts` instance the router reads, which is why the reset
 * comes first.
 */
async function routerFactory(): Promise<(options: FlammeRouterOptions) => Promise<FlammeRouter>> {
  vi.resetModules();
  const shimModule = await import('../src/auto-shim.js');
  shimModule.setGeneratedShimImporter(() =>
    shim.failure === undefined ? Promise.resolve() : Promise.reject(shim.failure),
  );
  const { createFlammeRouter } = await import('../src/auto.js');
  return createFlammeRouter;
}

describe('createFlammeRouter and the generated shim', () => {
  afterEach(() => {
    shim.failure = undefined;
  });

  it('writes the shim specifier as a literal dynamic import a bundler can resolve', async () => {
    // The seam is the importer, not the specifier: the production import has to be a literal for the
    // Flamme Vite plugin's `resolveId` to see it. Held in a variable instead, the emitted chunk
    // contains `import(theVariable)`, the plugin never answers the specifier, and the browser
    // rejects the bare specifier at runtime. The literal also has to be the specifier
    // `isMissingShimError` matches a resolution failure against, so it is compared to the constant
    // rather than spelled out twice.
    const source = await readFile(
      fileURLToPath(new URL('../src/auto-shim-import.ts', import.meta.url)),
      'utf8',
    );

    expect(source).toContain(`import('${GENERATED_SHIM_ID}')`);
    // the variable form is what put `import(Vm)` in the chunk; it must not come back
    expect(source).not.toContain('import(/* @vite-ignore */ GENERATED_SHIM_ID)');
  });

  it('rejects the default import with a missing module this process cannot resolve', async () => {
    // The real importer, not a substituted one: this process has no Flamme plugin and no `$flamme`
    // alias, so the literal is exactly the runtime rejection `isMissingShimError` has to classify as
    // the opt-out. No `setGeneratedShimImporter` call in this test.
    vi.resetModules();
    const shimModule = await import('../src/auto-shim.js');

    await expect(shimModule.importGeneratedShim()).rejects.toMatchObject({
      code: 'ERR_MODULE_NOT_FOUND',
    });
  });

  it('treats a shim that cannot be resolved as the opt-out when hand-written records exist', async () => {
    shim.failure = missingModule();
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();
    const created = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      handwritten: [legacy],
    });

    // the base is empty rather than an error, and the hand-written table is the whole table
    expect(created.routes.map((route) => route.name)).toEqual(['legacy']);
    await created.router.push('/legacy');
    await created.router.isReady();
    expect(created.router.currentRoute.value.name).toBe('legacy');
    client.dispose();
  });

  it('rejects when the shim exists and throws while evaluating (FLM4011)', async () => {
    shim.failure = new Error('the generated routes module has a syntax error');
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();
    const error = errorOf(
      await createFlammeRouter({
        client,
        history: createMemoryHistory(),
        handwritten: [legacy],
      }).then(
        () => undefined,
        (reason: unknown) => reason,
      ),
    );

    // the failure is reported, not swallowed: every generated route would otherwise disappear
    expect(error.message).toMatch(/FLM4011/u);
    expect(error.message).toMatch(/failed to evaluate/u);
    // and the real error stays reachable, so the broken generated tree is what gets fixed
    expect(error.cause).toBe(shim.failure);
    client.dispose();
  });

  it('rejects an evaluating shim without hand-written records too (FLM4011)', async () => {
    shim.failure = new Error('the generated routes module has a syntax error');
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(createFlammeRouter({ client, history: createMemoryHistory() })).rejects.toThrow(
      /failed to evaluate/u,
    );
    client.dispose();
  });

  it('treats a bundler resolution failure that carries no code as the opt-out too', async () => {
    // the dev server's and Rollup's spelling: no `code`, a message that names the specifier
    shim.failure = new Error(
      'Failed to load url $flamme/auto-routes (resolved id: $flamme/auto-routes) in ' +
        '/app/src/main.ts. Does the file exist?',
    );
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();
    const created = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      handwritten: [legacy],
    });

    expect(created.routes.map((route) => route.name)).toEqual(['legacy']);
    client.dispose();
  });

  for (const { engine, failure } of browserFailures()) {
    it(`treats the ${engine} bare-specifier rejection as the opt-out`, async () => {
      // the browser never resolved the specifier, so there is no generated tree to lose: the same
      // case as `ERR_MODULE_NOT_FOUND`, worded by the module loader instead of Node
      shim.failure = failure;
      const createFlammeRouter = await routerFactory();
      const client = new FakeClient();
      const created = await createFlammeRouter({
        client,
        history: createMemoryHistory(),
        handwritten: [legacy],
      });

      expect(created.routes.map((route) => route.name)).toEqual(['legacy']);
      client.dispose();
    });
  }

  it('does not read an evaluation failure that merely names the shim', async () => {
    // the message mentions the specifier, so only the "could not be found or resolved" spelling may
    // count as a missing module
    shim.failure = new Error('$flamme/auto-routes threw while evaluating the generated table');
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(
      createFlammeRouter({ client, history: createMemoryHistory(), handwritten: [legacy] }),
    ).rejects.toThrow(/failed to evaluate/u);
    client.dispose();
  });

  it('does not read a TypeError that merely mentions the Firefox spelling', async () => {
    // Firefox's rejection is the bare phrase, so only the bare phrase may match: an evaluation
    // failure that talks about module specifiers is still a broken generated tree
    shim.failure = new TypeError(
      'the generated tree mixes invalid module specifier syntax into its imports',
    );
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(
      createFlammeRouter({ client, history: createMemoryHistory(), handwritten: [legacy] }),
    ).rejects.toThrow(/failed to evaluate/u);
    client.dispose();
  });

  it('rejects a shim that fails with a value that is not an Error', async () => {
    shim.failure = 'the generated routes module exploded';
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(
      createFlammeRouter({ client, history: createMemoryHistory(), handwritten: [legacy] }),
    ).rejects.toThrow(/FLM4011/u);
    client.dispose();
  });

  it('still reports a missing shim when there is nothing to install (FLM4011)', async () => {
    shim.failure = missingModule();
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(createFlammeRouter({ client, history: createMemoryHistory() })).rejects.toThrow(
      /No generated routes were found \(FLM4011\)/u,
    );
    client.dispose();
  });

  it('still reports a shim that loads without installing a table (FLM4011)', async () => {
    // the substituted import resolves and never calls `setGeneratedRoutes`, an empty generated tree
    shim.failure = undefined;
    const createFlammeRouter = await routerFactory();
    const client = new FakeClient();

    await expect(
      createFlammeRouter({ client, history: createMemoryHistory(), handwritten: [legacy] }),
    ).rejects.toThrow(/shim loaded without a route table \(FLM4011\)/u);
    client.dispose();
  });
});
