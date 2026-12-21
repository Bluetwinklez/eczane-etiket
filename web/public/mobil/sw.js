// Eczam Mobil servis calisani: uygulama kabugu onbelleklenir (cevrimdisi acilir),
// kamera/OCR gibi agir kutuphaneler ilk kullanimda tembel yuklenip onbelleklenir.
const SURUM = 'eczanem-mobil-v89';
const KABUK = [
  '/mobil/', '/mobil/index.html', '/mobil/mobil.css', '/css/kabuk-font.css',
  '/js/tembel-yukle.js', '/mobil/asistan-sohbet.js', '/mobil/mobil.js', '/mobil/mobil-islemler.js',
  '/mobil/mobil-katalog.js', '/mobil/mobil-dil.js', '/mobil/baglanti-deposu.js', '/mobil/manifest.webmanifest',
  '/mobil/ikonlar/ikon-192.png', '/mobil/fatura-gorsel-kalitesi.js',
  '/mobil/fatura-gonderim.js', '/mobil/fatura-kalem-kart.js', '/mobil/fatura-islemleri.js',
  '/mobil/fatura-taslak.js',
  '/mobil/gs1.js', '/mobil/raf-sayim-cekirdek.js', '/mobil/raf-sayim-tarayici.js', '/mobil/raf-sayim-worker.js', '/mobil/raf-sayim.js',
  '/img/logo-isaret.svg', '/favicon.svg',
  '/fonts/manrope-latin.woff2', '/fonts/manrope-latin-ext.woff2',
  '/gizlilik.html'
];

const SIKISTIRMA_BASLIGI = 'X-Eczam-Onbellek-Bicimi';

function donustur(yanit, donusturucu, isaretle) {
  const headers = new Headers(yanit.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  if (isaretle) headers.set(SIKISTIRMA_BASLIGI, 'gzip');
  else headers.delete(SIKISTIRMA_BASLIGI);
  return new Response(yanit.body.pipeThrough(donusturucu), { status: yanit.status, headers });
}

async function onbellegeYaz(onbellek, anahtar, yanit) {
  const tip = yanit.headers.get('Content-Type') || '';
  const metin = /^(text\/|application\/(javascript|json))/.test(tip);
  if (metin && yanit.body && typeof CompressionStream === 'function' && typeof DecompressionStream === 'function') {
    yanit = donustur(yanit, new CompressionStream('gzip'), true);
  }
  await onbellek.put(anahtar, yanit);
}

async function onbellektenOku(istek) {
  const yanit = await caches.match(istek, { ignoreSearch: true });
  return yanit?.headers.get(SIKISTIRMA_BASLIGI) === 'gzip'
    ? donustur(yanit, new DecompressionStream('gzip'), false)
    : yanit;
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const onbellek = await caches.open(SURUM);
    await Promise.all(KABUK.map(async (adres) => {
      const yanit = await fetch(adres);
      if (!yanit.ok) throw new Error(`Mobil kabuk yüklenemedi: ${adres}`);
      await onbellegeYaz(onbellek, adres, yanit);
    }));
    await self.skipWaiting();
  })());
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
    || url.pathname === '/js/fatura-ocr.js'
    || url.pathname === '/js/fatura-karekod.js';
  e.respondWith(
    fetch(istek)
      .then((cevap) => {
        if (cevap.ok && onbelleklenebilir) {
          const kopya = cevap.clone();
          e.waitUntil(caches.open(SURUM).then((c) => onbellegeYaz(c, url.pathname, kopya)).catch(() => {}));
        }
        return cevap;
      })
      .catch(async () => (await onbellektenOku(istek)) || (istek.mode === 'navigate' ? await onbellektenOku('/mobil/index.html') : null) || Response.error())
  );
});
