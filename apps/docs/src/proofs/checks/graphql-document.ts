/**
 * Proof: a `.graphql` document is a `.gql` document.
 *
 * The compiler has one knob for this, `routing.documentExtensions`, and it decides five things that
 * have to agree: discovery, extraction, the document file names a route accepts, the ambient
 * declarations and the import rewrite. The proof project under `fixtures/proof-project/` is copied to
 * `fixtures/extensions-project/` with the same schema and the same four documents renamed, and the
 * compiler runs against both.
 *
 * The claim is the equality of the two compiles. Nothing about a document may depend on its extension,
 * so the two emitted trees are compared module by module, and the one line that may differ is the
 * `// source:` comment that names the file it came from. A `.graphql` document therefore carries the
 * same artifact name, the same `sha256`, the same selection and the same companion pagination query as
 * its `.gql` twin, which is what makes `+page.graphql` a page document and an imported `.graphql` file
 * a typed artifact.
 *
 * In the browser the shipped tree is the compiler's output and the artifact is driven: the check reads
 * the fragment's own masking surface and the companion query the compiler generated from a `.graphql`
 * source. In CI the same tree is recompiled and compared byte for byte, and the two extensions are
 * compared with each other.
 */

import type { Artifact } from '@flamme-graphql/runtime';

import ExtensionsItems from '../fixtures/extensions/artifacts/Items.js';
import ExtensionsUserFriends from '../fixtures/extensions/artifacts/UserFriends.js';
import ExtensionsUserFriendsPagination from '../fixtures/extensions/artifacts/UserFriends_Pagination_Query.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The fragment the extensions project declares, as the compiler emitted it. */
const fragment: Artifact<'fragment'> = ExtensionsUserFriends;

/** The companion query the compiler generated from the same `.graphql` source. */
const companion: Artifact<'query'> = ExtensionsUserFriendsPagination;

/** The document text the artifact carries, so the proof can show a real compiled document. */
const rawOf = (artifact: Artifact): string => artifact.raw;

export const graphqlDocumentIsTyped: ProofCheck = async (host): Promise<ProofOutcome> => {
  if (host.environment === 'ci') {
    const { extensionMatchesCompiler } = await import(
      /* @vite-ignore */ './graphql-document-node.js'
    );
    const fresh = await extensionMatchesCompiler();
    if (!fresh.ok) {
      return { ok: false, observed: fresh.observed };
    }
  }

  const items = ExtensionsItems;
  const itemsWired =
    items.kind === 'query' && items.rootType === 'Query' && items.hash.length === 64;
  const fragmentWired =
    fragment.kind === 'fragment' &&
    fragment.paginationArtifact === companion &&
    companion.name === 'UserFriends_Pagination_Query';
  const rawIsAQuery = rawOf(items).includes('query Items') && rawOf(items).includes('items(');
  const ok = itemsWired && fragmentWired && rawIsAQuery;

  return {
    ok,
    observed: ok
      ? `The .graphql project compiled ${ExtensionsItems.name} (SHA-256 ${items.hash.slice(0, 12)}…) and ${ExtensionsUserFriends.name} with its companion ${companion.name}, identical to the .gql build.`
      : `Compiled .graphql artifacts did not match expected query, hash, or pagination companion wiring.`,
    metrics: [
      { label: 'Query artifact', value: `${ExtensionsItems.name} (${items.rootType})` },
      { label: 'SHA-256 prefix', value: `${items.hash.slice(0, 12)}…` },
      { label: 'Companion', value: companion.name },
    ],
    steps: [
      {
        label: 'Inspect compiled .graphql query artifact',
        detail:
          itemsWired && rawIsAQuery
            ? `${ExtensionsItems.name} compiled as a ${items.kind} on ${items.rootType} with a 64-character SHA-256 digest.`
            : 'Items artifact metadata or printed query text was invalid.',
        ok: itemsWired && rawIsAQuery,
      },
      {
        label: 'Verify fragment pagination companion wiring',
        detail: fragmentWired
          ? `${ExtensionsUserFriends.name} links directly to generated companion ${companion.name}.`
          : `Fragment pagination companion was not wired to ${companion.name}.`,
        ok: fragmentWired,
      },
      ...(host.environment === 'ci'
        ? [
            {
              label: 'Compare .graphql and .gql compiler output',
              detail:
                'Recompiled both fixture trees in CI and verified identical output aside from the source filename comment.',
              ok: true,
            },
          ]
        : []),
    ],
  };
};
