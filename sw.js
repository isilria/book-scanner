// 오프라인에서도 열리게 앱 파일을 보관. 버전을 바꾸면 새 파일을 받아 '새 버전' 점이 뜸
const VERSION = 'bs-0.3.1';
const SHELL = ['./', './index.html', './css/app.css', './js/app.js', './js/db.js', './js/ui.js', './js/camera.js', './js/imgproc.js', './js/book.js', './js/worker.js', './js/pdf.js', './js/zip.js', './js/ocr.js',
  './fonts/DancingPeoples.woff2', './manifest.webmanifest', './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', (e) => { // cache: 'reload' = 브라우저에 남은 옛 파일 말고 서버의 새 파일을 받기
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== 'bs-ocr').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // 글자 인식 엔진·언어 파일은 한 번 받으면 보관
  if (u.hostname === 'cdn.jsdelivr.net' || u.hostname.endsWith('tessdata.projectnaptha.com')) {
    e.respondWith(caches.open('bs-ocr').then(async (c) => { const hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }));
    return;
  }
  if (u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
