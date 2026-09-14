/**
 * The `usePaginatedFragment` type surface (§8.3, §8.4), checked by `vue-tsc` (the vitest `vue`
 * project's `typecheck.checker` and `moon run vue:typecheck` both run it over `test/**`).
 *
 * The runtime behaviour lives in `use-paginated-fragment.test.ts`; this file pins what the handle's
 * types promise: everything a fragment handle has, the page members that are always there, and the
 * cursor members an offset-paginated fragment's handle does not have.
 */
import { expectTypeOf, test } from 'vitest';
import type { ComputedRef } from 'vue';

import {
  usePaginatedFragment,
  type Artifact,
  type PageInfo,
  type PaginatedFragmentHandle,
} from '../src/index.js';
import { Info, SpriteInfo } from './fakes/artifacts.js';
import type { SpriteInfo$data, SpriteInfo$key } from './fakes/artifacts.js';

/** `SpriteInfo` plus the companion document fragment pagination adds (`<Name>_Pagination_Query`). */
const PagedSpriteInfo: Artifact<'fragment', SpriteInfo$data, unknown, SpriteInfo$key> = {
  ...SpriteInfo,
  paginationArtifact: Info,
};

test('usePaginatedFragment returns the fragment handle plus the §8.3 page surface', () => {
  const handle = usePaginatedFragment(() => null as SpriteInfo$key | null, PagedSpriteInfo);
  expectTypeOf(handle).toEqualTypeOf<PaginatedFragmentHandle<SpriteInfo$data>>();
  expectTypeOf(handle.data).toEqualTypeOf<ComputedRef<SpriteInfo$data | null>>();
  expectTypeOf(handle.pending).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.partial).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.pageInfo).toEqualTypeOf<ComputedRef<PageInfo | null>>();
  expectTypeOf(handle.hasNextPage).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.loadingNextPage).toEqualTypeOf<ComputedRef<boolean>>();
  // the cursor members are optional, exactly as they are on a query handle: an offset-paginated
  // fragment's handle has neither
  expectTypeOf(handle.hasPreviousPage).toEqualTypeOf<ComputedRef<boolean> | undefined>();
  expectTypeOf(handle.loadingPreviousPage).toEqualTypeOf<ComputedRef<boolean> | undefined>();
  expectTypeOf<PaginatedFragmentHandle<SpriteInfo$data>['loadNextPage']>().returns.toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf<
    NonNullable<PaginatedFragmentHandle<SpriteInfo$data>['loadPreviousPage']>
  >().returns.toEqualTypeOf<Promise<void>>();
});
