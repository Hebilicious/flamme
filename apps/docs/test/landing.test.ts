/** The prerendered lessons must lead to executable checks and the documentation that explains them. */

import { createApp, h, nextTick, ref } from 'vue';
import ProofResult from '../src/components/ProofResult.vue';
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

  it('ends the interactive lessons at the verification lab with documentation in the footer', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toContain('GraphQL client for Vue');
    expect(container.querySelectorAll('.lesson a[data-claim]')).toHaveLength(CLAIMS.length);
    expect(container.querySelector('[data-testid="live-proof"] [data-check]')).not.toBeNull();
    expect(container.querySelector('[data-testid="landing-sections"]')).toBeNull();
    expect(container.querySelector('[data-testid="page-body"]')).toBeNull();
    expect(container.querySelector('footer [href="/getting-started"]')).not.toBeNull();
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

  it('prerenders the stellar loader and readable studio code before the client starts', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;
    expect(container.querySelector('.hero svg.genesis')).not.toBeNull();
    const preview = (id: string) =>
      [...container.querySelectorAll(`#${id} pre.highlights > code`)]
        .map((block) => block.textContent)
        .join('\n');
    expect(preview('fragments')).toContain('...RepoList(first: $first)');
    expect(container.querySelector('#routes')?.textContent).toMatch(/Route_slug__\w+/);
    expect(container.querySelector('.studio pre.highlights span')).toBeNull();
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

  it.each(['/cache', '/routing'])('scopes the sidebar and active tab to %s', async (path) => {
    const { html } = await render(path);
    const container = document.createElement('div');
    container.innerHTML = html;
    const sidebar = container.querySelector('[data-testid="site-nav"]');
    const guides = path === '/routing';
    expect(sidebar?.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe(path);
    expect(
      sidebar?.querySelector(guides ? '[href="/tutorial-pokedex"]' : '[href="/getting-started"]'),
    ).not.toBeNull();
    expect(sidebar?.querySelector(guides ? '[href="/cache"]' : '[href="/routing"]')).toBeNull();
    for (const link of ['/', '/proofs', '/api-reference', '/client-benchmarks']) {
      expect(sidebar?.querySelector(`[href="${link}"]`)).toBeNull();
    }
    expect(
      container.querySelector('[aria-label="Site"] [aria-current]')?.getAttribute('href'),
    ).toBe(guides ? '/tutorial-pokedex' : '/getting-started');
  });

  it.each(['/proofs', '/api-reference', '/client-benchmarks'])(
    'gives %s a dedicated page',
    async (path) => {
      const { html } = await render(path);
      const container = document.createElement('div');
      container.innerHTML = html;
      expect(container.querySelector('[data-testid="site-nav"]')).toBeNull();
      expect(
        container.querySelector('[aria-label="Site"] [aria-current]')?.getAttribute('href'),
      ).toBe(path);
      expect(!!container.querySelector('[aria-label="On this page"]')).toBe(
        path === '/api-reference',
      );
    },
  );

  it('exposes HTTP bodies and distinguishes a custom subscription in the same trace', async () => {
    const host = document.createElement('div');
    const app = createApp(ProofResult, {
      result: {
        ok: true,
        skipped: false,
        durationMs: 1,
        observed: '',
        metrics: [],
        steps: [],
        transportMode: 'service-worker-http',
        trace: [
          {
            rootType: 'Mutation',
            operationName: 'Post',
            variables: {},
            transport: 'http-sw',
            status: 200,
            requestBody: '{"operationName":"Post","variables":{}}',
            responseBody: '{"data":{"title":"Crème brûlée"}}',
          },
          { rootType: 'Subscription', operationName: 'Inbox', variables: {}, transport: 'http-sw' },
          { rootType: 'Subscription', operationName: 'Local', variables: {}, transport: 'custom' },
        ],
      },
    });
    app.mount(host);
    try {
      expect(host.textContent).toContain('POST /__flamme-proof/graphql');
      expect(host.textContent).toContain('POST /__flamme-proof/sse');
      expect(host.textContent).toContain('custom');
      expect(host.textContent?.match(/POST /g)).toHaveLength(2);
      expect(host.textContent).toContain('200 OK');
      host.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click();
      await nextTick();
      const bodies = [...host.querySelectorAll('pre')].map(
        (block) => JSON.parse(block.textContent ?? '') as unknown,
      );
      expect(bodies).toEqual([
        { operationName: 'Post', variables: {} },
        { data: { title: 'Crème brûlée' } },
      ]);
    } finally {
      app.unmount();
    }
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
      await lab.value?.verify('subscription-runs-over-graphql-sse');
      await nextTick();
      const stream = readout()?.querySelector('[aria-label="In-browser wire trace"]');
      expect(stream?.textContent).toContain('Subscription');
      expect(stream?.textContent).toContain('ProofFrames');
      expect(stream?.textContent).toContain('{"sequence":11}');
      await lab.value?.verify('warm-cache-paints');
      await nextTick();
      const cached = readout()?.querySelector('[aria-label="In-browser wire trace"]');
      expect(cached?.textContent).toContain('DocPage');
      expect(cached?.textContent).toContain('{"slug":"proofs"}');
      expect(cached?.textContent).toContain('in-browser');
      expect(readout()?.textContent).toContain('0 requests');
    } finally {
      app.unmount();
    }
  });
});
