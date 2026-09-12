/**
 * `fetchPlugin` (§5.2): the default `network` stage.
 *
 * It builds the `TransportRequest` (the artifact's printed document, its hash and the marshalled
 * variables) and calls the configured transport with the request's signal. A transport rejection is
 * classified here: an abort is never an error (§5.6), a `HoudiniRuntimeError` from a transport that
 * already knows its taxonomy (the HTTP transport's `HttpError`) travels unchanged, and anything
 * else becomes `NetworkError` (HV3001) with the original failure kept as `cause`.
 *
 * A subscription artifact never reaches this stage: `subscriptionPlugin` owns its `network` stage.
 */
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { requestStateOf } from '../pipeline.js';
import type { TransportRequest } from '../client.js';
import { HoudiniRuntimeError, NetworkError } from '../errors.js';

/** `true` when a signal rejected the request (either the client aborted it or the transport did). */
export function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

/** The default network stage: `config.fetch(request, signal)` (or a per-request override). */
export function fetchPlugin(): ClientPlugin {
  return {
    name: 'fetchPlugin',
    network: async (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (!state.shouldFetch || ctx.artifact.kind === 'subscription') {
        return;
      }

      const request: TransportRequest = {
        query: ctx.artifact.raw,
        operationName: ctx.artifact.name,
        hash: ctx.artifact.hash,
        variables: ctx.variables,
        artifact: ctx.artifact,
      };
      const transport = state.fetcher ?? ctx.client.config.fetch;
      state.fetched = true;

      try {
        state.response = await transport(request, ctx.signal);
      } catch (error) {
        if (isAbortError(error, ctx.signal)) {
          state.aborted = true;
          state.abortReason = error;
          return;
        }
        state.error =
          error instanceof HoudiniRuntimeError
            ? error
            : new NetworkError(
                `The transport for "${ctx.artifact.name}" rejected before a response existed.`,
                {
                  cause: error,
                  hint: 'check that the GraphQL endpoint is reachable and that the transport handles the request',
                },
              );
      }
    },
  };
}
