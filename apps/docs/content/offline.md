---
title: "Offline and the service worker"
group: "Operating"
order: 9
slug: "offline"
---

# Offline and the service worker

A reload with the network off still renders, from two layers:

| Layer | What it owns | What it makes possible |
| --- | --- | --- |
| A service worker (`dist/sw.js`) | The shell: the HTML of every route, the JavaScript, the CSS and the search index. | A cold reload with the network off still gets a page. |
| `@flamme/local` | The Flamme cache and the queue of local writes. | A warm reload paints from the device, and a write made offline is replayed once. |

The service worker is hand-written and never asks a CDN for anything. `scripts/service-worker.ts`
holds all of it: it precaches the files the build's manifest names, serves a navigation from the
cache before the network, and moves the reader onto a new build as soon as that build is complete.

## Cache version and update

`dist/precache-manifest.json` carries `version`, a hash of every precached file, and `files`, the
list. The worker names its cache `flamme-docs-<version>`, so a new build is a new cache, its files are
fetched into it before the worker activates, and the activation deletes every other
`flamme-docs-*` cache. A page can therefore never be assembled from one build's HTML and another
build's chunks: there is no cache that holds both.

A new build does not wait to be accepted. `install` precaches and then calls `skipWaiting`, so the
worker activates as soon as its whole cache is in place (a file that fails to fetch fails the
install, which leaves the complete previous build serving). `activate` claims the open pages and tells
them its version. A page that was rendered from a different version reloads itself, once, and a page
that boots under this build records it as the version it is running. There is no update button and
nothing to click.

A client-side route change never asks the browser for `sw.js`, so the page asks on the reader's
behalf: every completed navigation calls `registration.update()`, which is how a deploy becomes
visible on the reader's next navigation rather than on their next reload.

## The check the reader can run

The check drives a real browser against the built app with the network off:

```bash
pnpm --filter @flamme/docs run build
pnpm --filter @flamme/docs run serve &          # http://127.0.0.1:4179
playwright-cli open http://127.0.0.1:4179/proofs
playwright-cli eval "navigator.serviceWorker.ready.then((r) => r.active.state)"
playwright-cli reload
playwright-cli network-state-set offline
playwright-cli reload
playwright-cli eval "document.body.innerText.includes('Every claim in this documentation')"
```

The last command prints the line the page rendered while the browser had no network. `pnpm --filter
@flamme/docs run offline:check` runs that sequence and prints the observed result.

The other half of the story, a rebuild that reaches a reader who is already on the page, is
`pnpm --filter @flamme/docs run update:check`: it loads the built app, rebuilds the served tree with a
changed page and a renamed chunk, reloads, and asserts the reader sees the new content without
accepting anything.
