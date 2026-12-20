---
slug: "nuxt"
package: "@flamme-graphql/nuxt"
subpaths: ""
exports: 3
summary: "**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record."
---

## `@flamme-graphql/nuxt`

**Node only.** The Nuxt module (`modules: ['@flamme-graphql/nuxt']`) and the two seams it is built from: the routing plugin that points Flamme at Nuxt's pages, and the page key it stamps on each page record.

### `ModuleOptions`

`interface` · `src/module.ts`

```ts
interface ModuleOptions {
  readonly endpoint?: string;
  readonly endpoints?: Readonly<Record<string, string>>;
  readonly forwardHeaders?: readonly string[];
  readonly forwardHeadersTo?: readonly string[];
  readonly configFile?: string;
  readonly prefetchLinks?: boolean;
  readonly devtools?: boolean;
}
```

### `nuxtRoutingPlugin`

`function` · `src/pages.ts`

```ts
function nuxtRoutingPlugin(pagesDir: string): CompilerPlugin;
```

### `stampPages`

`function` · `src/pages.ts`

```ts
function stampPages(pages: NuxtPage[], pagesDir: string): void;
```
