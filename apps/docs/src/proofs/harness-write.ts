/**
 * The one harness mutation every write proof sends.
 *
 * It lives in a module of its own because a document has one name per project: the same `graphql()` tag
 * in two check files would be two extractions of one operation, which the compiler reports as a
 * duplicate document name (`FLM1004`). Both write proofs import this instead.
 *
 * It is the app's own schema, compiled by the app's own compiler, and the local transport records it in
 * memory only: the harness never writes anywhere a reader can see.
 */
import { graphql } from '$flamme';

export const RecordProofWrite = graphql(`
  mutation RecordProofWrite($id: String!, $note: String!) {
    recordProofWrite(id: $id, note: $note) {
      id
      note
      at
    }
  }
`);
