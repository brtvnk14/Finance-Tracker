// Bump CACHE_VERSION whenever any cached file changes.
'use strict';

const CACHE_VERSION = '20261215-7';
const CACHE_NAME = 'finance-tracker-' + CACHE_VERSION;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/vendor/chart.umd.min.js',
  './js/accounts.js',
  './js/advisor.js',
  './js/app.js',
  './js/autobackup.js',
  './js/bills.js',
  './js/budget.js',
  './js/cards.js',
  './js/charts.js',
  './js/expenses.js',
  './js/goals.js',
  './js/importer.js',
  './js/insurance.js',
  './js/investments.js',
  './js/links.js',
  './js/liveprices.js',
  './js/loans.js',
  './js/lock.js',
  './js/networth.js',
  './js/optimizer.js',
  './js/recurring.js',
  './js/reports.js',
  './js/retirement.js',
  './js/sheets.js',
  './js/simulator.js',
  './js/statements.js',
  './js/storage.js',
  './js/tax.js',
  './js/trends.js',
  './data/sample-data.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(ASSETS.map(function (url) {
      return cache.add(url).catch(function (error) {
        console.warn('App shell asset not cached:', url, error);
      });
    }));
  })().then(function () {
    return self.skipWaiting();
  }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    const names = await caches.keys();
    await Promise.all(names.filter(function (name) {
      return name.indexOf('finance-tracker-') === 0 && name !== CACHE_NAME;
    }).map(function (name) {
      return caches.delete(name);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async function () {
      const cache = await caches.open(CACHE_NAME);
      const pageUrl = new URL(request.url);
      const isShell = pageUrl.pathname === '/' || pageUrl.pathname.endsWith('/index.html');
      let cached = null;
      if (isShell) cached = await cache.match('./index.html');
      else cached = await cache.match(request);
      if (cached) {
        event.waitUntil(fetch(request).then(function (response) {
          if (response && response.ok) return cache.put(request, response.clone());
        }).catch(function () {}));
        return cached;
      }
      try { return await fetch(request); } catch (_) {
        return cache.match('./index.html');
      }
    })());
    return;
  }

  event.respondWith((async function () {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      event.waitUntil(fetch(request).then(function (response) {
        if (response && response.ok) return cache.put(request, response.clone());
      }).catch(function () {}));
      return cached;
    }
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
