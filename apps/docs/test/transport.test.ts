/**
 * The local transport, as the app's server.
 *
 * The transport is the only place where a document's compiled selection meets the content module, so
 * these tests are the contract between them: a real generated document resolves to the content, the
 * argument parser reads what the compiler prints into `keyRaw`, a slug the content does not have is
 * `null` rather than an error, and a document that asks for a field the content does not have is a
 * GraphQL error rather than a silent `null`.
 */

import type { TransportRequest } from '@flamme/runtime';
import { DocPage } from '$flamme';
import { describe, expect, it } from 'vitest';

import { createDocsClient } from '../src/client.js';
import { createLocalTransport, parseArguments, parseFieldKey } from '../src/transport.js';

describe('parseArguments', () => {
  it('reads a variable, a string, a number and a boolean', () => {
    expect(parseArguments('slug: $slug, first: 3, flag: true', { slug: 'proofs' })).toEqual({
      slug: 'proofs',
      first: 3,
      flag: true,
    });
  });

  it('reads a list and an object', () => {
    expect(parseArguments('ids: [1, "a", null], where: { slug: "x", first: 2 }', {})).toEqual({
      ids: [1, 'a', null],
      where: { slug: 'x', first: 2 },
    });
  });

  it('is null for a variable that was not sent', () => {
    expect(parseArguments('slug: $missing', {})).toEqual({ slug: null });
  });

  it('splits a field name from its arguments', () => {
    expect(parseFieldKey('page(slug: $slug)', { slug: 'offline' })).toEqual({
      name: 'page',
      args: { slug: 'offline' },
    });
    expect(parseFieldKey('__typename', {})).toEqual({ name: '__typename', args: {} });
  });
});

describe('the local transport', () => {
  it('answers a generated document from the content module', async () => {
    const flamme = createDocsClient({ local: false });
    try {
      const result = await flamme.client.query(DocPage, { variables: { slug: 'offline' } });
      expect(result.data?.page?.title).toBe('Offline and the service worker');
      // The prose and the proofs are the `ArticleBody` and `ProofCard` fragments' fields, so they are
      // not visible to this document's own read: the masked read is what the page's components do,
      // and `test/checks.test.ts` is where the full read is asserted.
      expect(result.data?.page).not.toHaveProperty('html');
    } finally {
      flamme.dispose();
    }
  });

  it('resolves fragment fields into the response a fragment read consumes', async () => {
    const transport = createLocalTransport();
    const response = await transport(
      {
        query: DocPage.raw,
        operationName: 'DocPage',
        hash: DocPage.hash,
        variables: { slug: 'offline' },
        artifact: DocPage,
      },
      new AbortController().signal,
    );
    // The response is a plain GraphQL payload; the fragment's field is asserted through its JSON form,
    // which needs no narrowing assertion on a `Record<string, unknown>`.
    expect(JSON.stringify(response.data?.['page'])).toContain('service worker');
  });

  it('answers null for a slug the content does not have', async () => {
    const flamme = createDocsClient({ local: false });
    try {
      const result = await flamme.client.query(DocPage, { variables: { slug: 'no-such-page' } });
      expect(result.data?.page).toBeNull();
    } finally {
      flamme.dispose();
    }
  });

  it('reports a root field the content does not have as a GraphQL error', async () => {
    const flamme = createDocsClient({ local: false });
    try {
      const request = {
        query: 'query Bogus { nope }',
        operationName: 'Bogus',
        hash: 'bogus',
        variables: {},
        artifact: {
          name: 'Bogus',
          kind: 'query',
          hash: 'bogus',
          raw: 'query Bogus { nope }',
          rootType: 'Query',
          stripVariables: [],
          pluginData: {},
          selection: {
            fields: { nope: { type: 'String', modifiers: 'String!', keyRaw: 'nope' } },
          },
        },
      } satisfies TransportRequest;
      const response = await flamme.client.config.fetch(request, new AbortController().signal);
      expect(response.errors?.[0]?.message).toContain('no resolver for nope');
    } finally {
      flamme.dispose();
    }
  });
});
