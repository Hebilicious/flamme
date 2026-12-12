import { makeErrorResult, makeResult, type Exchange, type Operation } from '@urql/core'
import { print } from 'graphql'
import { filter, fromPromise, mergeMap, pipe } from 'wonka'
import type { Transport } from './contract.js'

export function transportExchange(send: Transport): Exchange {
  async function execute(operation: Operation) {
    try {
      const result = await send(print(operation.query), operation.variables ?? {})
      return makeResult(operation, result)
    } catch (error) {
      return makeErrorResult(operation, error instanceof Error ? error : new Error(String(error)))
    }
  }

  return () => operations => pipe(
    operations,
    filter(operation => operation.kind === 'query' || operation.kind === 'mutation'),
    mergeMap(operation => fromPromise(execute(operation))),
  )
}
