// Eczam Mobil servis calisani: uygulama kabugu onbelleklenir (cevrimdisi acilir),
// kamera/OCR gibi agir kutuphaneler ilk kullanimda tembel yuklenip onbelleklenir.
const SURUM = 'eczanem-mobil-v100';
// Kabuk içerik sürümü sunucuda hesaplanır. Model/çalışma zamanı değişince bu ek de artırılır.
const OCR_ONBELLEK = `${SURUM}-ocr-pp5-ort1311-v1`;
const OCR_ISCI = '/mobil/ocr-isci.js';
const OCR_KAYIT = '/mobil/ocr-hazir.json';
const OCR_DOSYALARI = [
  '/js/fatura-ocr.js', '/js/fatura-ocr-isci.js',
  '/ocr/paddle/ort.wasm.bundle.min.mjs', '/ocr/paddle/ort-wasm-simd-threaded.wasm',
  '/ocr/paddle/det.onnx', '/ocr/paddle/rec.onnx', '/ocr/paddle/rec.yml'
];
let ocrIndirme;
let ocrSonDurum;
const ocrDinleyenler = new Set();
const KABUK = [
  '/mobil/', '/mobil/index.html', '/mobil/mobil.css', '/css/kabuk-font.css',
  '/js/tembel-yukle.js', '/mobil/asistan-sohbet.js', '/mobil/mobil.js', '/mobil/mobil-islemler.js',
  '/mobil/kampanya-hesap.js', '/mobil/mobil-katalog.js', '/mobil/sayi-oku.js', '/mobil/mobil-dil.js', '/mobil/baglanti-deposu.js', '/mobil/manifest.webmanifest',
  '/mobil/ikonlar/ikon-192.png', '/mobil/fatura-gorsel-kalitesi.js',
  '/mobil/fatura-gonderim.js', '/mobil/fatura-kalem-kart.js', '/mobil/fatura-islemleri.js', '/mobil/fatura-eslestirme.js',
  '/mobil/fatura-taslak.js', '/mobil/faturalar.js',
  '/mobil/fatura-cevrimdisi.js',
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
  const yanit = await (await caches.open(SURUM)).match(istek, { ignoreSearch: true });
  return yanit?.headers.get(SIKISTIRMA_BASLIGI) === 'gzip'
    ? donustur(yanit, new DecompressionStream('gzip'), false)
    : yanit;
}

async function ocrDurumu() {
  if (ocrIndirme) return ocrSonDurum;
  if (!(await caches.keys()).includes(OCR_ONBELLEK)) return { durum: 'eksik' };
  const c = await caches.open(OCR_ONBELLEK);
  const kayit = await c.match(OCR_KAYIT);
  if (!kayit) return { durum: 'eksik' };
  const bilgi = await kayit.json();
  for (const yol of OCR_DOSYALARI) {
    if (!await c.match(yol)) return { durum: 'eksik' };
  }
  return { durum: 'hazir', bayt: bilgi.bayt, adet: OCR_DOSYALARI.length, toplam: OCR_DOSYALARI.length };
}

function ocrBildir(bilgi) {
  ocrSonDurum = bilgi;
  for (const port of ocrDinleyenler) port.postMessage(bilgi);
}

async function ocrHazirla() {
  const mevcut = await ocrDurumu();
  if (mevcut.durum === 'hazir') return mevcut;
  let bayt = 0;
  let adet = 0;
  const bildir = () => ocrBildir({ durum: 'indiriliyor', bayt, adet, toplam: OCR_DOSYALARI.length });
  try {
    // Yarım indirme hazır sayılmaz; yalnız sabit uygulama varlıkları saklanır.
    await caches.delete(OCR_ONBELLEK);
    const c = await caches.open(OCR_ONBELLEK);
    bildir();
    for (const yol of OCR_DOSYALARI) {
      const yanit = await fetch(yol, { cache: 'reload', credentials: 'same-origin' });
      if (!yanit.ok || yanit.redirected) throw new Error('ocr_indirme');
      const okuyucu = yanit.body.getReader();
      const govde = new ReadableStream({
        async pull(controller) {
          try {
            const { done, value } = await okuyucu.read();
            if (done) return controller.close();
            bayt += value.byteLength;
            bildir();
            controller.enqueue(value);
          } catch (hata) { controller.error(hata); }
        },
        cancel(neden) { return okuyucu.cancel(neden); }
      });
      await c.put(yol, new Response(govde, { status: yanit.status, headers: yanit.headers }));
      adet++;
      bildir();
    }
    await c.put(OCR_KAYIT, new Response(JSON.stringify({ bayt }), { headers: { 'Content-Type': 'application/json' } }));
    return { durum: 'hazir', bayt, adet, toplam: OCR_DOSYALARI.length };
  } catch (hata) {
    await caches.delete(OCR_ONBELLEK).catch(() => {});
    return { durum: 'hata', kod: hata.name === 'QuotaExceededError' ? 'kota' : 'indirme' };
  }
}

