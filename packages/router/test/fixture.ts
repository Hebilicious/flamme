/**
 * The router slice's fixture: a minimal `Hello` query with one root field that takes the `$id`
 * variable (`message(id: $id)`), so a cache write is only visible to the read the subscription was
 * indexed with, and variables actually matter.
 */
import { ROOT_RECORD } from '@flamme/runtime';
import type {
  Artifact,
  FieldSpec,
  SubscriptionSelection,
  Variables,
} from '@flamme/runtime';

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

/* ------------------------------------------------------------------- the fragment fixture */

/**
 * A second document pair, shaped like the generated ones: `SpeciesInfo` selects a keyed `Species`
 * record and spreads `NameOnly`, and `NameOnly` selects a subset of that record. It exists so
 * `prefetchFragment` is exercised against a real fragment reference and a real cache write.
 */
export interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

/** `SpeciesInfo`'s variables. */
export interface SpeciesInput {
  readonly id: number;
}

/** The next two documents registered by {@link nameOnlyArtifact} must be read through a reference. */
export interface NameOnlyData {
  readonly name: string;
}

/** `NameOnly`'s parent marker: the reference the parent read hands the child. */
export interface NameOnlyKey {
  readonly ' $fragments': { readonly NameOnly: { readonly parent: string; readonly variables: Variables } };
}

/** The `Species` record's own selection, with the fragment spread the parent declares. */
export const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: scalar('String', '__typename'),
    id: scalar('Int', 'id'),
    name: scalar('String', 'name'),
  },
  fragments: { NameOnly: { arguments: {} } },
};

/** `species(id: $id) { … }` on the root type. */
export const speciesInfoSelection: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id)',
      nullable: true,
      visible: true,
      selection: speciesSelection,
      loading: { kind: 'continue' },
    },
  },
};

/** The fragment's own selection: `fragment NameOnly on Species { name }`. */
export const nameSelection: SubscriptionSelection = { fields: { name: scalar('String', 'name') } };

/** The generated-shaped parent artifact (`query SpeciesInfo($id: Int!)`). */
export function speciesInfoArtifact(): Artifact<'query', SpeciesData, SpeciesInput> {
  return {
    name: 'SpeciesInfo',
    kind: 'query',
    hash: 'species-info-hash',
    raw: 'query SpeciesInfo($id: Int!) { species(id: $id) { id name ...NameOnly } }',
    rootType: 'Query',
    selection: speciesInfoSelection,
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
}

/** The generated-shaped fragment artifact (`fragment NameOnly on Species`). */
export function nameOnlyArtifact(): Artifact<'fragment', NameOnlyData, never, NameOnlyKey> {
  return {
    name: 'NameOnly',
    kind: 'fragment',
    hash: 'name-only-hash',
    raw: 'fragment NameOnly on Species { name }',
    rootType: 'Species',
    selection: nameSelection,
    stripVariables: [],
    pluginData: {},
  };
}

/** The parent payload `Species ${id}` answers with. */
export function speciesPayload(id: number, name: string): Record<string, unknown> {
  return { species: { __typename: 'Species', id, name } };
}

/* ------------------------------------------------------------------- the route-group fixture */

/**
 * A third document that selects a root field **no other fixture document selects**.
 *
 * It exists for the route-group runtime suite: the cache keys a field by its record and arguments, so
 * two documents selecting the same root field with the same variables share one cache slot and a
 * read could not tell which loader wrote it. `notice(id: $id)` is this document's own field, which is
 * what makes "the group read its own loader" observable.
 */
export interface NoticeData {
  readonly notice: string;
}

/** The generated-shaped artifact for `query SpeciesTypes($id: Int!) { notice(id: $id) }`. */
export function noticeArtifact(): Artifact<'query', NoticeData, HelloInput> {
  return {
    name: 'SpeciesTypes',
    kind: 'query',
    hash: 'species-types-notice-hash',
    raw: 'query SpeciesTypes($id: Int!) { notice(id: $id) }',
    rootType: 'Query',
    selection: { fields: { notice: scalar('String', 'notice(id: $id)') } },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
}

/** The `Species` record id the cache builds from `{ __typename, id }` and the default key fields. */
export function speciesRecord(id: number): string {
  return `Species:${id}`;
}
