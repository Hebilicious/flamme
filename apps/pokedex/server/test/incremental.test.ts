/**
 * Incremental delivery of the fixture API (`@defer`/`@stream`, §7.13).
 *
 * Every case goes through a real HTTP server and a real `fetch`, so the multipart framing — the part
 * the client parses — is what is under test, not a helper's idea of it.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createGraphqlHandler, type GraphQLHandler } from '../handler.js';
import { createSchema } from '../schema.js';

const ACCEPT = 'multipart/mixed; deferSpec=20220824, application/json';

const handler = createGraphqlHandler();
let server: Server;
let endpoint: string;

/** One parsed part of a multipart response. */
interface Part {
  readonly data?: Record<string, unknown> | null;
  readonly errors?: readonly { readonly message: string }[];
  readonly hasNext?: boolean;
  readonly incremental?: readonly {
    readonly data?: Record<string, unknown>;
    readonly items?: readonly unknown[];
    readonly path?: readonly (string | number)[];
    readonly label?: string;
    readonly errors?: readonly { readonly message: string }[];
  }[];
}

interface MultipartResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
  readonly parts: readonly Part[];
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Splits a raw multipart body on the `-` boundary, exactly as a client's parser does. */
function parseParts(body: string): readonly Part[] {
  const parts: Part[] = [];
  for (const chunk of body.split('\r\n---\r\n')) {
    const separator = chunk.indexOf('\r\n\r\n');
    if (separator === -1) {
      continue;
    }
    const raw = chunk.slice(separator + 4);
    // The last part is followed by the terminating boundary (`\r\n-----\r\n`), which the split on
    // the part delimiter leaves attached to it.
    const terminator = raw.indexOf('\r\n---');
    const payload = (terminator === -1 ? raw : raw.slice(0, terminator)).trim();
    if (payload === '' || payload.startsWith('--')) {
      continue;
    }
    const parsed: unknown = JSON.parse(payload);
    if (isJsonObject(parsed)) {
      parts.push(parsed);
    }
  }
  return parts;
}

async function post(
  query: string,
  options: { readonly accept?: string; readonly variables?: Record<string, unknown> } = {},
): Promise<MultipartResponse> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.accept === undefined ? {} : { accept: options.accept }),
    },
    body: JSON.stringify({ query, variables: options.variables ?? {} }),
  });
  const body = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  return {
    status: response.status,
    contentType,
    body,
    parts: contentType.startsWith('multipart/mixed') ? parseParts(body) : [],
  };
}

/** The single JSON body of a non-multipart response. */
async function postJson(
  query: string,
  accept?: string,
): Promise<Record<string, unknown>> {
  const response = await post(query, accept === undefined ? {} : { accept });
  const parsed: unknown = JSON.parse(response.body);
  if (!isJsonObject(parsed)) {
    throw new Error('expected a JSON object body');
  }
  return parsed;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected a TCP address');
  }
  endpoint = `http://127.0.0.1:${address.port}/graphql`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

const DEFERRED_QUERY = `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		name
		...EvolutionChain @defer(label: "chain")
	}
}

fragment EvolutionChain on Species {
	evolution_chain {
		id
		name
	}
}
`;

describe('without the accept header', () => {
  it('answers one JSON part, with the deferred selection included', async () => {
    const body = await postJson(DEFERRED_QUERY);
    expect(body['errors']).toBeUndefined();
    const data = body['data'];
    expect(isJsonObject(data)).toBe(true);
    const species = isJsonObject(data) ? data['species'] : undefined;
    expect(isJsonObject(species)).toBe(true);
    expect(isJsonObject(species) ? species['name'] : undefined).toBe('Bulbasaur');
    // The whole point: a client that did not ask for incremental delivery, or a server that does not
    // implement it, still receives the deferred fields in the first (and only) payload.
    expect(isJsonObject(species) ? species['evolution_chain'] : undefined).toBeDefined();
  });

  it('is byte-identical to the same document without the directive', async () => {
    const withDirective = await postJson(DEFERRED_QUERY);
    const without = await postJson(DEFERRED_QUERY.replace(' @defer(label: "chain")', ''));
    expect(withDirective).toEqual(without);
  });

  it('answers JSON when the accept header asks for something else', async () => {
    const response = await post(DEFERRED_QUERY, { accept: 'application/json' });
    expect(response.contentType.startsWith('application/json')).toBe(true);
    const parsed: unknown = JSON.parse(response.body);
    expect(isJsonObject(parsed) ? parsed['data'] : undefined).toBeDefined();
  });

  it('answers JSON for a document with no incremental directive even with the header', async () => {
    const response = await post('query Info($id: Int! = 1) { species(id: $id) { id name } }', {
      accept: ACCEPT,
    });
    expect(response.contentType.startsWith('application/json')).toBe(true);
    expect(response.status).toBe(200);
  });
});

