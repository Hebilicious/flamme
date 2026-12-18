import type { ExecutionResult } from 'graphql';

export type Transport = (
  document: string,
  variables: Record<string, unknown>,
) => Promise<ExecutionResult>;

export function transportFetch(send: Transport): typeof fetch {
  return async (input, init) => {
    const { query, variables } = await new Request(input, init).json();
    return Response.json(await send(query, variables ?? {}));
  };
}
