// Lightweight cache-first service worker for self-hosted 3D models/textures and bounded map tiles.
// Leaves HTML, JS/CSS bundles, APIs, and auth requests completely untouched.

const ASSET_CACHE = 'ss-assets-v1';
const MAP_TILE_CACHE = 'ss-map-tiles-v1';
const MAX_MAP_TILES = 400;

function isLocalAsset(url) {
  if (url.origin !== self.location.origin) return false;
  return /\/(models|textures)\//.test(url.pathname);
}

function isMapTile(url) {
  if (url.hostname === 'server.arcgisonline.com' && url.pathname.includes('/World_Imagery/MapServer/tile/')) {
    return true;
  }
  if (/^[abc]\.tile\.openstreetmap\.org$/.test(url.hostname) && url.pathname.endsWith('.png')) {
    return true;
  }
  return false;
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    // Cache normal 200 responses and opaque cross-origin tile responses
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone()).then(() => {
        if (maxEntries) trimCache(cacheName, maxEntries);
      }).catch(() => {
        // Ignore quota errors
      });
    }
    return response;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([ASSET_CACHE, MAP_TILE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (isLocalAsset(url)) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
  } else if (isMapTile(url)) {
    event.respondWith(cacheFirst(request, MAP_TILE_CACHE, MAX_MAP_TILES));
  }
});