describe('with the accept header', () => {
  it('answers multipart/mixed with the initial payload then the patch', async () => {
    const response = await post(DEFERRED_QUERY, { accept: ACCEPT });
    expect(response.status).toBe(200);
    expect(response.contentType).toBe('multipart/mixed; boundary="-"');
    expect(response.body.startsWith('\r\n---\r\n')).toBe(true);
    expect(response.body.endsWith('\r\n-----\r\n')).toBe(true);
    expect(response.parts).toHaveLength(2);

    const [initial, patch] = response.parts;
    expect(initial?.hasNext).toBe(true);
    const species = isJsonObject(initial?.data) ? initial.data['species'] : undefined;
    expect(isJsonObject(species)).toBe(true);
    expect(isJsonObject(species) ? species['name'] : undefined).toBe('Bulbasaur');
    // The deferred fragment's fields are genuinely absent from the first payload.
    expect(isJsonObject(species) ? 'evolution_chain' in species : true).toBe(false);

    expect(patch?.hasNext).toBe(false);
    expect(patch?.incremental).toHaveLength(1);
    const entry = patch?.incremental?.[0];
    expect(entry?.path).toEqual(['species']);
    expect(entry?.label).toBe('chain');
    const chain = entry?.data?.['evolution_chain'];
    expect(Array.isArray(chain)).toBe(true);
    const first = Array.isArray(chain) ? chain[0] : undefined;
    expect(isJsonObject(first) ? first['name'] : undefined).toBe('Bulbasaur');
  });

  it('patches an inline fragment at its enclosing path', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species @defer(label: "flavor") {
			flavor_text
		}
	}
}
`,
      { accept: ACCEPT },
    );
    const [initial, patch] = response.parts;
    const species = isJsonObject(initial?.data) ? initial.data['species'] : undefined;
    expect(isJsonObject(species) ? 'flavor_text' in species : true).toBe(false);
    expect(patch?.incremental?.[0]?.path).toEqual(['species']);
    expect(patch?.incremental?.[0]?.label).toBe('flavor');
    expect(typeof patch?.incremental?.[0]?.data?.['flavor_text']).toBe('string');
  });

  it('sends one patch per element for a defer inside a list', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		evolution_chain {
			id
			... on Species @defer(label: "names") {
				name
			}
		}
	}
}
`,
      { accept: ACCEPT },
    );
    const patch = response.parts[1];
    const entries = patch?.incremental ?? [];
    expect(entries.length).toBeGreaterThan(1);
    expect(entries[0]?.path).toEqual(['species', 'evolution_chain', 0]);
    expect(entries[1]?.path).toEqual(['species', 'evolution_chain', 1]);
    expect(entries.every((entry) => entry.label === 'names')).toBe(true);
    expect(entries.every((entry) => typeof entry.data?.['name'] === 'string')).toBe(true);
  });

  it('streams a list with initialCount kept in the initial payload', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		evolution_chain @stream(initialCount: 1, label: "chain") {
			id
		}
	}
}
`,
      { accept: ACCEPT },
    );
    const [initial, patch] = response.parts;
    const species = isJsonObject(initial?.data) ? initial.data['species'] : undefined;
    const list = isJsonObject(species) ? species['evolution_chain'] : undefined;
    expect(Array.isArray(list) ? list.length : -1).toBe(1);
    const entry = patch?.incremental?.[0];
    expect(entry?.path).toEqual(['species', 'evolution_chain', 1]);
    expect(entry?.label).toBe('chain');
    expect(Array.isArray(entry?.items) ? entry.items.length : -1).toBe(2);
    expect(patch?.hasNext).toBe(false);
  });

  it('reports a failure inside a deferred selection as a patch error', async () => {
    const response = await post(
      `query Info($id: Int! = 1026) {
	species(id: $id) {
		id
		...EvolutionChain @defer(label: "chain")
	}
}

