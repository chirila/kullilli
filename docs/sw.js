/* Offline support.  The site itself (pages, scripts, styles, dictionary data, icons) is saved when the site is
   first opened, and replaced as a whole when a new version is published.  Recordings are saved as they are played
   (or all at once from the About page) in a separate store that survives updates.
   The list below is written by build/build_lift.py: don't edit it by hand. */
'use strict';
// <assets>
const VERSION = '5ab752656e';
const UPDATED = '2026-12-31';
const ASSETS = [
 "./",
 "manifest.webmanifest",
 "icons/gidgee-180.png",
 "icons/gidgee-192.png",
 "style.css?v=7e8c4285",
 "games/games.css?v=66f8e3a8",
 "games/circle.css?v=bed7bf99",
 "games/daily.css?v=10ea7dfc",
 "games/flashcards.css?v=2e9c602d",
 "games/listen.css?v=2eac986f",
 "games/match.css?v=c92ad918",
 "games/memory.css?v=3614d08d",
 "games/odd.css?v=63149542",
 "games/same.css?v=cfb64b52",
 "games/say.css?v=f1e8dd80",
 "games/sort.css?v=a4aec4af",
 "games/unscramble.css?v=dfb878ef",
 "games/wordsearch.css?v=9d563d68",
 "icons/gidgee-160.png",
 "explore/",
 "explore/#/numbers",
 "explore/#/pairs",
 "explore/#/web",
 "icons/kullilli-ngulkana-logo.png",
 "data/dictionary.js?v=bbe08d02",
 "search.js?v=7fc450b3",
 "render.js?v=78dbbc05",
 "games/core.js?v=b9950b9e",
 "games/circle.js?v=6df7b98c",
 "games/daily.js?v=6bc87705",
 "games/flashcards.js?v=a8e2e2ef",
 "games/hidden.js?v=e83f87bf",
 "games/letters.js?v=93d3b2aa",
 "games/listen.js?v=92cfb9e1",
 "games/match.js?v=8c691ec1",
 "games/memory.js?v=e519f82d",
 "games/odd.js?v=a835c50e",
 "games/same.js?v=74f6b011",
 "games/say.js?v=3257396c",
 "games/sort.js?v=23651f6b",
 "games/spell.js?v=75562ba2",
 "games/unscramble.js?v=769897e6",
 "games/wordsearch.js?v=0dd3cb0b",
 "app.js?v=983d5b96",
 "icons/gidgee-512.png",
 "data/suggest.js?v=bbc755e2"
];
// </assets>
const SITE = 'site-' + VERSION, AUDIO = 'recordings';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SITE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('site-') && k !== SITE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/audio/')) { e.respondWith(recording(req)); return; }
  if (req.mode === 'navigate') {                         // the page: newest when online, saved copy when not
    e.respondWith(fetch(req).catch(() => caches.match('./', { cacheName: SITE })));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));   // scripts, styles, data: saved copy first
});

// recordings: from the store if saved, else from the network (and then saved).  Browsers ask for parts of a
// sound file ("Range"); Safari won't play one without that, so parts are cut from the saved file here.
async function recording(req) {
  const cache = await caches.open(AUDIO);
  let res = await cache.match(req.url, { ignoreSearch: true });
  if (!res) {
    try { res = await fetch(req.url); } catch (err) { return new Response('', { status: 504 }); }
    if (!res.ok) return res;
    await cache.put(req.url, res.clone());
  }
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (!range) return res;
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  let start = range[1] === '' ? size - Number(range[2]) : Number(range[1]);
  let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : size - 1;
  start = Math.max(0, start); end = Math.min(end, size - 1);
  return new Response(buf.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': res.headers.get('Content-Type') || 'audio/wav', 'Accept-Ranges': 'bytes',
    'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
}
