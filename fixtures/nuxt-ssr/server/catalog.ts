/**
 * The fixture's whole backend: a fixed product catalog and the root resolvers over it. The SDL is
 * `schema.graphql` beside it, and nothing here reaches outside the fixture.
 */

interface Product {
  readonly id: number;
  readonly category: number;
  readonly name: string;
  readonly sku: string;
  readonly description: string;
}

const SHELVES: readonly (readonly [category: string, names: readonly string[]])[] = [
  [
    'Desk',
    ['Lamp', 'Notebook', 'Pencil', 'Stapler', 'Ruler', 'Eraser', 'Tape', 'Blotter', 'Clock'],
  ],
  ['Kitchen', ['Kettle', 'Whisk', 'Ladle', 'Colander', 'Grater', 'Trivet', 'Teapot']],
  ['Garden', ['Trowel', 'Rake', 'Planter', 'Watering can', 'Twine', 'Lantern', 'Gloves', 'Spade']],
];

const categories = SHELVES.map(([name], index) => ({ id: index + 1, name }));

const products: readonly Product[] = SHELVES.flatMap(([category, names], index) =>
  names.map((name) => ({ name, shelf: category, category: index + 1 })),
).map(({ name, shelf, category }, index) => ({
  id: index + 1,
  category,
  name,
  sku: `${shelf.slice(0, 3).toUpperCase()}-${String(index + 1).padStart(3, '0')}`,
  description: `${name} from the ${shelf.toLowerCase()} shelf.`,
}));

/** The root value `graphql` executes against: one resolver per `Query` field. */
export const catalog = {
  product: ({ id }: { readonly id: number }) =>
    products.find((product) => product.id === id) ?? null,
  products: ({ category, limit }: { readonly category?: number; readonly limit?: number }) =>
    products
      .filter((product) => category === undefined || product.category === category)
      .slice(0, limit),
  productCount: ({ category }: { readonly category: number }) =>
    products.filter((product) => product.category === category).length,
  catalogSize: products.length,
  categories,
};
