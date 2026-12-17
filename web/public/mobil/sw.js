// Eczam Mobil servis calisani: uygulama kabugu onbelleklenir (cevrimdisi acilir),
// kamera/OCR gibi agir kutuphaneler ilk kullanimda tembel yuklenip onbelleklenir.
const SURUM = 'eczanem-mobil-v83';
const KABUK = [
  '/mobil/', '/mobil/index.html', '/mobil/mobil.css', '/css/kabuk-font.css',
  '/js/tembel-yukle.js', '/mobil/mobil.js', '/mobil/mobil-islemler.js',
  '/mobil/mobil-katalog.js', '/mobil/mobil-dil.js', '/mobil/baglanti-deposu.js', '/mobil/manifest.webmanifest',
  '/mobil/ikonlar/ikon-192.png', '/mobil/fatura-gorsel-kalitesi.js',
  '/mobil/fatura-gonderim.js', '/mobil/fatura-kalem-kart.js',
  '/mobil/fatura-taslak.js',
  '/mobil/gs1.js', '/mobil/raf-sayim-cekirdek.js', '/mobil/raf-sayim-tarayici.js', '/mobil/raf-sayim-worker.js', '/mobil/raf-sayim.js',
  '/img/logo-isaret.svg', '/favicon.svg',
  '/fonts/manrope-latin.woff2', '/fonts/manrope-latin-ext.woff2',
  '/fonts/bricolage-grotesque-latin.woff2', '/fonts/bricolage-grotesque-latin-ext.woff2', '/gizlilik.html'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SURUM).then((c) => c.addAll(KABUK)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((adlar) => Promise.all(adlar.filter((a) => a !== SURUM).map((a) => caches.delete(a)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const istek = e.request;
  if (istek.method !== 'GET') return;
  const url = new URL(istek.url);
  if (url.origin !== location.origin) return;
  // API: her zaman agdan (oturum/guncel veri); onbellekleme uygulama kodunda (localStorage)
  if (url.pathname.startsWith('/api/')) return;
  // Uygulama kabugu ve tembel yuklenen kamera/OCR betikleri: once agdan dene, olmazsa onbellek
  const onbelleklenebilir = url.pathname.startsWith('/mobil/')
    || url.pathname.startsWith('/fonts/')
    || url.pathname.startsWith('/img/')
    || url.pathname === '/css/kabuk-font.css'
    || url.pathname === '/js/tembel-yukle.js'
    || url.pathname === '/js/fatura-ocr.js';
  e.respondWith(
    fetch(istek)
      .then((cevap) => {
        if (cevap.ok && onbelleklenebilir) {
          const kopya = cevap.clone();
          caches.open(SURUM).then((c) => c.put(url.pathname, kopya));
        }
        return cevap;
      })
      .catch(() => caches.match(istek, { ignoreSearch: true }).then((c) => c || (istek.mode === 'navigate' ? caches.match('/mobil/index.html') : Response.error())))
  );
});
