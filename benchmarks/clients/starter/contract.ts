import type { ExecutionResult } from 'graphql'

export type Transport = (
  document: string,
  variables: Record<string, unknown>
) => Promise<ExecutionResult>