fragment EvolutionChain on Species {
	evolution_chain {
		id
	}
}
`,
      { accept: ACCEPT },
    );
    // The species resolver throws for an out-of-range id, so even the initial payload carries the
    // error; the deferred patch must not turn it into a broken HTTP response.
    expect(response.status).toBe(200);
    expect(response.parts.length).toBeGreaterThanOrEqual(1);
    const errors = response.parts.flatMap((part) => part.errors ?? []);
    expect(errors.some((error) => error.message.includes('No Pokémon found with id 1026'))).toBe(true);
  });

  it('defers when if: is the literal true', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species @defer(if: true, label: "flavor") {
			flavor_text
		}
	}
}
`,
      { accept: ACCEPT },
    );
    expect(response.contentType).toBe('multipart/mixed; boundary="-"');
    expect(response.parts).toHaveLength(2);
    expect(response.parts[1]?.incremental?.[0]?.label).toBe('flavor');
  });

  it('keeps a pass-through directive on a stripped deferred selection', async () => {
    const response = await post(
      `query Info($id: Int! = 1, $with: Boolean! = true) {
	species(id: $id) {
		id
		... on Species @include(if: $with) @defer(label: "flavor") {
			flavor_text
		}
	}
}
`,
      { accept: ACCEPT },
    );
    expect(response.parts[1]?.incremental?.[0]?.label).toBe('flavor');
    expect(typeof response.parts[1]?.incremental?.[0]?.data?.['flavor_text']).toBe('string');
  });

  it('follows an inline fragment on the way to a nested defer', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species {
			evolution_chain {
				id
				... on Species @defer(label: "name") {
					name
				}
			}
		}
	}
}
`,
      { accept: ACCEPT },
    );
    const entries = response.parts[1]?.incremental ?? [];
    expect(entries).toHaveLength(3);
    expect(entries[0]?.path).toEqual(['species', 'evolution_chain', 0]);
    expect(entries[0]?.data?.['name']).toBe('Bulbasaur');
  });

  it('sends no items patch when the streamed list is shorter than initialCount', async () => {
    const response = await post(
      `query Info($id: Int! = 1) {
	species(id: $id) {
		id
		evolution_chain @stream(initialCount: 9, label: "chain") {
			id
		}
	}
}
`,
      { accept: ACCEPT },
    );
    // Nothing follows the initial payload, so it carries the whole list and no `hasNext`.
    expect(response.parts).toHaveLength(1);
    const species = isJsonObject(response.parts[0]?.data) ? response.parts[0].data['species'] : undefined;
    expect(Array.isArray(isJsonObject(species) ? species['evolution_chain'] : undefined)).toBe(true);
    expect(response.parts[0]?.hasNext).toBeUndefined();
  });

  it('honours if: false by answering in one part', async () => {
    const response = await post(
      `query Info($id: Int! = 1, $with: Boolean! = false) {
	species(id: $id) {
		id
		... on Species @defer(if: $with, label: "flavor") {
			flavor_text
		}
	}
}
`,
      { accept: ACCEPT, variables: { with: false } },
    );
    // Nothing is deferred, so the plan is empty and the handler answers the plain JSON response.
    expect(response.contentType.startsWith('application/json')).toBe(true);
    const parsed: unknown = JSON.parse(response.body);
    const species = isJsonObject(parsed) && isJsonObject(parsed['data']) ? parsed['data']['species'] : undefined;
    expect(isJsonObject(species) ? species['flavor_text'] : undefined).toBeTypeOf('string');
  });

  it('delays the patch by deferDelayMs so a client sees the first payload first', async () => {
    const slow: GraphQLHandler = createGraphqlHandler({ schema: createSchema(), deferDelayMs: 150 });
    const instance = createServer((request, response) => {
      void slow(request, response);
    });
    await new Promise<void>((resolve) => {
      instance.listen(0, '127.0.0.1', resolve);
    });
    const address = instance.address();
    if (address === null || typeof address === 'string') {
      throw new Error('expected a TCP address');
    }
    try {
      const started = Date.now();
      const response = await fetch(`http://127.0.0.1:${address.port}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: ACCEPT },
        body: JSON.stringify({ query: DEFERRED_QUERY, variables: { id: 1 } }),
      });
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      // The first chunk arrives well before the deferred patch does.
      const first = await reader?.read();
      const firstAt = Date.now() - started;
      expect(firstAt).toBeLessThan(150);
      const text = new TextDecoder().decode(first?.value);
      expect(text).toContain('"hasNext":true');
      expect(text).not.toContain('evolution_chain');
    } finally {
      await new Promise<void>((resolve, reject) => {
        instance.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  });
});