self.addEventListener('message', (e) => {
  const port = e.ports?.[0];
  if (!port || !['ocr-durum', 'ocr-hazirla'].includes(e.data?.tur)) return;
  e.waitUntil((async () => {
    try {
      if (e.data.tur === 'ocr-durum') return port.postMessage(await ocrDurumu());
      ocrDinleyenler.add(port);
      if (!ocrIndirme) {
        ocrSonDurum = { durum: 'indiriliyor', bayt: 0, adet: 0, toplam: OCR_DOSYALARI.length };
        ocrIndirme = ocrHazirla().finally(() => { ocrIndirme = null; });
      }
      if (ocrSonDurum) port.postMessage(ocrSonDurum);
      port.postMessage(await ocrIndirme);
    } catch (hata) {
      port.postMessage({ durum: 'hata', kod: hata.name === 'QuotaExceededError' ? 'kota' : 'indirme' });
    } finally { ocrDinleyenler.delete(port); }
  })());
});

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
    caches.keys().then((adlar) => Promise.all(adlar.filter((a) => a.startsWith('eczanem-mobil-') && a !== SURUM && a !== OCR_ONBELLEK).map((a) => caches.delete(a)))).then(() => self.clients.claim())
  );
});

// Kabuk dosyaları önce ağdan istenir. Wi-Fi bağlı ama bilgisayar kapalıysa paketler düşer ve tarayıcı uzun süre bekler:
// süre dolunca önbellekteki kopya verilir. Önbellekte kopya yoksa ağ beklenmeye devam eder (ilk yükleme bozulmaz).
// Hızlı ağda her zaman güncel dosya döner, bu yüzden güncellemeler etkilenmez. API istekleri buraya hiç gelmez.
const AG_ZAMAN_ASIMI_MS = 4000;
async function agdanOnbellege(istek, yaz) {
  const denetci = new AbortController();
  const ag = fetch(istek, { signal: denetci.signal }).then((cevap) => {
    if (cevap.ok && yaz) yaz(cevap.clone());
    return cevap;
  });
  ag.catch(() => {});
  let sayac;
  const sure = new Promise((coz) => { sayac = setTimeout(() => coz(null), AG_ZAMAN_ASIMI_MS); });
  try {
    const ilk = await Promise.race([ag, sure]);
    if (ilk) return ilk;
    const kayitli = await onbellektenOku(istek);
    if (kayitli) {
      denetci.abort();
      return kayitli;
    }
    return await ag;
  } catch {
    return (await onbellektenOku(istek)) || (istek.mode === 'navigate' ? await onbellektenOku('/mobil/index.html') : null) || Response.error();
  } finally { clearTimeout(sayac); }
}

self.addEventListener('fetch', (e) => {
  const istek = e.request;
  if (istek.method !== 'GET') return;
  const url = new URL(istek.url);
  if (url.origin !== location.origin) return;
  // API: her zaman agdan (oturum/guncel veri); onbellekleme uygulama kodunda (localStorage)
  if (url.pathname.startsWith('/api/')) return;
  if (OCR_DOSYALARI.includes(url.pathname) || url.pathname === OCR_ISCI) {
    e.respondWith((async () => {
      const yol = url.pathname === OCR_ISCI ? '/js/fatura-ocr-isci.js' : url.pathname;
      const c = await caches.open(OCR_ONBELLEK);
      const yanit = await c.match(yol) || await fetch(yol);
      // İşçinin URL'si /mobil/ kapsamında kalır; kendi model/WASM istekleri de SW tarafından karşılanır.
      return url.pathname === OCR_ISCI ? new Response(yanit.body, { status: yanit.status, headers: yanit.headers }) : yanit;
    })());
    return;
  }
  // Uygulama kabugu ve tembel yuklenen kamera/OCR betikleri: once agdan dene, olmazsa onbellek
  const onbelleklenebilir = url.pathname.startsWith('/mobil/')
    || url.pathname.startsWith('/fonts/')
    || url.pathname.startsWith('/img/')
    || url.pathname === '/css/kabuk-font.css'
    || url.pathname === '/js/tembel-yukle.js'
    || url.pathname === '/js/fatura-ocr.js';
  e.respondWith(agdanOnbellege(istek, onbelleklenebilir ? (kopya) => e.waitUntil(caches.open(SURUM).then((c) => onbellegeYaz(c, url.pathname, kopya)).catch(() => {})) : null));
});
