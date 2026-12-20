/**
 * The local transport: the app's "server", resolved from the content module.
 *
 * The documentation app has no endpoint. Every document the compiler produced carries its normalized
 * `selection` (`spec/spec.md` §3.2), and this module executes that selection against the generated
 * content: fields are read from the content objects, arguments are parsed out of `keyRaw` (with
 * variables substituted), fragments are merged into the response the way a server would merge them,
 * and `__typename` comes from the content (or from the field's schema type when the content leaves it
 * out). The result is an ordinary {@link TransportResponse}, so the rest of the stack, the cache, the
 * masking, the local-first layer and the router loaders, cannot tell it apart from a network one.
 *
 * Nothing here touches the network, and nothing here reads a file: the content is a module import, so
 * a document is answered from the bundle the browser already has. That is what makes a page work with
 * the network off before the service worker is even considered, and it is why the service worker's
 * job is only the shell.
 *
 * The one mutation the schema declares, `recordProofWrite`, is the local-first proof's harness: it
 * records the write in this transport's own log and returns it, so a check can assert that a queued
 * write replayed exactly once. The log is per transport, never persisted, and never leaves the device.
 */

import type {
  FieldSpec,
  SubscriptionSelection,
  TransportFn,
  TransportRequest,
  TransportResponse,
  Variables,
} from '@flamme-graphql/runtime';

import {
  apiPackageBySlug,
  backlinksFor,
  errorCodeByCode,
  pageBySlug,
  site as siteContent,
  type ApiPackageContent,
  type BacklinkContent,
  type ErrorCodeContent,
  type PageContent,
  type SiteContent,
} from './content.js';

/** One write the harness recorded, in the order the transport saw it. */
export interface ProofWrite {
  readonly __typename: 'ProofWrite';
  readonly id: string;
  readonly note: string;
  readonly at: number;
}

/** One request the transport answered, for a check that counts them. */
export interface TransportRequestRecord {
  readonly operationName: string;
  readonly variables: Variables;
}

/** Where the transport reads the content from: the schema's root fields, plus the mutation. */
export interface DocsSource {
  readonly site: SiteContent;
  readonly page: (slug: string) => PageContent | null;
  readonly backlinks: (slug: string) => readonly BacklinkContent[];
  readonly errorCode: (code: string) => ErrorCodeContent | null;
  readonly apiPackage: (slug: string) => ApiPackageContent | null;
  readonly recordProofWrite: (id: string, note: string) => ProofWrite;
  /** Every write {@link DocsSource.recordProofWrite} has recorded, oldest first. */
  readonly writes: readonly ProofWrite[];
}

/** The two logs a proof reads off the app's own transport. */
export interface TransportLogs {
  /** Every request the transport answered, in order. A warm-cache check asserts this is empty. */
  readonly requests: readonly TransportRequestRecord[];
  /** Every `recordProofWrite` payload, in order. A replay check asserts this has one entry. */
  readonly writes: readonly ProofWrite[];
}

/**
 * The logs of a transport this module built, or `null` for one it did not (a test double, a network
 * transport). A `WeakMap` rather than properties on the function, so nothing has to be asserted into
 * a function type and a transport this module did not build simply has no logs.
 */
const LOGS = new WeakMap<TransportFn, TransportLogs>();

/** The logs of a local transport, or `null`. */
export function transportLogs(transport: TransportFn): TransportLogs | null {
  return LOGS.get(transport) ?? null;
}

/** An empty source: the content module plus a private write log. */
export function createDocsSource(now: () => number = Date.now): DocsSource {
  const writes: ProofWrite[] = [];
  return {
    site: siteContent,
    page: pageBySlug,
    backlinks: backlinksFor,
    errorCode: errorCodeByCode,
    apiPackage: apiPackageBySlug,
    recordProofWrite: (id: string, note: string): ProofWrite => {
      const write: ProofWrite = { __typename: 'ProofWrite', id, note, at: now() };
      writes.push(write);
      return write;
    },
    writes,
  };
}

/** Parses `page(slug: $slug)` into the field's name and its argument values. */
export function parseFieldKey(
  keyRaw: string,
  variables: Variables,
): { readonly name: string; readonly args: Readonly<Record<string, unknown>> } {
  const open = keyRaw.indexOf('(');
  if (open === -1) {
    return { name: keyRaw, args: {} };
  }
  const close = keyRaw.lastIndexOf(')');
  const text = keyRaw.slice(open + 1, close === -1 ? undefined : close);
  return { name: keyRaw.slice(0, open), args: parseArguments(text, variables) };
}

/**
 * The argument list of one field, as data.
 *
 * The subset a Flamme document can put in front of a transport: variables (`$slug`), strings, numbers,
 * booleans, `null`, lists, objects and enum-ish bare words. There is no expression to evaluate and no
 * default to apply; a variable that was not sent is `null`, which is what the schema's own nullability
 * then decides about.
 */
