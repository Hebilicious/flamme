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
 * Only the import is substituted, and it is substituted in `src/auto-shim.ts`, the one module whose
 * job that import is. A mock of the `$flamme/auto-routes` specifier itself cannot intercept, because
 * the specifier resolves to nothing outside a Flamme build and the mocked module would never load.
 * `isMissingShimError`, which draws the line between the two cases, stays the router's own code.
 */
import { createMemoryHistory } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FlammeRouter, FlammeRouterOptions } from '../src/auto.js';
import type { FlammeRoute } from '../src/define.js';
import { FakeClient } from './fake-client.js';

/** What the substituted shim import does next: nothing, or one of the failures below. */
const shim = vi.hoisted(() => ({
  failure: undefined as unknown,
}));

vi.mock('../src/auto-shim.js', () => ({
  // the specifier the router matches a resolution failure against, spelled out here so these tests
  // hand `isMissingShimError` exactly the text a bundler's error carries
  GENERATED_SHIM_ID: '$flamme/auto-routes',
  importGeneratedShim: (): Promise<void> =>
    shim.failure === undefined ? Promise.resolve() : Promise.reject(shim.failure),
}));

/** The error Node and the dev server raise for a specifier nothing resolves. */
function missingModule(): Error {
  return Object.assign(new Error("Cannot find module '$flamme/auto-routes'"), {
    code: 'ERR_MODULE_NOT_FOUND',
  });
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
 * a test that installs one would otherwise leak it into the next.
 */
async function routerFactory(): Promise<(options: FlammeRouterOptions) => Promise<FlammeRouter>> {
  vi.resetModules();
  const { createFlammeRouter } = await import('../src/auto.js');
  return createFlammeRouter;
}

describe('createFlammeRouter and the generated shim', () => {
  afterEach(() => {
    shim.failure = undefined;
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
