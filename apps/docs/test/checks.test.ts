/**
 * The proof checks, in CI.
 *
 * This is the suite the report calls "the docs check suite": it takes every `proof` block the content
 * declares, runs the check it names against a CI host, and fails when the claim does not hold. The
 * functions are the same objects the page's **Run check** button calls; only the host differs (memory
 * storage instead of the reader's).
 *
 * Two content invariants are asserted here as well, because a proof's name is a string in the prose:
 * every proof must name a registered check, and every registered check must be named by a proof. A
 * rename that only touches one side fails this file rather than shipping a button that reports "no
 * check is registered".
 */

import { describe, expect, it } from 'vitest';

import { docs } from '../src/content.js';
import { createProofHost } from '../src/proofs/host.js';
import { checkNames } from '../src/proofs/registry.js';
import { runProof } from '../src/proofs/run.js';
import { labeled } from './labeled.js';

/** Every proof the content declares, with the page that claims it. */
const proofs = docs.pages.flatMap((page) =>
  page.proofs.map((proof) => ({ page: page.slug, proof })),
);

describe('the content names checks that exist', () => {
  it('declares at least three proofs', () => {
    expect(proofs.length).toBeGreaterThanOrEqual(3);
  });

  it('names every check in the registry', () => {
    const registered = new Set(checkNames());
    const unknown = proofs
      .map(({ proof }) => proof.check)
      .filter((name) => !registered.has(name));
    expect(unknown).toEqual([]);
  });

  it('leaves no registered check unused', () => {
    const named = new Set(proofs.map(({ proof }) => proof.check));
    expect(checkNames().filter((name) => !named.has(name))).toEqual([]);
  });

  it('gives every proof a unique id and a non-empty claim', () => {
    const ids = proofs.map(({ proof }) => proof.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { proof } of proofs) {
      labeled(proof.id, () => {
        expect(proof.claim.length).toBeGreaterThan(0);
        expect(proof.expected.length).toBeGreaterThan(0);
      });
    }
  });
});

describe('every proof holds in CI', () => {
  for (const { page, proof } of proofs) {
    it(`${proof.check} (${page}): ${proof.claim}`, async () => {
      const result = await runProof(proof.check, createProofHost('ci'));
      if (!result.ok) {
        throw new Error(`${proof.check} (${page}): ${result.observed}`);
      }
      expect(result.ok).toBe(true);
      expect(result.observed.length).toBeGreaterThan(0);
    });
  }
});
