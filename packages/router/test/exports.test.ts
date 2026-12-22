/**
 * The package's public surface: the adapter functions, the re-exported vue-router bindings and the
 * `QueryLoaderError` contract. The adapter keeps every `vue-router/experimental` import in
 * `src/loader.ts`, so the entry re-exports `DataLoaderPlugin`/`reroute` rather than making apps
 * import the experimental subpath themselves.
 */
import { describe, expect, it } from 'vitest';

import * as router from '../src/index.js';

describe('@flamme-graphql/router public surface', () => {
  it('exports exactly the adapter bindings', () => {
    expect(Object.keys(router).toSorted()).toEqual(
      [
        'DataLoaderPlugin',
        'QueryLoaderError',
        'createRouteLoaders',
        'hydrateRouteErrors',
        'installFlammeNavigation',
        'prefetch',
        'prefetchFragment',
        'prefetchOnNavigate',
        'prefetchRoute',
        'queryLoader',
        'reroute',
        'routeLoadersKey',
        'serializeRouteErrors',
        'usePendingNavigation',
        'useRouteLoaders',
        'useRouteQuery',
      ].toSorted(),
    );
    expect(typeof router.queryLoader).toBe('function');
    expect(typeof router.installFlammeNavigation).toBe('function');
    expect(typeof router.usePendingNavigation).toBe('function');
    expect(typeof router.prefetch).toBe('function');
    expect(typeof router.prefetchFragment).toBe('function');
    expect(typeof router.prefetchRoute).toBe('function');
    expect(typeof router.prefetchOnNavigate).toBe('function');
    expect(typeof router.createRouteLoaders).toBe('function');
    expect(typeof router.routeLoadersKey).toBe('function');
    expect(typeof router.useRouteLoaders).toBe('function');
    expect(typeof router.useRouteQuery).toBe('function');
    expect(typeof router.reroute).toBe('function');
    expect(typeof router.DataLoaderPlugin).toBe('function');
  });

  it('hands out one distinct injection key per call', () => {
    expect(router.routeLoadersKey()).not.toBe(router.routeLoadersKey());
  });

  it('QueryLoaderError carries the errors, the first message and the cause', () => {
    const cause = new Error('transport');
    const error = new router.QueryLoaderError([{ message: 'no species' }], { cause });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('QueryLoaderError');
    expect(error.message).toBe('no species');
    expect(error.errors).toEqual([{ message: 'no species' }]);
    expect(Object.isFrozen(error.errors)).toBe(true);
    expect(error.cause).toBe(cause);
  });

  it('QueryLoaderError has a fallback message for an empty error list', () => {
    expect(new router.QueryLoaderError([]).message).toBe('The query failed.');
  });
});
