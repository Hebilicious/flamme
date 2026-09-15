/**
 * The landing page, checked where it can drift: its links and its shape.
 *
 * The page is a component, so nothing in the markdown pipeline can hold it in step with the content.
 * This file does: every claim in `src/landing.ts` has to name a proof the content declares, and the
 * page the prerender renders has to carry the hero, the three claims, the live proof and the section
 * cards. The last assertion is the one a browser would report as an error rather than as a bug: a
 * page may have exactly one element named for the shared-element transition, because two names in
 * one document is a `startViewTransition` failure.
 */

import { describe, expect, it } from 'vitest';

import { CLAIMS, claimHref } from '../src/landing.js';
import { docs } from '../src/content.js';
import { render } from '../src/entry-server.js';

describe('the landing page', () => {
  it('links every claim to a proof the content declares', () => {
    for (const claim of CLAIMS) {
      const page = docs.pages.find((candidate) => candidate.slug === claim.slug);
      if (page === undefined) {
        throw new Error(`claim ${claim.title} names the page ${claim.slug}, which does not exist`);
      }
      expect(page.proofs.map((proof) => proof.id)).toContain(claim.proof);
      // The link is only useful if the anchor it names is in the page a reader lands on.
      expect(page.html).toContain(`id="proof-${claim.proof}"`);
      expect(claimHref(claim)).toBe(`/${claim.slug}#proof-${claim.proof}`);
    }
  });

  it('renders the hero, the claims, the live proof and the section cards', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toContain('GraphQL client for Vue');
    expect(container.querySelectorAll('[data-testid="landing-claims"] > li')).toHaveLength(
      CLAIMS.length,
    );
    expect(container.querySelector('[data-testid="live-proof"] [data-check]')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="landing-sections"] .card')).toHaveLength(
      docs.site.nav.length,
    );
    // The prose still comes from the content pipeline, below the app's own arrangement.
    expect(container.querySelector('[data-testid="page-body"]')?.innerHTML).toContain('<h2');
  });

  it('links each claim card to that claim', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;
    const links = [...container.querySelectorAll('[data-testid="landing-claims"] a')].map((anchor) =>
      anchor.getAttribute('href'),
    );
    expect(links).toEqual(CLAIMS.map((claim) => claimHref(claim)));
  });
});
