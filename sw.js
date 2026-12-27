'use strict';

// Keeps a copy of the app so it opens without a connection. The network is
// tried first, so a new release shows up on the next visit.
const CACHE = 'codesbared-app';
const FILES = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/bwip-js.min.js', 'vendor/jsQR.js', 'vendor/zxing-reader.js',
  'js/colors.js', 'js/formats.js', 'js/payloads.js', 'js/logo.js', 'js/engines/qr.js', 'js/engines/bwip.js',
  'js/design.js', 'js/render.js', 'js/export.js', 'js/persist.js', 'js/qr-reader.js', 'js/qr-reader.worker.js',
  'js/qr-readability.js', 'js/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.addAll(FILES); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).then(function (response) {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.put(request, copy); }));
    }
    return response;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) { return hit || Response.error(); });
  }));
});
