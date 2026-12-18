/**
 * `@flamme-graphql/local/envelop` — the receipt contract of `@flamme-graphql/local/server` as an envelop plugin,
 * for GraphQL Yoga and any other envelop-based server.
 *
 * ```ts
 * const yoga = createYoga({
 *   schema,
 *   plugins: [useIdempotency({ store, scope: (context) => context.user.id })],
 * })
 * ```
 *
 * The plugin wraps the execution of a mutation whose request carries `extensions.idempotencyKey`.
 * It runs the execution inside the store's transaction, with the transaction-scoped context as the
 * `contextValue`, so the resolvers' writes and the receipt commit together. A refusal is answered as
 * a GraphQL error whose `extensions.http.status` Yoga sends as the response status (404, 422 or
 * 409, {@link IDEMPOTENCY_REFUSALS}), which is what the local-first queue reads.
 *
 * `@envelop/core` and `graphql` are optional peers of `@flamme-graphql/local`: an app that does not import
 * this entry installs neither.
 */
import type { Plugin } from '@envelop/core';
import {
  GraphQLError,
  OperationTypeNode,
  getOperationAST,
  print,
  valueFromASTUntyped,
} from 'graphql';
import type { DocumentNode, OperationDefinitionNode, Source } from 'graphql';

import { isRecord } from './protocol.js';
import { fingerprintOf, readIdempotency, refusalOf, runIdempotent } from './server.js';
import type { ReceiptResult, ReceiptStore } from './server.js';

export { IDEMPOTENCY_REFUSALS } from './protocol.js';

/** What {@link useIdempotency} needs. */
export interface IdempotencyPluginOptions<Context, TransactionContext = Context> {
  /** The application's receipt store; its transaction is the mutation's transaction. */
  readonly store: ReceiptStore<Context, TransactionContext>;
  /**
   * The stable id of the user the request is authenticated as, never a session id. A request with
   * no user returns the scope the server keeps anonymous receipts under.
   */
  readonly scope: (context: Context) => string | Promise<string>;
  /**
   * The request's `extensions`. Default: GraphQL Yoga's `context.params.extensions`. A server
   * built on envelop without Yoga passes its own reader.
   */
  readonly extensions?: (context: Context) => unknown;
}

/** Yoga's request parameters on the context: `params.extensions`. */
function yogaExtensions(context: unknown): unknown {
  if (!isRecord(context)) {
    return undefined;
  }
  const params = context['params'];
  return isRecord(params) ? params['extensions'] : undefined;
}

/** `true` for a document node, the only `args.document` this plugin reads. */
function isDocument(value: unknown): value is DocumentNode {
  return isRecord(value) && value['kind'] === 'Document' && Array.isArray(value['definitions']);
}

/** An execution result the receipt can hold; a streamed result cannot be one. */
function toReceiptResult(value: unknown): ReceiptResult {
  if (!isRecord(value) || Symbol.asyncIterator in value) {
    throw new GraphQLError('An idempotent mutation must answer one result, not a stream.');
  }
  const errors = value['errors'];
  return {
    ...(value['data'] === undefined ? {} : { data: value['data'] }),
    ...(Array.isArray(errors) ? { errors } : {}),
  };
}

/**
 * The result a refusal is answered with: one error that carries its code and HTTP status, and the
 * same status and code in the result's own `extensions`.
 *
 * Yoga reads `extensions.http.status` from the result without an `instanceof` check, so the status
 * reaches the client even when the server loads two copies of `graphql` (a bundler resolving the
 * `module` entry for this package and the CommonJS one for Yoga), where Yoga masks the error itself
 * as an unexpected one. The client parks on the status and recognises the code in either place.
 */
function refusalResult(kind: 'missing' | 'conflict' | 'user'): ReceiptResult & {
  readonly extensions: Readonly<Record<string, unknown>>;
} {
  const refusal = refusalOf(kind);
  return {
    errors: [
      new GraphQLError(refusal.message, {
        extensions: { code: refusal.code, http: { status: refusal.status } },
      }),
    ],
    extensions: { code: refusal.code, http: { status: refusal.status } },
  };
}

/**
 * A receipt's errors as GraphQL errors again.
 *
 * A receipt read back from a database went through JSON, so its errors are plain objects, and Yoga
 * masks anything that is not a `GraphQLError` as an unexpected error. The message, the path and the
 * extensions are kept, and the source locations are rebuilt against the replaying request's own
 * document (Yoga derives an error's locations from its source and positions, never from a stored
 * list), so a replay answers what the first attempt answered.
 */
