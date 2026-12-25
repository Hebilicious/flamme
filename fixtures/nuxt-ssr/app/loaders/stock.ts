/**
 * A loader that is not Flamme's: vue-router's own `defineBasicLoader`, fetching a Nitro route. The
 * mixed page exports it beside its generated Flamme loader, and one navigation runs both.
 */
import { defineBasicLoader } from 'vue-router/experimental';

/** The stock note the server returns for one product. */
export interface StockNote {
  readonly id: number;
  readonly note: string;
}

export const useStockNote = defineBasicLoader(
  'mixed-id',
  (to, { signal }) => $fetch<StockNote>(`/api/stock/${to.params.id}`, { signal }),
  { key: 'stock-note' },
);
