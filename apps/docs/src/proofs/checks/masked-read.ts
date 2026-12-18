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

import { FLAMME_KEY } from '@flamme-graphql/vue';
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
    const parentVisible = parentKeys.filter((key) => key !== '__typename' && key !== ' $fragments');
    const childVisible = childKeys.filter((key) => key !== '__typename');
    const ok = parentSeesTitle && childSeesSlug && !childSeesTitle;
    return {
      ok,
      observed: ok
        ? `The parent query read ${parentVisible.join(' and ')}, while the mounted child fragment received only ${childVisible.join(', ')} with title masked out.`
        : `Mask check failed: parent keys (${parentKeys.join(', ')}), child keys (${childKeys.join(', ')}).`,
      metrics: [
        { label: 'Parent fields', value: parentVisible.join(', ') || 'none' },
        { label: 'Child fields', value: childVisible.join(', ') || 'none' },
        { label: 'Parent title leaked', value: childSeesTitle ? 'Yes (error)' : 'No (masked)' },
      ],
      steps: [
        {
          label: 'Fetch parent query selecting slug and title',
          detail: parentSeesTitle
            ? `Parent document received ${parentVisible.join(', ')} on DocPage.`
            : 'Parent document did not receive title.',
          ok: parentSeesTitle,
        },
        {
          label: 'Mount child useFragment over the parent object',
          detail:
            childSeesSlug && !childSeesTitle
              ? `Child fragment read ${childVisible.join(', ')} and could not access parent-only field title.`
              : `Child fragment exposed unexpected keys: ${childKeys.join(', ')}.`,
          ok: childSeesSlug && !childSeesTitle,
        },
      ],
    };
  } finally {
    client.dispose();
  }
};
