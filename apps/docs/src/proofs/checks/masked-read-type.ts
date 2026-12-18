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
    return {
      ok: false,
      observed: 'ProofMaskParent does not select a page, so there is nothing to mask',
    };
  }
  const parentReads = keysOf(page, true);
  const parentHolds = keysOf(page, false);
  const childReads = keysOf(child, true);
  const withheld = parentHolds.filter((key) => !childReads.includes(key));

  const ok = parentReads.length > 0 && childReads.length > 0 && withheld.length > 0;
  return {
    ok,
    observed: ok
      ? `Compiled selection metadata lets the parent read ${parentReads.join(' and ')}, restricts the child fragment to ${childReads.join(', ')}, and withholds ${withheld.join(', ')}; vue-tsc enforces the compile error via @ts-expect-error.`
      : `Compiled artifacts did not show withheld fields (parent: ${parentReads.join(', ')}, child: ${childReads.join(', ')}).`,
    metrics: [
      { label: 'Parent selection', value: parentReads.join(', ') || 'none' },
      { label: 'Child selection', value: childReads.join(', ') || 'none' },
      { label: 'Withheld fields', value: withheld.join(', ') || 'none' },
    ],
    steps: [
      {
        label: 'Inspect compiled parent and fragment artifacts',
        detail:
          parentReads.length > 0 && childReads.length > 0
            ? `ProofMaskParent selects ${parentReads.join(', ')}; ProofMaskChild selects only ${childReads.join(', ')}.`
            : 'Selection metadata was empty on one of the compiled artifacts.',
        ok: parentReads.length > 0 && childReads.length > 0,
      },
      {
        label: 'Confirm parent-only fields are excluded from child',
        detail:
          withheld.length > 0
            ? `Fields withheld from the child type: ${withheld.join(', ')}. Verified at compile time by vue-tsc (@ts-expect-error in types.test-d.ts).`
            : 'No parent fields were withheld from the fragment selection.',
        ok: withheld.length > 0,
      },
    ],
  };
};
