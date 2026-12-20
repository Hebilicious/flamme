import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  marshalInputs,
  type Artifact,
  type ScalarCodecs,
  type TransportRequest,
} from '../src/index.js';
import {
  marshalScalarValue,
  marshalVariableValue,
  mergeScalars,
  unmarshalScalarValue,
} from '../src/scalars.js';

interface EventItem {
  readonly id: string;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly checkpoints: readonly (Date | null)[];
  readonly amount: bigint;
  readonly meta: {
    readonly recordedAt: Date;
    readonly tags: readonly string[];
  } | null;
}

interface EventQueryData {
  readonly events: readonly EventItem[];
}

interface EventFragmentData {
  readonly id: string;
  readonly startsAt: Date;
  readonly amount: bigint;
}

const SCALARS: ScalarCodecs = {
  DateTime: {
    marshal: (value: Date) => value.toISOString(),
    unmarshal: (value: string) => new Date(value),
  },
  BigInt: {
    marshal: (value: bigint) => value.toString(),
    unmarshal: (value: string) => BigInt(value),
  },
};

function eventQueryArtifact(embedScalars = true): Artifact<'query', EventQueryData> {
  return {
    name: 'Events',
    kind: 'query',
    hash: 'events-hash-1',
    raw: 'query Events($since: DateTime! = "2026-01-01T00:00:00.000Z", $filter: EventFilter, $dates: [DateTime]) { events(since: $since, filter: $filter, dates: $dates) { __typename id startsAt endsAt checkpoints amount meta { recordedAt tags } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    ...(embedScalars ? { scalars: SCALARS } : {}),
    input: {
      fields: {
        since: 'DateTime!',
        filter: 'EventFilter',
        dates: '[DateTime]',
      },
      types: {
        EventFilter: {
          after: 'DateTime',
          range: 'DateRangeInput',
          minAmount: 'BigInt',
          buckets: '[[BigInt!]]',
        },
        DateRangeInput: {
          start: 'DateTime!',
          end: 'DateTime',
        },
      },
      defaults: {
        since: '2026-01-01T00:00:00.000Z',
      },
      runtimeScalars: {},
    },
    selection: {
      fields: {
        events: {
          type: 'Event',
          modifiers: '[Event!]!',
          keyRaw: 'events(since: $since, filter: $filter, dates: $dates)',
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              startsAt: {
                type: 'DateTime',
                modifiers: 'DateTime!',
                keyRaw: 'startsAt',
                visible: true,
              },
              endsAt: {
                type: 'DateTime',
                modifiers: 'DateTime',
                keyRaw: 'endsAt',
                nullable: true,
                visible: true,
              },
              checkpoints: {
                type: 'DateTime',
                modifiers: '[DateTime]!',
                keyRaw: 'checkpoints',
                visible: true,
              },
              amount: { type: 'BigInt', modifiers: 'BigInt!', keyRaw: 'amount', visible: true },
              meta: {
                type: 'EventMeta',
                modifiers: 'EventMeta',
                keyRaw: 'meta',
                nullable: true,
                visible: true,
                selection: {
                  scalarKeys: ['recordedAt', 'tags'],
                  fields: {
                    recordedAt: {
                      type: 'DateTime',
                      modifiers: 'DateTime!',
                      keyRaw: 'recordedAt',
                      visible: true,
                    },
                    tags: {
                      type: 'String',
                      modifiers: '[String!]!',
                      keyRaw: 'tags',
                      visible: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function updateEventMutationArtifact(): Artifact<'mutation'> {
  return {
    name: 'UpdateEvent',
    kind: 'mutation',
    hash: 'update-event-hash-1',
    raw: 'mutation UpdateEvent($id: ID!, $startsAt: DateTime!, $amount: BigInt!) { updateEvent(id: $id, startsAt: $startsAt, amount: $amount) { __typename id startsAt amount } }',
    rootType: 'Mutation',
    stripVariables: [],
    pluginData: {},
    scalars: SCALARS,
    input: {
      fields: {
        id: 'ID!',
        startsAt: 'DateTime!',
        amount: 'BigInt!',
      },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    selection: {
      fields: {
        updateEvent: {
          type: 'Event',
          modifiers: 'Event!',
          keyRaw: 'updateEvent(id: $id, startsAt: $startsAt, amount: $amount)',
          visible: true,
          selection: {
            scalarKeys: ['__typename', 'id', 'startsAt', 'amount'],
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              startsAt: {
                type: 'DateTime',
                modifiers: 'DateTime!',
                keyRaw: 'startsAt',
                visible: true,
              },
              amount: { type: 'BigInt', modifiers: 'BigInt!', keyRaw: 'amount', visible: true },
            },
          },
        },
      },
    },
  };
}

function eventFragmentArtifact(): Artifact<'fragment', EventFragmentData> {
  return {
    name: 'EventTimes',
    kind: 'fragment',
    hash: 'event-times-frag-1',
    raw: 'fragment EventTimes on Event { __typename id startsAt amount }',
    rootType: 'Event',
    stripVariables: [],
    pluginData: {},
    scalars: SCALARS,
    selection: {
      scalarKeys: ['__typename', 'id', 'startsAt', 'amount'],
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        startsAt: { type: 'DateTime', modifiers: 'DateTime!', keyRaw: 'startsAt', visible: true },
        amount: { type: 'BigInt', modifiers: 'BigInt!', keyRaw: 'amount', visible: true },
      },
    },
  };
}

describe('custom scalar marshalling and unmarshalling (FLM-72)', () => {
  it('marshals top-level, nested input, list, and nullable variables while preserving AST wire defaults', () => {
    const artifact = eventQueryArtifact();
    const start = new Date('2026-03-01T12:00:00.000Z');
    const after = new Date('2026-02-01T00:00:00.000Z');

    const withDefault = marshalInputs(artifact, {
      filter: {
        after,
        range: { start, end: null },
        minAmount: 9007199254740993n,
        buckets: [[10n, 20n], null],
      },
      dates: [start, null],
    });

    expect(withDefault).toEqual({
      since: '2026-01-01T00:00:00.000Z',
      filter: {
        after: '2026-02-01T00:00:00.000Z',
        range: { start: '2026-03-01T12:00:00.000Z', end: null },
        minAmount: '9007199254740993',
        buckets: [['10', '20'], null],
      },
      dates: ['2026-03-01T12:00:00.000Z', null],
    });

    const explicitSince = marshalInputs(artifact, {
      since: start,
      filter: null,
    });
    expect(explicitSince).toEqual({
      since: '2026-03-01T12:00:00.000Z',
      filter: null,
    });
  });

  it('unmarshals inbound responses across fields, lists, nulls, embedded objects, and SSR hydration snapshots', async () => {
    const requests: TransportRequest[] = [];
    const artifact = eventQueryArtifact();
    const since = new Date('2026-04-01T00:00:00.000Z');

    const serverClient = createClient({
      keys: { Event: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            events: [
              {
                __typename: 'Event',
                id: 'e1',
                startsAt: '2026-05-01T10:30:00.000Z',
                endsAt: null,
                checkpoints: ['2026-05-01T11:00:00.000Z', null],
                amount: '9007199254740999',
                meta: {
                  recordedAt: '2026-05-01T09:00:00.000Z',
                  tags: ['launch'],
                },
              },
            ],
          },
        });
      },
    });

    const result = await serverClient.query(artifact, {
      variables: { since },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.variables).toEqual({ since: '2026-04-01T00:00:00.000Z' });

    const event = result.data?.events[0];
    expect(event?.startsAt).toBeInstanceOf(Date);
    expect(event?.startsAt.toISOString()).toBe('2026-05-01T10:30:00.000Z');
    expect(event?.endsAt).toBeNull();
    expect(event?.checkpoints[0]).toBeInstanceOf(Date);
    expect(event?.checkpoints[0]?.toISOString()).toBe('2026-05-01T11:00:00.000Z');
    expect(event?.checkpoints[1]).toBeNull();
    expect(event?.amount).toBe(9007199254740999n);
    expect(event?.meta?.recordedAt).toBeInstanceOf(Date);
    expect(event?.meta?.recordedAt.toISOString()).toBe('2026-05-01T09:00:00.000Z');

    const serialized = serverClient.cache.serializeJSON();
    serverClient.dispose();

    const browserClient = createClient({
      keys: { Event: ['id'] },
      fetch: () => Promise.reject(new Error('should not hit network after hydration')),
    });
    browserClient.cache.hydrateJSON(serialized);

    const hydrated = browserClient.readQuery(artifact, { since });
    const hydratedEvent = hydrated.data?.events[0];
    expect(hydratedEvent?.startsAt).toBeInstanceOf(Date);
    expect(hydratedEvent?.startsAt.toISOString()).toBe('2026-05-01T10:30:00.000Z');
    expect(hydratedEvent?.amount).toBe(9007199254740999n);
    expect(hydratedEvent?.meta?.recordedAt).toBeInstanceOf(Date);

    const frag = browserClient.readFragment(eventFragmentArtifact(), {
      parent: 'Event:e1',
      variables: {},
    });
    expect(frag.data?.startsAt).toBeInstanceOf(Date);
    expect(frag.data?.startsAt.toISOString()).toBe('2026-05-01T10:30:00.000Z');
    expect(frag.data?.amount).toBe(9007199254740999n);

    browserClient.dispose();
  });

  it('reuses unmarshalled object identity across repeated reads when wire value is unchanged', () => {
    const unmarshal = vi.fn<(value: string) => Date>((value) => new Date(value));
    const client = createClient({
      keys: { Event: ['id'] },
      scalars: { DateTime: { unmarshal } },
      fetch: () => Promise.resolve({ data: {} }),
    });
    const frag = { ...eventFragmentArtifact(), scalars: undefined };
    client.cache.write({
      selection: frag.selection,
      parent: 'Event:1',
      data: {
        __typename: 'Event',
        id: '1',
        startsAt: '2026-06-01T00:00:00.000Z',
        amount: '42',
      },
      variables: {},
    });

    const first = client.cache.read<{ readonly startsAt: Date }>({
      selection: frag.selection,
      parent: 'Event:1',
    });
    const second = client.cache.read<{ readonly startsAt: Date }>({
      selection: frag.selection,
      parent: 'Event:1',
      previous: first.data,
    });
    expect(second.data?.startsAt).toBe(first.data?.startsAt);
    expect(unmarshal).toHaveBeenCalledTimes(1);
    client.dispose();
  });

  it('marshals optimistic mutation payloads into wire storage and unmarshals them on read', async () => {
    let resolveMutation!: (value: { data: Record<string, unknown> }) => void;
    let markFetchCalled!: () => void;
    const fetchCalled = new Promise<void>((resolve) => {
      markFetchCalled = resolve;
    });
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { Event: ['id'] },
      fetch: (request) => {
        requests.push(request);
        markFetchCalled();
        return new Promise((resolve) => {
          resolveMutation = resolve;
        });
      },
    });

    const mutation = updateEventMutationArtifact();
    const frag = eventFragmentArtifact();
    const optimisticDate = new Date('2026-07-01T08:00:00.000Z');
    const pending = client.mutate(mutation, {
      variables: { id: 'e9', startsAt: optimisticDate, amount: 777n },
      optimistic: {
        updateEvent: {
          __typename: 'Event',
          id: 'e9',
          startsAt: optimisticDate,
          amount: 777n,
        },
      },
    });

    await fetchCalled;
    expect(client.cache.storage.get('Event:e9', 'startsAt')).toBe('2026-07-01T08:00:00.000Z');
    expect(client.cache.storage.get('Event:e9', 'amount')).toBe('777');
    const optimisticRead = client.readFragment(frag, { parent: 'Event:e9', variables: {} });
    expect(optimisticRead.data?.startsAt).toBeInstanceOf(Date);
    expect(optimisticRead.data?.startsAt.toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(optimisticRead.data?.amount).toBe(777n);

    resolveMutation({
      data: {
        updateEvent: {
          __typename: 'Event',
          id: 'e9',
          startsAt: '2026-07-01T09:00:00.000Z',
          amount: '888',
        },
      },
    });
    await pending;

    expect(requests[0]?.variables).toEqual({
      id: 'e9',
      startsAt: '2026-07-01T08:00:00.000Z',
      amount: '777',
    });
    const confirmed = client.readFragment(frag, { parent: 'Event:e9', variables: {} });
    expect(confirmed.data?.startsAt.toISOString()).toBe('2026-07-01T09:00:00.000Z');
    expect(confirmed.data?.amount).toBe(888n);
    client.dispose();
  });

  it('lets client-level scalars override artifact-level codecs', async () => {
    const artifact = eventQueryArtifact(false);
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { Event: ['id'] },
      scalars: SCALARS,
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            events: [
              {
                __typename: 'Event',
                id: 'e2',
                startsAt: '2026-08-01T00:00:00.000Z',
                endsAt: null,
                checkpoints: [],
                amount: '123',
                meta: null,
              },
            ],
          },
        });
      },
    });

    const result = await client.query(artifact, {
      variables: { since: new Date('2026-08-01T00:00:00.000Z') },
    });
    expect(requests[0]?.variables).toEqual({ since: '2026-08-01T00:00:00.000Z' });
    const event = result.data?.events[0];
    expect(event?.startsAt).toBeInstanceOf(Date);
    expect(event?.amount).toBe(123n);
    client.dispose();
  });

  it('never double-marshals custom scalars on mutation fallback or store resend', async () => {
    const marshalCalls: unknown[] = [];
    const strictScalars: ScalarCodecs = {
      ...SCALARS,
      DateTime: {
        marshal: (value: Date): string => {
          marshalCalls.push(value);
          return value.toISOString();
        },
        unmarshal: (value: string): Date => new Date(value),
      },
    };

    const mutation: Artifact<'mutation'> = {
      ...updateEventMutationArtifact(),
      scalars: strictScalars,
    };
    const query: Artifact<'query', EventQueryData> = {
      ...eventQueryArtifact(false),
      scalars: strictScalars,
    };

    let queryCalls = 0;
    let onSecondQuery: (() => void) | undefined;
    const secondQueryDone = new Promise<void>((resolve) => {
      onSecondQuery = resolve;
    });
    const client = createClient({
      keys: { Event: ['id'] },
      fetch: (request) => {
        if (request.operationName === 'UpdateEvent') {
          return Promise.resolve({
            data: null,
            errors: [{ message: 'validation failed' }],
          });
        }
        queryCalls += 1;
        if (queryCalls === 2) {
          onSecondQuery?.();
        }
        return Promise.resolve({
          data: {
            events: [
              {
                __typename: 'Event',
                id: 'e10',
                startsAt: '2026-09-01T00:00:00.000Z',
                endsAt: null,
                checkpoints: [],
                amount: '10',
                meta: null,
              },
            ],
          },
        });
      },
    });

    const when = new Date('2026-09-01T00:00:00.000Z');
    await expect(
      client.mutate(mutation, {
        variables: { id: 'e10', startsAt: when, amount: 10n },
      }),
    ).rejects.toEqual([{ message: 'validation failed' }]);
    expect(marshalCalls).toEqual([when]);

    marshalCalls.length = 0;
    const store = client.observe({
      artifact: query,
      variables: { since: when },
      policy: 'CacheOrNetwork',
    });
    const off = store.subscribe(() => {});
    await store.send({ variables: { since: when }, policy: 'CacheOrNetwork' });
    expect(queryCalls).toBe(1);

    client.cache.clearData();
    await secondQueryDone;
    expect(queryCalls).toBe(2);
    expect(marshalCalls.every((entry) => entry instanceof Date)).toBe(true);

    off();
    client.dispose();
  });

  it('covers mergeScalars and low-level codec helpers for lists, nulls, partial codecs, and structural wire reuse', () => {
    expect(mergeScalars(undefined, undefined)).toBeUndefined();
    expect(mergeScalars({}, {})).toBeUndefined();
    const base: ScalarCodecs = {
      DateTime: { marshal: (v: Date) => v.toISOString() },
    };
    const override: ScalarCodecs = {
      DateTime: { unmarshal: (v: string) => new Date(v) },
      BigInt: { unmarshal: (v: string) => BigInt(v) },
    };
    expect(mergeScalars(base, undefined)).toBe(base);
    expect(mergeScalars(undefined, override)).toBe(override);
    const merged = mergeScalars(base, override);
    expect(merged?.DateTime?.marshal).toBe(base.DateTime?.marshal);
    expect(merged?.DateTime?.unmarshal).toBe(override.DateTime?.unmarshal);
    expect(merged?.BigInt?.unmarshal).toBe(override.BigInt?.unmarshal);

    const d = new Date('2026-10-01T00:00:00.000Z');
    expect(marshalVariableValue(d, '[DateTime!]!', {}, SCALARS)).toBe('2026-10-01T00:00:00.000Z');
    const unchangedInput = { known: 'plain', extra: 123 };
    expect(
      marshalVariableValue(unchangedInput, 'Filter', { Filter: { known: 'String' } }, SCALARS),
    ).toBe(unchangedInput);
    expect(marshalVariableValue(d, 'Filter', { Filter: { known: 'String' } }, SCALARS)).toBe(d);
    expect(marshalVariableValue(['plain'], '[String!]', {}, SCALARS)).toEqual(['plain']);
    expect(marshalVariableValue(d, 'DateTime', {}, override)).toBe(d);

    expect(marshalScalarValue(null, 'DateTime', 'DateTime', SCALARS)).toBeNull();
    expect(marshalScalarValue(d, 'Unknown', 'Unknown', SCALARS)).toBe(d);
    expect(marshalScalarValue([d, null], 'DateTime', '[DateTime]!', SCALARS)).toEqual([
      '2026-10-01T00:00:00.000Z',
      null,
    ]);
    expect(marshalScalarValue(d, 'DateTime', '[DateTime!]!', SCALARS)).toBe(
      '2026-10-01T00:00:00.000Z',
    );

    const jsonCodec: ScalarCodecs = {
      JSON: {
        unmarshal: (value: unknown) => ({ wrapped: value }),
      },
    };
    expect(unmarshalScalarValue(undefined, 'JSON', 'JSON', jsonCodec)).toBeUndefined();
    expect(unmarshalScalarValue('x', 'Unknown', 'Unknown', jsonCodec)).toBe('x');
    expect(unmarshalScalarValue('x', 'DateTime', 'DateTime', base)).toBe('x');

    const wireObj = { a: [1, 2], b: { c: 3 } };
    const firstObj = unmarshalScalarValue(wireObj, 'JSON', 'JSON', jsonCodec);
    const sameObj = unmarshalScalarValue(
      { a: [1, 2], b: { c: 3 } },
      'JSON',
      'JSON',
      jsonCodec,
      firstObj,
    );
    const diffObj = unmarshalScalarValue(
      { a: [1, 3], b: { c: 3 } },
      'JSON',
      'JSON',
      jsonCodec,
      firstObj,
    );
    const diffKeysObj = unmarshalScalarValue({ a: [1, 2] }, 'JSON', 'JSON', jsonCodec, firstObj);
    expect(sameObj).toBe(firstObj);
    expect(diffObj).not.toBe(firstObj);
    expect(diffKeysObj).not.toBe(firstObj);

    const firstList = unmarshalScalarValue(
      ['2026-10-01T00:00:00.000Z', null],
      'DateTime',
      '[DateTime]!',
      SCALARS,
    );
    const sameList = unmarshalScalarValue(
      ['2026-10-01T00:00:00.000Z', null],
      'DateTime',
      '[DateTime]!',
      SCALARS,
      firstList,
    );
    const changedList = unmarshalScalarValue(
      ['2026-10-02T00:00:00.000Z', null],
      'DateTime',
      '[DateTime]!',
      SCALARS,
      firstList,
    );
    expect(sameList).toBe(firstList);
    expect(changedList).not.toBe(firstList);
    const singleCoerced = unmarshalScalarValue(
      '2026-10-01T00:00:00.000Z',
      'DateTime',
      '[DateTime!]!',
      SCALARS,
    );
    expect(singleCoerced).toBeInstanceOf(Date);
  });
});
