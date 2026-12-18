/** The prerendered lessons must lead to executable checks and the documentation that explains them. */

import { createApp, h, nextTick, ref } from 'vue';
import ProofLab from '../src/components/ProofLab.vue';
import { describe, expect, it } from 'vitest';

import { CLAIMS, claimHref } from '../src/landing.js';
import { checkNames } from '../src/proofs/registry.js';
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
      expect(page.html).toContain(`id="proof-${claim.proof}"`);
      expect(claimHref(claim)).toBe(`/${claim.slug}#proof-${claim.proof}`);
    }
  });

  it('renders the hero, interactive lessons, verification lab and documentation', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toContain('GraphQL client for Vue');
    expect(container.querySelectorAll('.lesson a[data-claim]')).toHaveLength(CLAIMS.length);
    expect(container.querySelector('[data-testid="live-proof"] [data-check]')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="landing-sections"] .card')).toHaveLength(
      docs.site.nav.length,
    );
    expect(container.querySelector('[data-testid="page-body"]')?.innerHTML).toContain('<h2');
  });

  it('links each lesson to its own documented proof', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;
    const links = [...container.querySelectorAll('.lesson a[data-claim]')].map((anchor) =>
      anchor.getAttribute('href'),
    );
    expect(links).toEqual([
      '/types#proof-vue-tsc-rejects-masked-field',
      '/routing#proof-one-composed-request-per-navigation',
      '/local-first#proof-offline-write-replays-once',
    ]);
  });

  it('offers every browser check in the lab and resolves each lesson shortcut', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;
    const checks = [...container.querySelectorAll('[data-proof-name]')].map((button) =>
      button.getAttribute('data-proof-name'),
    );
    const cliAndAggregate = new Set([
      'flamme-check-exit-code',
      'flamme-check-reports-error',
      'flamme-check-json-diagnostic',
      'every-registered-check-passes',
    ]);
    expect(new Set(checks)).toEqual(
      new Set(checkNames().filter((name) => !cliAndAggregate.has(name))),
    );
    for (const link of container.querySelectorAll<HTMLAnchorElement>('.directory a')) {
      expect(container.querySelector(link.hash + ' button')).not.toBeNull();
    }
  });

  it('keeps the homepage out of the reading sidebar and marks the active guide', async () => {
    const { html } = await render('/routing');
    const container = document.createElement('div');
    container.innerHTML = html;
    expect(container.querySelector('[data-testid="site-nav"] [href="/"]')).toBeNull();
    expect(
      container.querySelector('[aria-label="Site"] [aria-current]')?.getAttribute('href'),
    ).toBe('/tutorial-pokedex');
  });

  it('keeps each measured result with the proof that produced it', async () => {
    const host = document.createElement('div');
    const lab = ref<InstanceType<typeof ProofLab>>();
    const app = createApp({ render: () => h(ProofLab, { ref: lab }) });
    app.mount(host);
    try {
      await lab.value?.verify('masked-read-is-compile-error');
      await nextTick();
      const readout = () => host.querySelector('[data-testid="live-proof-result"]');
      expect(readout()?.getAttribute('data-ok')).toBe('true');
      expect(readout()?.textContent).toContain('title');
      host
        .querySelector<HTMLButtonElement>('[data-proof-name="offline-write-replays-once"]')
        ?.click();
      await nextTick();
      expect(readout()).toBeNull();
      host
        .querySelector<HTMLButtonElement>('[data-proof-name="masked-read-is-compile-error"]')
        ?.click();
      await nextTick();
      expect(readout()?.textContent).toContain('title');
    } finally {
      app.unmount();
    }
  });
});
