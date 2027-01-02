/**
 * Type-inference proofs for `@flamme-graphql/vue/document` (FLM-317): full `$result` and `$input`
 * inference across `useQuery` and `useMutation`, plus one-line `cacheMode` option compatibility on
 * `createFlamme`.
 */
import { ref } from 'vue';
import { expectTypeOf, test } from 'vitest';

import type { Artifact, TransportFn } from '@flamme-graphql/runtime';

import { createFlamme, useMutation, useQuery } from '../src/document.js';

interface UserResult {
  readonly user: { readonly id: string; readonly name: string } | null;
}

interface UserInput {
  readonly id: string;
}

interface UpdateUserResult {
  readonly updateUser: { readonly id: string; readonly name: string };
}

interface UpdateUserInput {
  readonly id: string;
  readonly name: string;
}

declare const GetUser: Artifact<'query', UserResult, UserInput>;
declare const UpdateUser: Artifact<'mutation', UpdateUserResult, UpdateUserInput>;
declare const Logout: Artifact<'mutation', { readonly ok: boolean }, Record<string, never>>;
declare const transport: TransportFn;

test('createFlamme accepts normalized key options for one-line cacheMode switching', () => {
  const flamme = createFlamme({
    fetch: transport,
    keys: { User: ['id'] },
    defaultKeys: ['id'],
  });
  expectTypeOf(flamme.ready).toEqualTypeOf<Promise<void>>();
});

test('useQuery infers $result and enforces $input types', () => {
  const id = ref('1');
  const query = useQuery(GetUser, () => ({ id: id.value }));
  expectTypeOf(query.data.value).toEqualTypeOf<UserResult | null>();
  expectTypeOf(query.fetching.value).toEqualTypeOf<boolean>();
  expectTypeOf(query.stale.value).toEqualTypeOf<boolean>();

  // @ts-expect-error id must be string, not number
  useQuery(GetUser, { id: 42 });
});

test('useMutation infers $result and requires $input only when input has required keys', () => {
  const update = useMutation(UpdateUser);
  expectTypeOf(update.data.value).toEqualTypeOf<UpdateUserResult | null>();
  expectTypeOf(update.mutate({ variables: { id: '1', name: 'Ada' } })).toEqualTypeOf<
    Promise<UpdateUserResult | null>
  >();

  // @ts-expect-error required variables cannot be omitted
  void update.mutate();

  // @ts-expect-error missing required `name` field
  void update.mutate({ variables: { id: '1' } });

  const logout = useMutation(Logout);
  expectTypeOf(logout.mutate()).toEqualTypeOf<Promise<{ readonly ok: boolean } | null>>();
});
