// ใช้เน็ตก่อนเพื่อให้ได้รุ่นล่าสุด ถ้าออฟไลน์ค่อยใช้ที่เก็บไว้
const CACHE = 'ora5-v15';
const OCR_CACHE = 'ora5-ocr-v1'; // ไฟล์ตัวอ่านใบเสร็จราว 8 MB เก็บเมื่อใช้ครั้งแรก เปลี่ยนเลขเมื่ออัปเดตไฟล์ใน ocr/
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'db.js', 'ocr.js', 'sync.js', 'map.js', 'art.js', 'app.js', 'geo.json', 'stations.json', 'map.json', 'fonts/anuphan-thai-wght-normal.woff2', 'fonts/anuphan-latin-wght-normal.woff2', 'fonts/chonburi-thai-400.woff2', 'fonts/chonburi-latin-400.woff2', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ora5-') && k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.includes('/ocr/')) {
    e.respondWith(caches.open(OCR_CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) await c.put(e.request, r.clone()).catch(() => {});
      return r;
    }));
    return;
  }
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || Response.error())));
});