function replayedResult(result: ReceiptResult, source: Source | undefined): ReceiptResult {
  if (result.errors === undefined) {
    return result;
  }
  return {
    ...result,
    errors: result.errors.map((error) => {
      if (error instanceof GraphQLError || !isRecord(error)) {
        return error;
      }
      const message = typeof error['message'] === 'string' ? error['message'] : 'Unknown error.';
      const path = error['path'];
      const extensions = error['extensions'];
      const positions = source === undefined ? [] : positionsOf(source.body, error['locations']);
      return new GraphQLError(message, {
        ...(Array.isArray(path) ? { path: path.filter(isPathSegment) } : {}),
        ...(isRecord(extensions) ? { extensions } : {}),
        ...(source === undefined || positions.length === 0 ? {} : { source, positions }),
      });
    }),
  };
}

/** The character offsets of stored `{ line, column }` locations in a document's text. */
function positionsOf(body: string, locations: unknown): number[] {
  if (!Array.isArray(locations)) {
    return [];
  }
  const lines = body.split('\n');
  const positions: number[] = [];
  for (const location of locations) {
    const line = isRecord(location) ? location['line'] : undefined;
    const column = isRecord(location) ? location['column'] : undefined;
    if (typeof line !== 'number' || typeof column !== 'number' || line < 1 || line > lines.length) {
      continue;
    }
    const before = lines.slice(0, line - 1).reduce((total, text) => total + text.length + 1, 0);
    positions.push(before + column - 1);
  }
  return positions;
}

/** `true` for one segment of a GraphQL response path. */
function isPathSegment(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

/**
 * The variables an operation declares, each the request's value or else its declared default, so
 * one attempt has one fingerprint whether the client sent the defaults and left out undeclared
 * variables (today's marshalling) or not (an earlier release's raw variables).
 */
function declaredVariables(
  operation: OperationDefinitionNode,
  variables: Readonly<Record<string, unknown>> | null,
): Record<string, unknown> {
  const declared: Record<string, unknown> = {};
  for (const definition of operation.variableDefinitions ?? []) {
    const name = definition.variable.name.value;
    const value = variables?.[name];
    if (value !== undefined) {
      declared[name] = value;
    } else if (definition.defaultValue !== undefined) {
      declared[name] = valueFromASTUntyped(definition.defaultValue);
    }
  }
  return declared;
}

/**
 * The declared variables with every entry equal to its declared default removed: what an earlier
 * release's client sent when it relied on the default, so the receipt an earlier server stored for
 * that attempt still matches its retry. Removing an entry equal to its default does not change what
 * runs, so this cannot match a different mutation.
 */
function withoutDefaults(
  operation: OperationDefinitionNode,
  declared: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const sent: Record<string, unknown> = { ...declared };
  for (const definition of operation.variableDefinitions ?? []) {
    const name = definition.variable.name.value;
    if (
      definition.defaultValue !== undefined &&
      Object.hasOwn(sent, name) &&
      fingerprintOf('', null, { value: sent[name] }) ===
        fingerprintOf('', null, { value: valueFromASTUntyped(definition.defaultValue) })
    ) {
      delete sent[name];
    }
  }
  return sent;
}

/**
 * The envelop plugin: a keyed mutation runs at most once per `(scope, key)`, inside the store's
 * transaction, and a refusal is answered with its HTTP status.
 */
export function useIdempotency<
  // oxlint-disable-next-line typescript/no-explicit-any -- envelop's Plugin constrains its context to Record<string, any>, which an interface context such as Yoga's satisfies only through any
  Context extends Record<string, any>,
  TransactionContext = Context,
>(options: IdempotencyPluginOptions<Context, TransactionContext>): Plugin<Context> {
  const readExtensions = options.extensions ?? yogaExtensions;
  return {
    onExecute({ args, executeFn, setExecuteFn }) {
      const document: unknown = args.document;
      const operationName: unknown = args.operationName;
      if (!isDocument(document)) {
        return;
      }
      const name = typeof operationName === 'string' ? operationName : null;
      const operation = getOperationAST(document, name);
      if (operation?.operation !== OperationTypeNode.MUTATION) {
        return;
      }
      const request = readIdempotency(readExtensions(args.contextValue));
      if (request === null) {
        return;
      }
      const variables: unknown = args.variableValues;
      const raw = isRecord(variables) ? variables : null;
      const printed = print(document);
      const declared = declaredVariables(operation, raw);
      const fingerprint = fingerprintOf(printed, name, declared);
      const acceptedFingerprints = [
        fingerprintOf(printed, name, raw),
        fingerprintOf(printed, name, withoutDefaults(operation, declared)),
      ];
      setExecuteFn(async (executeArgs) => {
        const context = args.contextValue;
        const outcome = await runIdempotent({
          store: options.store,
          context,
          scope: await options.scope(context),
          request,
          fingerprint,
          acceptedFingerprints,
          execute: async (transactionContext) => {
            const result: unknown = await executeFn({
              ...executeArgs,
              contextValue: transactionContext,
            });
            return toReceiptResult(result);
          },
        });
        if (outcome.kind === 'executed') {
          return outcome.result;
        }
        if (outcome.kind === 'replayed') {
          return replayedResult(outcome.result, document.loc?.source);
        }
        return refusalResult(outcome.kind);
      });
    },
  };
}
