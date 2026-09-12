/**
 * The disposal stack (§5.7).
 *
 * Three owners: the client (app/request scope), each `DocumentStore`, and the cache. Registration
 * is LIFO, `dispose()` is idempotent and never throws, and the first error is rethrown after every
 * entry has run. The implementation lands with the client slice.
 */
export declare class DisposalStack {
  push(dispose: () => void): void;
  dispose(): void;
  readonly size: number;
}
