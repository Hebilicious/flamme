/**
 * Proof: reading a field the fragment does not name is a type error, and the build stops.
 *
 * A type error has no runtime observation, so this check reports the two real facts instead of
 * pretending to run a compiler:
 *
 *   1. it reads the **compiled artifacts** of the parent document and of the fragment the mounted
 *      child declares, and names the fields the parent may read and the child may not. That difference
 *      is what the mask is: the fragment's own selection is the only set of fields its component can
 *      reach, and the parent's extra fields are unreachable from it;
 *   2. it says where the falsifiable half lives: `test/types.test-d.ts` holds a `@ts-expect-error` on
 *      the exact read the claim calls an error, and `vue-tsc` checks that file. An unused
 *      `@ts-expect-error` is itself an error, so CI fails if the read ever stops being one.
 */

import { ProofMaskChild, ProofMaskParent } from '$flamme';

import type { ProofCheck, ProofOutcome } from '../types.js';

/** One field of a selection, narrowed to the flag the mask is built from. */
interface Field {
  readonly visible?: boolean;
  readonly selection?: Selection;
}

/** A selection, as far as this check reads it. */
interface Selection {
  readonly fields?: Readonly<Record<string, Field>>;
}

/** `true` for a selection shape, checked rather than asserted. */
function isSelection(value: unknown): value is Selection {
  return typeof value === 'object' && value !== null;
}

/** The response keys a selection returns, sorted, with `__typename` left out. */
function keysOf(selection: Selection, visibleOnly: boolean): string[] {
  return Object.entries(selection.fields ?? {})
    .filter(([name]) => name !== '__typename')
    .filter(([, field]) => (visibleOnly ? field.visible === true : true))
    .map(([name]) => name)
    .toSorted();
}

/** The `page` selection of a document, or `null` when the document does not select one. */
function pageSelection(selection: Selection): Selection | null {
  const page = selection.fields?.['page'];
  return page?.selection === undefined ? null : page.selection;
}

export const maskedReadIsCompileError: ProofCheck = async (): Promise<ProofOutcome> => {
  const parent: unknown = ProofMaskParent.selection;
  const child: unknown = ProofMaskChild.selection;
  if (!isSelection(parent) || !isSelection(child)) {
    return { ok: false, observed: 'the compiled proofs have no selection to read' };
  }
  const page = pageSelection(parent);
  if (page === null) {
    return { ok: false, observed: 'ProofMaskParent does not select a page, so there is nothing to mask' };
  }
  // The parent's own read is its visible set; the fragment's read is its own selection. The fields the
  // parent selected and the fragment did not are the ones its component cannot reach.
  const parentReads = keysOf(page, true);
  const parentHolds = keysOf(page, false);
  const childReads = keysOf(child, true);
  const withheld = parentHolds.filter((key) => !childReads.includes(key));

  const ok = parentReads.length > 0 && childReads.length > 0 && withheld.length > 0;
  return {
    ok,
    observed:
      `the parent document reads ${JSON.stringify(parentReads)}; the fragment reads ` +
      `${JSON.stringify(childReads)}, so ${JSON.stringify(withheld)} is unreachable from the child. ` +
      `The read the claim calls an error is a @ts-expect-error line in test/types.test-d.ts, which ` +
      `vue-tsc checks`,
  };
};
