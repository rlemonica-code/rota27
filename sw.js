const VERSAO = 'app-10';
const MAPA = 'mapa';
const CASCA = ['./', 'index.html', 'app.css', 'config.js', 'js/app.js', 'js/geo.js', 'js/cripto.js', 'js/sync.js', 'js/offline.js', 'js/rotas.js', 'js/telarota.js', 'js/lugares.js',
  'mapa-estilo.json', 'roteiro.enc', 'manifest.webmanifest', 'vendor/maplibre-gl.mjs', 'vendor/maplibre-gl-worker.mjs', 'vendor/maplibre-gl.css',
  'icones/icone-180.png', 'icones/icone-192.png',
  ...[400, 600, 700, 800].map((p) => `vendor/fontes/overpass-latin-${p}-normal.woff2`)];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(VERSAO).then((c) => c.addAll(CASCA.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO && k !== MAPA).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

// O endereço dos quadros muda toda semana; a chave guardada não, para o mapa baixado continuar valendo.
const chaveMapa = (url) => url.replace(/\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '/planet/_/$1');

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'tiles.openfreemap.org') return e.respondWith(mapa(e.request));
  if (u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if ((e.request.headers.get('accept') || '').includes('text/event-stream')) return;
  e.respondWith(caches.open(VERSAO).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});

async function mapa(req) {
  const c = await caches.open(MAPA), chave = chaveMapa(req.url);
  if (/\/planet$/.test(req.url)) {
    try { const r = await fetch(req); if (r.ok) await c.put(chave, r.clone()); return r; } catch { return (await c.match(chave)) || Response.error(); }
  }
  const tem = await c.match(chave);
  if (tem) return tem;
  const r = await fetch(req);
  if (r.ok) c.put(chave, r.clone()).catch(() => {});
  return r;
}
