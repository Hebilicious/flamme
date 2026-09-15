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
cache before the network, and takes a new version only when the page asks it to.

## Cache version and update

`dist/precache-manifest.json` carries `version`, a hash of every precached file, and `files`, the
list. The worker names its cache `flamme-docs-<version>`, so a new build is a new cache and the old
one is deleted on activation. A worker that installs while a page is already controlled does **not**
take over: the page shows a **New version available** button, and only a click posts `SKIP_WAITING`
and reloads. A first install takes over immediately, because there is no running page to interrupt.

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
