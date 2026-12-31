/**
 * Lazy loader for the optional `@flamme-graphql/router/codegen` peer.
 *
 * Apps that do not use filesystem routing (or do not install `@flamme-graphql/router`) can import
 * `@flamme-graphql/vite` and compile GraphQL documents without loading router codegen at startup.
 */

import type * as RouterCodegen from '@flamme-graphql/router/codegen';

/** Public shape of `@flamme-graphql/router/codegen`. */
export type RouterCodegenModule = typeof RouterCodegen;

let cached: Promise<RouterCodegenModule | undefined> | undefined;

const MISSING_ROUTER_PATTERN =
  /(?:Cannot find (?:package|module)|Failed to resolve import)\s+['"](?:[^'"]*[/\\])?@flamme-graphql[/\\]router(?:[/\\](?:dist[/\\])?codegen(?:\.[cm]?js)?)?['"]/u;

function isMissingRouterModule(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    const code: unknown = Reflect.get(current, 'code');
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      const rawMessage: unknown =
        current instanceof Error ? current.message : Reflect.get(current, 'message');
      if (typeof rawMessage === 'string' && MISSING_ROUTER_PATTERN.test(rawMessage)) {
        return true;
      }
    }
    current = Reflect.get(current, 'cause');
  }
  return false;
}

/** Loads `@flamme-graphql/router/codegen`, returning `undefined` when the optional peer is absent. */
export async function tryLoadRouterCodegen(): Promise<RouterCodegenModule | undefined> {
  cached ??= import('@flamme-graphql/router/codegen').catch((error: unknown) => {
    if (isMissingRouterModule(error)) {
      return undefined;
    }
    cached = undefined;
    throw error;
  });
  return cached;
}

/** Loads `@flamme-graphql/router/codegen` or throws an actionable error when the peer is missing. */
export async function requireRouterCodegen(): Promise<RouterCodegenModule> {
  const router = await tryLoadRouterCodegen();
  if (router === undefined) {
    throw new Error(
      'Filesystem routing requires the optional peer "@flamme-graphql/router". Install it with `pnpm add @flamme-graphql/router`.',
    );
  }
  return router;
}
