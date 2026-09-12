/**
 * The public runtime error taxonomy (§12.1, §12.2).
 *
 * Every class extends `HoudiniRuntimeError` so a caller can catch the family, sets its own `name`,
 * and carries its `HVxxxx` code as a literal field so tests and callers assert the taxonomy rather
 * than the message text. `hint` is the one line naming the concrete fix and is supplied by the
 * throwing site; it is absent (not `undefined`) when there is none, so `'hint' in error` is a
 * meaningful check.
 *
 * Constructors take the message first, then the code-specific fields, then the shared options: the
 * message is the log line, the fields are what a program switches on.
 */
import type { RecordId } from './artifact.js';

export interface HoudiniRuntimeErrorOptions {
  /** One line naming the concrete fix. */
  readonly hint?: string;
  /** The underlying failure, kept for logs; never serialized into a `QueryResult`. */
  readonly cause?: unknown;
}

export abstract class HoudiniRuntimeError extends Error {
  /** The `HVxxxx` code of this error family, as a literal type on every concrete class. */
  abstract readonly code: `HV${number}`;

  /** One line naming the concrete fix; absent when the throwing site has none. */
  declare readonly hint?: string;

  protected constructor(message: string, options: HoudiniRuntimeErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    if (options.hint !== undefined) {
      this.hint = options.hint;
    }
  }
}

/** HV3001: the transport rejected before a response existed. */
export class NetworkError extends HoudiniRuntimeError {
  readonly code = 'HV3001';
  declare readonly cause?: unknown;

  constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

/** HV3002: a non-2xx response. `status` is the HTTP status, `body` the raw text. */
export class HttpError extends HoudiniRuntimeError {
  readonly code = 'HV3002';
  readonly status: number;
  readonly body: string;

  constructor(message: string, status: number, body: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
  }
}

/** HV3003: 2xx with a body that is not JSON, or an `errors`-only body with no `data` key. */
export class GraphQLHttpError extends HoudiniRuntimeError {
  readonly code = 'HV3003';
  readonly status: number;
  readonly body: string;

  constructor(message: string, status: number, body: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'GraphQLHttpError';
    this.status = status;
    this.body = body;
  }
}

/** HV3004: the subscription transport errored or closed before `complete`. */
export class SubscriptionTransportError extends HoudiniRuntimeError {
  readonly code = 'HV3004';

  constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'SubscriptionTransportError';
  }
}

/** HV4001: a payload had no value for any configured key field (dev only; see §6.3 for the fallback). */
export class MissingRecordError extends HoudiniRuntimeError {
  readonly code = 'HV4001';
  readonly type: string;

  constructor(message: string, type: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'MissingRecordError';
    this.type = type;
  }
}

/** HV4002: `useFragment` was handed a reference whose ` $fragments` lacks the fragment. */
export class MissingFragmentSpreadError extends HoudiniRuntimeError {
  readonly code = 'HV4002';
  readonly fragment: string;
  readonly parent: RecordId;

  constructor(message: string, fragment: string, parent: RecordId, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'MissingFragmentSpreadError';
    this.fragment = fragment;
    this.parent = parent;
  }
}

/** HV4003: a `@list` operation named a list that was never registered. */
export class UnknownListError extends HoudiniRuntimeError {
  readonly code = 'HV4003';
  readonly list: string;

  constructor(message: string, list: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'UnknownListError';
    this.list = list;
  }
}

/** HV4004: a page request on an artifact with no `refetch` spec. */
export class UnknownPaginationError extends HoudiniRuntimeError {
  readonly code = 'HV4004';
  readonly artifact: string;

  constructor(message: string, artifact: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'UnknownPaginationError';
    this.artifact = artifact;
  }
}

/** HV4005: `hydrate` saw an unknown snapshot version or a different compiler major. */
export class SnapshotVersionMismatchError extends HoudiniRuntimeError {
  readonly code = 'HV4005';
  readonly found: number;
  readonly expected = 1;

  constructor(message: string, found: number, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'SnapshotVersionMismatchError';
    this.found = found;
  }
}

/** HV4006: any store call after `client.dispose()`. Throws in every build. */
export class ClientDisposedError extends HoudiniRuntimeError {
  readonly code = 'HV4006';

  constructor(message: string, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'ClientDisposedError';
  }
}

/** HV4007: a read of a field that masking excluded. Throws in DEV; returns `undefined` in production. */
export class MaskedFieldReadError extends HoudiniRuntimeError {
  readonly code = 'HV4007';
  readonly field: string;
  readonly recordId: RecordId;

  constructor(message: string, field: string, recordId: RecordId, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'MaskedFieldReadError';
    this.field = field;
    this.recordId = recordId;
  }
}

/** HV4008: a write into a frozen snapshot. Throws in every build. */
export class FrozenSnapshotError extends HoudiniRuntimeError {
  readonly code = 'HV4008';
  readonly recordId: RecordId;

  constructor(message: string, recordId: RecordId, options: HoudiniRuntimeErrorOptions = {}) {
    super(message, options);
    this.name = 'FrozenSnapshotError';
    this.recordId = recordId;
  }
}
