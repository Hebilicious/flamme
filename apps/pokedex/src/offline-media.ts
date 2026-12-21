import { ref } from 'vue';
import { DEX_SIZE } from '../shared/dex-search.js';

const assetCache = 'flamme-pokedex-v3-assets';
const sprites = ref(0);
const artwork = ref(0);
const available = ref(false);
const warming = ref(false);
const incomplete = ref(false);

async function inventory() {
  const cache = await caches.open(assetCache);
  const ids = new Set<number>();
  let images = 0;
  for (const request of await cache.keys()) {
    const url = new URL(request.url);
    const id = Number(/^\/sprites\/(\d+)\.png$/.exec(url.pathname)?.[1]);
    if (
      url.origin === location.origin &&
      !url.search &&
      id > 0 &&
      id <= DEX_SIZE &&
      url.pathname === '/sprites/' + id + '.png'
    )
      ids.add(id);
    if (/\/official-artwork\/(?:shiny\/)?\d+\.png$/.test(url.pathname)) images++;
  }
  sprites.value = ids.size;
  artwork.value = images;
  available.value = true;
  return { cache, ids };
}

let reading = false;
async function refresh() {
  if (reading || warming.value || document.hidden) return;
  reading = true;
  try {
    await inventory();
  } catch {
    available.value = false;
  } finally {
    reading = false;
  }
}

async function cacheAll() {
  if (warming.value) return;
  warming.value = true;
  incomplete.value = false;
  try {
    const { cache, ids } = await inventory();
    let next = 1;
    async function worker(): Promise<void> {
      while (ids.has(next)) next++;
      if (next > DEX_SIZE || !navigator.onLine) return;
      const path = '/sprites/' + next++ + '.png';
      try {
        const response = await fetch(path);
        if (
          response.ok &&
          new URL(response.url).pathname === path &&
          response.headers.get('content-type')?.startsWith('image/png')
        ) {
          await cache.put(path, response);
          sprites.value++;
        }
      } catch {
        return;
      }
      return worker();
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    await inventory();
    incomplete.value = sprites.value < DEX_SIZE;
  } catch {
    available.value = false;
  } finally {
    warming.value = false;
  }
}

/** The lens can close while a single cache fill continues in the background. */
export function useOfflineMedia() {
  return { sprites, artwork, available, warming, incomplete, cacheAll, refresh };
}
