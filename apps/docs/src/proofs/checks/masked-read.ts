/**
 * Proof 3: a masked read cannot see the fields its fragment does not name.
 *
 * The check mounts the app's own masked-read component (`MaskProbe`, an ordinary `useFragment`) over
 * an object the **parent** document read, and compares the two views:
 *
 *   - the parent's view (`ProofMaskParent`) has `title`, which the parent selected directly;
 *   - the child's view has `slug`, which its fragment names, and must not have `title`.
 *
 * Both facts are reported, so a failure says which half broke: a child that cannot see its own field
 * is a broken cache read, and a child that *can* see the parent's field is a broken mask. The check
 * runs in the browser and in jsdom from the same file; the probe is a Vue component, mounted the way
 * a page mounts one.
 */

import { FLAMME_KEY } from '@flamme/vue';
import { createApp, h, nextTick } from 'vue';
import { graphql } from '$flamme';
import type { ProofMaskChild$key } from '$flamme';

import MaskProbe from '../MaskProbe.vue';
import type { ProofCheck, ProofClient, ProofOutcome } from '../types.js';

const MaskParent = graphql(`
	query ProofMaskParent($slug: String!) {
		page(slug: $slug) {
			slug
			title
			...ProofMaskChild
		}
	}
`);

/** Mounts the probe over one value and resolves with the last keys it reported. */
async function readMaskedKeys(
  client: ProofClient,
  value: ProofMaskChild$key,
): Promise<readonly string[]> {
  let keys: readonly string[] = [];
  const host = document.createElement('div');
  const app = createApp({
    render: () =>
      h(MaskProbe, {
        value,
        record: (reported: readonly string[]) => {
          keys = reported;
        },
      }),
  });
  app.provide(FLAMME_KEY, client.client);
  try {
    app.mount(host);
    await nextTick();
    return keys;
  } finally {
    app.unmount();
    host.remove();
  }
}

export const maskedReadHidesParentFields: ProofCheck = async (host): Promise<ProofOutcome> => {
  // A memory adapter and no durable store: the parent object has to be the one this document read, not
  // one a reader's earlier browsing left in their cache with a different set of spreads.
  const client = await host.createClient({
    key: 'proof.masked-read',
    adapter: host.memoryAdapter(),
    local: false,
  });
  try {
    const parent = await client.client.query(MaskParent, { variables: { slug: 'proofs' } });
    const page = parent.data?.page ?? null;
    const parentKeys = page === null ? [] : Object.keys(page);
    const childKeys = page === null ? [] : await readMaskedKeys(client, page);
    const childSeesSlug = childKeys.includes('slug');
    const childSeesTitle = childKeys.includes('title');
    const parentSeesTitle = parentKeys.includes('title');
    const ok = parentSeesTitle && childSeesSlug && !childSeesTitle;
    return {
      ok,
      observed:
        `parent document sees ${JSON.stringify(parentKeys)}; ` +
        `child fragment sees ${JSON.stringify(childKeys)}`,
    };
  } finally {
    client.dispose();
  }
};
