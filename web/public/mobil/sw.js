// Kabuk bir bütün olarak kurulur. Açık sekmeler kapanana kadar eski sürüm çalışır.
const STATIK_SURUM = '__STATIK_SURUM__';
const ON_EK = 'eczanem-mobil-';
const SURUM = ON_EK + STATIK_SURUM;
const SORGU = '?v=' + STATIK_SURUM;
const ANA_SAYFA = '/mobil/' + SORGU;
const KAMERA_BETIGI = '/mobil/vendor/zxing.min.js' + SORGU;
const KABUK = [
  ANA_SAYFA,
  ...['/mobil/mobil.css', '/mobil/baslangic.js', '/mobil/mobil.js', '/mobil/mobil-islemler.js', '/mobil/mobil-katalog.js',
    '/mobil/mobil-dil.js', '/mobil/fatura-gorsel-kalitesi.js', '/mobil/fatura-gonderim.js', '/mobil/fatura-kalem-kart.js'].map((yol) => yol + SORGU),
  '/mobil/manifest.webmanifest', '/mobil/ikonlar/ikon-180.png', '/mobil/ikonlar/ikon-192.png',
  '/mobil/ikonlar/ikon-512.png', '/mobil/ikonlar/ikon-maskable-512.png', '/img/logo-isaret.svg', '/favicon.svg',
  '/fonts/bricolage-grotesque-latin.woff2', '/fonts/bricolage-grotesque-latin-ext.woff2',
  '/fonts/manrope-latin.woff2', '/fonts/manrope-latin-ext.woff2', '/gizlilik.html'
];

self.addEventListener('install', (e) => {
  // Sürümsüz varlıkları doğrula. ETag değişmediyse tarayıcı mevcut gövdeyi kullanır.
  const istekler = KABUK.map((yol) => new Request(yol, { cache: yol.endsWith(SORGU) ? 'default' : 'no-cache' }));
  e.waitUntil(caches.open(SURUM).then((c) => c.addAll(istekler)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((adlar) => Promise.all(adlar.filter((a) => a.startsWith(ON_EK) && a !== SURUM).map((a) => caches.delete(a)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const istek = e.request;
  if (istek.method !== 'GET') return;
  const url = new URL(istek.url);
  if (url.origin !== location.origin) return;
  const adres = url.pathname + url.search;
  const istenenSurum = url.searchParams.get('v');
  const anaSayfa = istek.mode === 'navigate' && ['/mobil/', '/mobil/index.html'].includes(url.pathname) &&
    (istenenSurum === null || istenenSurum === STATIK_SURUM);
  if (anaSayfa || KABUK.includes(adres)) {
    e.respondWith(caches.open(SURUM).then((c) => c.match(anaSayfa ? ANA_SAYFA : istek)).then((cevap) => cevap || fetch(istek)));
  } else if (adres === KAMERA_BETIGI) {
    // Barkod okuyucu, bu sürümdeki ilk çevrimiçi okumadan sonra çevrimdışı da çalışır.
    e.respondWith((async () => {
      const c = await caches.open(SURUM);
      const kayit = await c.match(istek);
      if (kayit) return kayit;
      const cevap = await fetch(istek);
      if (cevap.ok) await c.put(istek, cevap.clone()).catch(() => {});
      return cevap;
    })());
  }
  // API, belge görselleri ve OCR kaynakları servis çalışanı önbelleğine girmez.
});
