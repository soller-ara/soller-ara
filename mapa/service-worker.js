'use strict';
const CACHE_NAME = 'soller-mapa-shell-v1';
const MAP_SCOPE = new URL('./', self.location.href);
const CACHEABLE = new Set([
  '',
  'index.html',
  'style.css',
  'i18n.js',
  'basemap.js',
  'app.js',
  'install.js',
  'manifest.webmanifest',
  'map-icon-180.png',
  'map-icon-192.png',
  'map-icon-512.png',
  'vendor/leaflet/leaflet.css',
  'vendor/leaflet/leaflet.js',
  'notices.json',
  'street-index.json'
]);

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('soller-mapa-shell-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== MAP_SCOPE.origin || !url.pathname.startsWith(MAP_SCOPE.pathname)) return;
  const relativePath = decodeURIComponent(url.pathname.slice(MAP_SCOPE.pathname.length));
  if (!CACHEABLE.has(relativePath)) return;
  if (relativePath.endsWith('.json') && url.searchParams.has('refresh')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch {
          // A full cache must not prevent the live map resource from loading.
        }
      }
      return response;
    } catch {
      const saved = await cache.match(request, {ignoreSearch: true});
      if (saved) return saved;
      return new Response('This map file is currently unavailable.', {
        status: 503,
        headers: {'Content-Type': 'text/plain; charset=utf-8'}
      });
    }
  })());
});
