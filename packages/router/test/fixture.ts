/**
 * The router slice's fixture: a minimal `Hello` query with one root field that takes the `$id`
 * variable (`message(id: $id)`), so a cache write is only visible to the read the subscription was
 * indexed with, and variables actually matter.
 */
import { ROOT_RECORD } from '@houdini-vue/runtime';import type {
  Artifact,
  FieldSpec,
  SubscriptionSelection,
  Variables,
} from '@houdini-vue/runtime';

/** The masked result of `query Hello($id: Int!) { message(id: $id) }`. */
export interface HelloData {
  readonly message: string;
}

/** The document's variables. */
export interface HelloInput {
  readonly id: number;
}

/** The scalar spec builder, matching the compiler's field shape. */
function scalar(type: string, keyRaw: string): FieldSpec {
  return { type, modifiers: `${type}!`, keyRaw, visible: true, loading: { kind: 'value' } };
}

/** `message(id: $id)` on the root type. */
export const helloSelection: SubscriptionSelection = {
  fields: { message: scalar('String', 'message(id: $id)') },
};

/** The root record id every root-level cache write and read uses. */
export const ROOT = ROOT_RECORD;

/** The generated-shaped artifact for the fixture document. */
export function helloArtifact(
  name = 'Hello',
  hash = 'hello-hash',
): Artifact<'query', HelloData, HelloInput> {
  return {
    name,
    kind: 'query',
    hash,
    raw: `query ${name}($id: Int!) { message(id: $id) }`,
    rootType: 'Query',
    selection: helloSelection,
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
}

/**
 * The same artifact with an `unknown` input type, so a test can pass a non-record `variables` value
 * without a cast and exercise the adapter's defensive narrowing.
 */
export function rawInputArtifact(): Artifact<'query', HelloData> {
  return helloArtifact();
}

/** A transport/cache payload for the fixture document. */
export function helloPayload(message: string): Record<string, unknown> {
  return { message };
}

/** The fixture's default variables (assignable both to `Variables` and to the document's input). */
export const VARIABLES: Variables & HelloInput = { id: 1 };
