/**
 * The composables a generated per-client barrel exports (`spec/spec.md` §4.10).
 *
 * `$flamme/shop` is the shop client's whole surface: its artifacts, its `graphql()` and, through
 * this helper, its composables. Importing the artifact and the composable from the same barrel is
 * what makes "the artifact and the client it was validated against" a property of the import, and
 * the generated `<client>/bindings.ts` is one call to {@link bindClient}.
 *
 * The unbound composables stay in this package for tests, plugins and single-schema apps, where a
 * document's own `Artifact.client` (or the app's only client) is the answer.
 */
import type { Client } from '@flamme-graphql/runtime';

import { useFlamme } from './client.js';
import { useFragment, useFragments } from './fragment.js';
import { usePaginatedFragment } from './fragment-paginated.js';
import { useRefetchableFragment } from './fragment-refetchable.js';
import { useMutation } from './mutation.js';
import { useQuery } from './query.js';
import { useSubscription } from './subscription.js';

/** The `$flamme/<client>` composable surface. */
export interface BoundFlammeComposables {
  readonly useQuery: typeof useQuery;
  readonly useFragment: typeof useFragment;
  readonly useFragments: typeof useFragments;
  readonly useRefetchableFragment: typeof useRefetchableFragment;
  readonly usePaginatedFragment: typeof usePaginatedFragment;
  readonly useMutation: typeof useMutation;
  readonly useSubscription: typeof useSubscription;
}

/**
 * Binds a composable to one client.
 *
 * A document compiled for a **different** client throws: silently reading it through this client
 * would key it in the wrong cache and send it to the wrong endpoint, which is the failure the
 * build-time binding exists to prevent. A document with no client (a single-schema app, a
 * hand-written artifact in a test) binds to the named client, because the barrel it came from is
 * the client's own.
 */
export function bindClient(name: string): BoundFlammeComposables {
  const bound = <A extends { readonly client?: string }>(
    artifact: A,
    explicitClient?: Client,
  ): A => {
    if (explicitClient === undefined) {
      useFlamme(name);
    }
    if (artifact.client === undefined) {
      return { ...artifact, client: name };
    }
    if (artifact.client !== name) {
      throw new Error(
        `This document belongs to the "${artifact.client}" client, but the composable is bound to ` +
          `"${name}". Import the artifact and the composable from the same client barrel ` +
          `("$flamme/${artifact.client}"), or use the unbound composable from "@flamme-graphql/vue".`,
      );
    }
    return artifact;
  };
  return {
    useQuery(artifact, variables, options) {
      return useQuery(bound(artifact, options?.client), variables, options);
    },
    useFragment(reference, artifact, options) {
      return useFragment(reference, bound(artifact, options?.client), options);
    },
    useFragments(references, artifact, options) {
      return useFragments(references, bound(artifact, options?.client), options);
    },
    useRefetchableFragment(reference, artifact, options) {
      return useRefetchableFragment(reference, bound(artifact, options?.client), options);
    },
    usePaginatedFragment(reference, artifact, options) {
      return usePaginatedFragment(reference, bound(artifact, options?.client), options);
    },
    useMutation(artifact, options) {
      return useMutation(bound(artifact, options?.client), options);
    },
    useSubscription(artifact, variables, options) {
      return useSubscription(bound(artifact, options?.client), variables, options);
    },
  };
}
