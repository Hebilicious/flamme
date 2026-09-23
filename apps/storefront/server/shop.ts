/**
 * The shop API: a three-product in-memory catalogue, its stock, and one mutation over it.
 *
 * The SDL is read from `schema/shop.graphql` rather than copied here, so the endpoint the app talks
 * to in a browser is the schema `flamme generate` compiled the shop documents against.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSchema } from 'graphql';

import { createGraphqlHandler, type GraphqlHandler } from './handler.js';

/** One product, in the shape the SDL declares. */
interface Product {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  inStock: boolean;
}

/** The catalogue, keyed by the `ID` a shop document asks for. */
const products = new Map<string, Product>([
  ['1', { id: '1', name: 'Desk lamp', price: 4500, inStock: true }],
  ['2', { id: '2', name: 'Desk chair', price: 21500, inStock: false }],
  ['3', { id: '3', name: 'Wall clock', price: 8900, inStock: true }],
]);

/** The shipped SDL, read from the file the compiler validates against. */
export const shopSchemaSdl = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'shop.graphql'),
  'utf8',
);

/** The shop schema. Built once per process, so the catalogue lives as long as the dev server does. */
export const shopSchema = buildSchema(shopSchemaSdl);

/**
 * The shop's resolvers. Every entry is a `Query`/`Mutation` field, so each takes the field's
 * arguments first (graphql-js's default field resolver calls a function-valued root field that way).
 */
export const shopRoot = {
  product: (args: { readonly id: string }): Product | null => products.get(args.id) ?? null,
  products: (): readonly Product[] => [...products.values()],
  setStock: (args: { readonly id: string; readonly inStock: boolean }): Product | null => {
    const product = products.get(args.id);
    if (product === undefined) {
      return null;
    }
    product.inStock = args.inStock;
    return product;
  },
};

/** The endpoint `vite.config.ts` mounts at `/graphql/shop`. */
export const shopHandler: GraphqlHandler = createGraphqlHandler(shopSchema, shopRoot);
