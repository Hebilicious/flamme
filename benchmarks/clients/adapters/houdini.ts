import { CachePolicy } from 'houdini/runtime';
import { Cache } from 'houdini/runtime/cache';
import cardDetail, {
  type CardDetail$input,
  type CardDetail$result,
} from './.houdini/artifacts/CardDetail.js';
import cardSummary from './.houdini/artifacts/Card_summary.js';
import renameCard, {
  type RenameCard$input,
  type RenameCard$result,
} from './.houdini/artifacts/RenameCard.js';
import { HoudiniClient, fetch as houdiniFetch } from './.houdini/runtime/client.js';
import { getCurrentConfig } from './.houdini/runtime/config.js';
import type { CacheTypeDef } from './.houdini/runtime/generated.js';
import { Cache as TypedCache } from './.houdini/runtime/public/index.js';
import type { Create } from './api.js';

export const create: Create = (send, snapshot) => {
  const cache = new Cache({ ...getCurrentConfig(), disabled: false, cacheBufferSize: Infinity });
  const cards = new TypedCache<CacheTypeDef>(cache);
  const client = new HoudiniClient({
    cache,
    plugins: [
      houdiniFetch(async ({ text, variables }) => {
        const { data, errors, extensions } = await send(text, variables);
        return {
          data: structuredClone(data ?? null),
          errors: errors ? [...errors] : null,
          extensions,
        };
      }),
    ],
  });
  const cacheParams = { serverSideFallback: false, disableSubscriptions: true };

  if (snapshot) cache.hydrate(JSON.parse(snapshot));
  return {
    load: (id) =>
      client
        .observe<CardDetail$result, CardDetail$input>({ artifact: cardDetail })
        .send({ variables: { id }, policy: CachePolicy.CacheOrNetwork, cacheParams }),
    read: (id) => cards.get('Card', { id }).read({ fragment: { artifact: cardSummary } }).data,
    snapshot: () => cache.serialize(),
    subscribe(id, notify) {
      const spec = {
        rootType: 'Card',
        selection: cardSummary.selection,
        parentID: 'Card:' + id,
        onMessage: notify,
      };
      cache.subscribe(spec);
      return () => cache.unsubscribe(spec);
    },
    async rename(id, title, optimistic) {
      const result = await client
        .observe<RenameCard$result, RenameCard$input>({ artifact: renameCard })
        .send({
          variables: { id, title },
          cacheParams,
          stuff: {
            optimisticResponse: optimistic
              ? { renameCard: { __typename: 'Card', id, title } }
              : undefined,
          },
        });
      return !result.errors?.length;
    },
  };
};