export function parseArguments(text: string, variables: Variables): Record<string, unknown> {
  let index = 0;
  const args: Record<string, unknown> = {};
  const skip = (): void => {
    while (index < text.length && /[\s,]/.test(text[index] ?? '')) index += 1;
  };
  const name = (): string => {
    skip();
    const start = index;
    while (index < text.length && /[A-Za-z0-9_]/.test(text[index] ?? '')) index += 1;
    return text.slice(start, index);
  };
  const value = (): unknown => {
    skip();
    const head = text[index];
    if (head === '$') {
      index += 1;
      return variables[name()] ?? null;
    }
    if (head === '"' || head === "'") {
      index += 1;
      let string = '';
      while (index < text.length && text[index] !== head) {
        string += text[index];
        index += 1;
      }
      index += 1;
      return string;
    }
    if (head === '[') {
      index += 1;
      const list: unknown[] = [];
      skip();
      while (index < text.length && text[index] !== ']') {
        list.push(value());
        skip();
      }
      index += 1;
      return list;
    }
    if (head === '{') {
      index += 1;
      const object: Record<string, unknown> = {};
      skip();
      while (index < text.length && text[index] !== '}') {
        const key = name();
        skip();
        if (text[index] === ':') index += 1;
        object[key] = value();
        skip();
      }
      index += 1;
      return object;
    }
    const start = index;
    while (index < text.length && !/[\s,\]}[]/.test(text[index] ?? '')) index += 1;
    const raw = text.slice(start, index);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw === 'null') return null;
    const numeric = Number(raw);
    return raw !== '' && Number.isFinite(numeric) ? numeric : raw;
  };
  skip();
  while (index < text.length) {
    const key = name();
    skip();
    if (text[index] === ':') index += 1;
    args[key] = value();
    skip();
  }
  return args;
}

/** The object a root field is resolved against. A function value is a resolver and is called. */
type Source = Readonly<Record<string, unknown>>;

/** `true` for a plain object: not `null`, not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isResolver(value: unknown): value is (args: Readonly<Record<string, unknown>>) => unknown {
  return typeof value === 'function';
}

/** One field's value: read it, call it when it is a resolver, then narrow it by its own selection. */
function fieldValue(spec: FieldSpec, source: Source, variables: Variables): unknown {
  const { name, args } = parseFieldKey(spec.keyRaw, variables);
  if (name === '__typename') {
    return source['__typename'] ?? spec.type;
  }
  const raw = source[name];
  const value = isResolver(raw) ? raw(args) : raw;
  if (value === null || value === undefined) {
    return null;
  }
  if (spec.selection !== undefined) {
    return walk(spec.selection, value, variables);
  }
  return value;
}

/**
 * A selection resolved against one value: the fields, in the document's own response keys.
 *
 * The compiler merges every fragment spread's fields into the enclosing selection (`visible: false`
 * marks the ones that came from a spread), and `selection.fragments` carries only the metadata the
 * cache's writer needs, so there is nothing to merge here: a response is the field map, exactly as a
 * GraphQL server would answer.
 */
function walk(selection: SubscriptionSelection, value: unknown, variables: Variables): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => walk(selection, item, variables));
  }
  if (!isRecord(value)) {
    return value;
  }
  const source: Source = value;
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(selection.fields ?? {})) {
    out[key] = fieldValue(spec, source, variables);
  }
  return out;
}

/** The root object of a query: the schema's fields, each resolving into the content. */
function queryRoot(source: DocsSource): Source {
  return {
    __typename: 'Query',
    site: source.site,
    page: (args: Readonly<Record<string, unknown>>): PageContent | null =>
      source.page(typeof args['slug'] === 'string' ? args['slug'] : ''),
    backlinks: (args: Readonly<Record<string, unknown>>): readonly BacklinkContent[] =>
      source.backlinks(typeof args['slug'] === 'string' ? args['slug'] : ''),
    errorCode: (args: Readonly<Record<string, unknown>>): ErrorCodeContent | null =>
      source.errorCode(typeof args['code'] === 'string' ? args['code'] : ''),
    apiPackage: (args: Readonly<Record<string, unknown>>): ApiPackageContent | null =>
      source.apiPackage(typeof args['slug'] === 'string' ? args['slug'] : ''),
  };
}

/** The root object of a mutation: the harness write. */
function mutationRoot(source: DocsSource): Source {
  return {
    __typename: 'Mutation',
    recordProofWrite: (args: Readonly<Record<string, unknown>>): ProofWrite =>
      source.recordProofWrite(
        typeof args['id'] === 'string' ? args['id'] : '',
        typeof args['note'] === 'string' ? args['note'] : '',
      ),
  };
}

/**
 * The transport `createDocsClient` installs. Every request is answered from `source`; a root field the
 * content knows nothing about is a GraphQL error rather than a silent `null`, so a document that
 * outgrows the schema fails loudly in the app and in `test/checks.test.ts`.
 */
export function createLocalTransport(source: DocsSource = createDocsSource()): TransportFn {
  const requests: TransportRequestRecord[] = [];
  const transport: TransportFn = async (request: TransportRequest): Promise<TransportResponse> => {
    requests.push({ operationName: request.operationName, variables: request.variables });
    const artifact = request.artifact;
    const root = artifact.rootType === 'Mutation' ? mutationRoot(source) : queryRoot(source);
    const unknown = Object.keys(artifact.selection.fields ?? {}).filter(
      (field) => field !== '__typename' && !(field in root),
    );
    if (unknown.length > 0) {
      return {
        data: null,
        errors: [
          {
            message: `the local transport has no resolver for ${unknown.join(', ')} on ${artifact.rootType}`,
          },
        ],
      };
    }
    const data = walk(artifact.selection, root, request.variables);
    return { data: isRecord(data) ? data : null };
  };
  LOGS.set(transport, { requests, writes: source.writes });
  return transport;
}
