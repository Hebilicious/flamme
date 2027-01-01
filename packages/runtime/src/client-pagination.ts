/**
 * Modular client-side `@paginate` connection reading and page-fetching capability (§6.8, §7.3).
 *
 * Extracted from `client.ts` so SPAs without `@paginate` ship 0 bytes of connection/page-fetch
 * helpers and `NULL_PAGE_INFO`.
 */
import type { Artifact, CachePolicy, FragmentReference, Variables } from './artifact.js';
import type { ConnectionSnapshot } from './cache.js';
import { NULL_PAGE_INFO } from './cache/page-lite.js';
import type { ClientPagesCapability } from './capabilities.js';
import type { Client } from './client.js';
import { lifecycleFor } from './client.js';
import { entityVariables, entityVariablesForTarget } from './client-refetch.js';
import { DEV, devWarn } from './dev.js';
import { isPending } from './loading.js';
import { deriveVariables, marshalInputs } from './variables.js';

async function fetchPageForClient(
  client: Client,
  artifact: Artifact,
  variables: Variables,
  direction: 'forward' | 'backward',
): Promise<void> {
  const refetch = artifact.refetch;
  if (refetch === undefined) {
    if (DEV) {
      devWarn(
        `A page request was made for "${artifact.name}", which has no @paginate field (FLM4004).`,
        'add @paginate(mode: SinglePage) to the connection field the document reads',
      );
    }
    return;
  }
  const mode = refetch.mode;
  const policy: CachePolicy =
    mode === 'Infinite' ? 'NetworkOnly' : (artifact.policy ?? client.config.cachePolicy);
  const applyUpdates: readonly ('append' | 'prepend')[] =
    mode !== 'Infinite'
      ? []
      : refetch.method === 'offset'
        ? ['append']
        : [direction === 'forward' ? 'append' : 'prepend'];
  const lifecycle = lifecycleFor(client, artifact, variables);
  try {
    await lifecycle.fetch(variables, {
      policy,
      ...(DEV ? { cause: { reason: 'page', detail: direction } } : {}),
      sendOptions: {
        cacheParams: {
          disableSubscriptions: true,
          ...(applyUpdates.length === 0 ? {} : { applyUpdates }),
        },
      },
    });
  } finally {
    lifecycle.dispose();
  }
}

/** Standard client `@paginate` capability hook. */
export const clientPagesCapability: ClientPagesCapability = /* @__PURE__ */ Object.freeze({
  readConnection: <TData>(
    client: Client,
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ): ConnectionSnapshot => {
    const resolved = marshalInputs(artifact, variables, client.config.scalars);
    return (
      client.cache.connection(artifact, resolved) ?? {
        path: artifact.refetch?.path ?? [],
        ids: [],
        edges: [],
        pageInfo: { ...NULL_PAGE_INFO },
        complete: false,
      }
    );
  },
  fetchPage: async (
    client: Client,
    artifact: Artifact,
    variables: Variables,
    direction: 'forward' | 'backward',
  ): Promise<void> => {
    await fetchPageForClient(client, artifact, variables, direction);
  },
  fetchFragmentPage: async (
    client: Client,
    companion: Artifact,
    reference: FragmentReference,
    direction: 'forward' | 'backward',
    pageVariables: Variables,
  ): Promise<void> => {
    if (isPending(reference) || companion.kind !== 'query') {
      return;
    }
    const refetch = companion.refetch;
    if (refetch === undefined) {
      if (DEV) {
        devWarn(
          `A page request was made for "${companion.name}", which has no @paginate field (FLM4004).`,
          'add @paginate(mode: Infinite) to the connection field the fragment reads',
        );
      }
      return;
    }
    const entity =
      companion.refetchTarget !== undefined
        ? await entityVariablesForTarget(client, reference, companion.refetchTarget)
        : entityVariables(client, reference, refetch.targetType);
    const variables = deriveVariables(companion.input, {
      ...companion.input?.defaults,
      ...entity,
      ...reference.variables,
      ...pageVariables,
    });
    await fetchPageForClient(client, companion, variables, direction);
  },
});
