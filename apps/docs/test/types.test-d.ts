/**
 * The compile-time half of the masking proof.
 *
 * `vue-tsc` checks this file, so each `@ts-expect-error` below is a claim that the line under it does
 * not typecheck. An unused `@ts-expect-error` is itself a compile error, which is what makes these
 * useful: if masking ever stopped applying, the app's own typecheck would fail rather than the
 * documentation quietly describing a rule that no longer holds.
 *
 * The values are never produced at runtime: this file is checked, not executed. The masking proof's
 * check reports the same rule over the compiled selections, so the two halves move together.
 */

import type { ProofMaskChild$data, ProofMaskChild$key, ProofMaskParent$result } from '$flamme';

/** The parent document's masked read: what the page that spread the fragment may read. */
type ParentPage = NonNullable<ProofMaskParent$result['page']>;

/** A value of a type, for the checker only. */
declare const page: ParentPage;
/** The key the parent hands the child component that declares the fragment. */
declare const key: ProofMaskChild$key;

// The parent reads the field it selected, and it selected it directly.
const parentTitle: string = page.title;
void parentTitle;

// The fragment's own view: its selection, and nothing the parent added.
declare const childData: ProofMaskChild$data;
const childSlug: string = childData.slug;
void childSlug;

// The masked reference is a marker, not the parent's object: a field the fragment does not name is not
// reachable through it. These are the reads the claim calls errors.
// @ts-expect-error the fragment does not name `title`, so the masked reference has no such field
const maskedTitle: string = key.title;
void maskedTitle;
// @ts-expect-error the marker holds fragment references only, not the parent's fields
const maskedHtml: string = key.html;
void maskedHtml;

// And a fragment key does not widen back into the parent's object: the mask is not a cast target.
// @ts-expect-error a fragment key is not the parent's DocPage
const asParent: ParentPage = key;
void asParent;
