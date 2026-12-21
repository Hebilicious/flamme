/** The prerendered lessons must lead to executable checks and the documentation that explains them. */

import { createComponent, createVaporApp, defineVaporComponent, nextTick } from 'vue';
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

  it('renders six interactive lessons and three paths to get started, verify and compare', async () => {
    const { html } = await render('/');
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toContain('GraphQL client for Vue');
    expect(container.querySelectorAll('.lesson')).toHaveLength(6);
    expect(container.querySelectorAll('.lesson a[data-claim]')).toHaveLength(CLAIMS.length);
    expect(container.querySelector('[data-testid="live-proof"]')).toBeNull();
    expect(container.querySelector('.explore-band [href="/proofs"]')).not.toBeNull();
    expect(container.querySelector('.explore-band [href="/client-benchmarks"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="landing-sections"]')).toBeNull();
    expect(container.querySelector('[data-testid="page-body"]')).toBeNull();
    expect(container.querySelector('.explore-band [href="/getting-started"]')).not.toBeNull();
    expect(container.querySelectorAll('.explore-band a')).toHaveLength(3);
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

  it('offers every browser check on /proofs and resolves each homepage shortcut', async () => {
    const [homeRender, proofsRender] = await Promise.all([render('/'), render('/proofs')]);
    const home = document.createElement('div');
    home.innerHTML = homeRender.html;
    for (const link of home.querySelectorAll<HTMLAnchorElement>('.directory a')) {
      expect(home.querySelector(link.hash + ' button')).not.toBeNull();
    }

    const proofs = document.createElement('div');
    proofs.innerHTML = proofsRender.html;
    const checks = [...proofs.querySelectorAll('[data-proof-name]')].map((button) =>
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
  });

  it.each(['/', '/cache', '/routing', '/proofs', '/api-reference', '/client-benchmarks'])(
    'offers project utilities without duplicating the main navigation on %s',
    async (path) => {
      const { html } = await render(path);
      const container = document.createElement('div');
      container.innerHTML = html;
      const footer = container.querySelector('.shell > footer');
      expect(footer?.querySelector('[href="/llms.txt"]')).toBeInstanceOf(HTMLAnchorElement);
      expect(footer?.querySelector('[data-testid="sync-badge"]')).toBeInstanceOf(HTMLElement);
      for (const link of container.querySelectorAll<HTMLAnchorElement>('[aria-label="Site"] a')) {
        expect(footer?.querySelector(`[href="${link.getAttribute('href')}"]`)).toBeNull();
      }
    },
  );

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
        path === '/api-reference' || path === '/client-benchmarks',
      );
    },
  );

  it('exposes formatted GraphQL and JSON bodies and distinguishes harness subscriptions in the same trace', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const resultProp = {
      ok: true,
      skipped: false,
      durationMs: 1,
      observed: '',
      metrics: [],
      steps: [],
      transportMode: 'http-server' as const,
      trace: [
        {
          rootType: 'Mutation' as const,
          operationName: 'Post',
          variables: { id: '1' },
          query: 'mutation Post($id: ID!) {\n  post(id: $id) {\n    title\n  }\n}',
          transport: 'http' as const,
          endpoint: '/api/graphql?op=Post',
          status: 200,
          responseBody: '{"data":{"title":"Crème brûlée"}}',
        },
        {
          rootType: 'Subscription' as const,
          operationName: 'Inbox',
          variables: {},
          transport: 'http' as const,
          endpoint: '/api/graphql/sse?op=Inbox',
          query: 'subscription Inbox {\n  message\n}',
          responseBody:
            'event: next\ndata: {"data":{"message":"Hi"}}\n\nevent: complete\ndata: \n\n',
        },
        {
          rootType: 'Subscription' as const,
          operationName: 'Local',
          variables: {},
          transport: 'harness' as const,
          query: 'subscription Local {\n  message\n}',
        },
        {
          rootType: 'Query' as const,
          operationName: 'Page',
          variables: {},
          transport: 'local' as const,
          extensions: { persistedQuery: { version: 1, sha256Hash: 'abc' } },
          responseBody: '{"errors":[{"message":"PersistedQueryNotFound"}]}',
        },
      ],
    };
    const app = createVaporApp(
      defineVaporComponent({
        name: 'ProofResultTestHost',
        setup() {
          return createComponent(ProofResult, {
            result: () => resultProp,
          });
        },
      }),
    );
    app.mount(host);
    try {
      expect(host.textContent).toContain('POST /api/graphql?op=Post');
      expect(host.textContent).toContain('POST /api/graphql/sse?op=Inbox');
      expect(host.textContent).toContain('harness');
      expect(host.textContent?.match(/POST /g)).toHaveLength(2);
      expect(host.textContent).toContain('200 OK');
      host.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click();
      await nextTick();
      const blocks = [...host.querySelectorAll('pre')].map((block) => block.textContent ?? '');
      expect(blocks[0]).toContain('mutation Post($id: ID!)');
      expect(blocks[0]).not.toContain('\\n');
      expect(JSON.parse(blocks[1] ?? '') as unknown).toEqual({
        operationName: 'Post',
        variables: { id: '1' },
      });
      expect(JSON.parse(blocks[2] ?? '') as unknown).toEqual({
        data: { title: 'Crème brûlée' },
      });
      expect(host.textContent).toContain('36 B');
      for (const button of host.querySelectorAll<HTMLButtonElement>(
        'button[aria-expanded="false"]',
      ))
        button.click();
      await nextTick();
      expect(host.textContent).toContain('event: next');
      expect(host.textContent).toContain('event: complete');
      const expanded = [...host.querySelectorAll('pre')].map((block) => block.textContent);
      expect(expanded).toContain(JSON.stringify({ data: { message: 'Hi' } }, null, 2));
      expect(expanded).toContain('subscription Local {\n  message\n}');
      expect(host.textContent).toContain('Document omitted (APQ hash-only)');
      expect(JSON.parse(expanded.at(-2) ?? '') as unknown).toEqual({
        operationName: 'Page',
        variables: {},
        extensions: { persistedQuery: { version: 1, sha256Hash: 'abc' } },
      });
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('keeps each measured result with the proof that produced it', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const app = createVaporApp(ProofLab);
    const mounted: unknown = app.mount(host);
    const verifyFn: unknown =
      typeof mounted === 'object' && mounted !== null ? Reflect.get(mounted, 'verify') : undefined;
    const verify = async (name: string): Promise<void> => {
      if (typeof verifyFn !== 'function') {
        throw new Error('ProofLab did not expose verify()');
      }
      await verifyFn.call(mounted, name);
    };
    try {
      await verify('masked-read-is-compile-error');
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
      await verify('subscription-runs-over-graphql-sse');
      await nextTick();
      const stream = readout()?.querySelector('[aria-label="Local wire trace"]');
      expect(stream?.textContent).toContain('Subscription');
      expect(stream?.textContent).toContain('ProofFrames');
      expect(stream?.textContent).toContain('{"sequence":11}');
      await verify('warm-cache-paints');
      await nextTick();
      const cached = readout()?.querySelector('[aria-label="Local wire trace"]');
      expect(cached?.textContent).toContain('DocPage');
      expect(cached?.textContent).toContain('{"slug":"proofs"}');
      expect(cached?.textContent).toContain('local');
      expect(readout()?.textContent).toContain('0 requests');
    } finally {
      app.unmount();
      host.remove();
    }
  });
});
