/**
 * `@flamme/local/envelop` — the receipt contract of `@flamme/local/server` as an envelop plugin,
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
 * `@envelop/core` and `graphql` are optional peers of `@flamme/local`: an app that does not import
 * this entry installs neither.
 */
import type { Plugin } from '@envelop/core';
import { GraphQLError, OperationTypeNode, getOperationAST, print } from 'graphql';
import type { DocumentNode } from 'graphql';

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

/** The result a refusal is answered with: one error that carries its code and HTTP status. */
function refusalResult(kind: 'missing' | 'conflict' | 'user'): ReceiptResult {
  const refusal = refusalOf(kind);
  return {
    errors: [
      new GraphQLError(refusal.message, {
        extensions: { code: refusal.code, http: { status: refusal.status } },
      }),
    ],
  };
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
      if (getOperationAST(document, name)?.operation !== OperationTypeNode.MUTATION) {
        return;
      }
      const request = readIdempotency(readExtensions(args.contextValue));
      if (request === null) {
        return;
      }
      const variables: unknown = args.variableValues;
      const fingerprint = fingerprintOf(
        print(document),
        name,
        isRecord(variables) ? variables : null,
      );
      setExecuteFn(async (executeArgs) => {
        const context = args.contextValue;
        const outcome = await runIdempotent({
          store: options.store,
          context,
          scope: await options.scope(context),
          request,
          fingerprint,
          execute: async (transactionContext) => {
            const result: unknown = await executeFn({
              ...executeArgs,
              contextValue: transactionContext,
            });
            return toReceiptResult(result);
          },
        });
        if (outcome.kind === 'executed' || outcome.kind === 'replayed') {
          return outcome.result;
        }
        return refusalResult(outcome.kind);
      });
    },
  };
}
