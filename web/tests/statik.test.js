const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const express = require('express');
const { sunucuBaslat } = require('./helpers');
const { statikSunucu, statikManifestiYaz } = require('../server/statik');

function kodluIstek(base, yol, codec, ekBasliklar) {
  return new Promise((resolve, reject) => {
    http.get(base + yol, { headers: { 'Accept-Encoding': codec, ...ekBasliklar } }, (res) => {
      let boyut = 0;
      res.on('data', (parca) => { boyut += parca.length; });
      res.on('end', () => resolve({ boyut, durum: res.statusCode, basliklar: res.headers }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

test('statik: açılış betikleri ve çevrimdışı kabuk ağ bütçesini korur', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const masaustu = await (await fetch(s.base + '/')).text();
  assert.ok([...masaustu.matchAll(/<script\b[^>]*\bsrc=/g)].length <= 28);
  assert.doesNotMatch(masaustu, /src="[^"\n]*(?:fatura-ocr|belgeler)\.js/);
  const mobil = await (await fetch(s.base + '/mobil/')).text();
  assert.doesNotMatch(mobil, /src="[^"\n]*(?:zxing\.min|fatura-ocr)\.js/);

  const sw = await (await fetch(s.base + '/mobil/sw.js')).text();
  const yollar = runInNewContext(sw + '\nKABUK', { self: { addEventListener() {} } });
  assert.equal(new Set(yollar).size, yollar.length);
  assert.ok(yollar.every((yol) => !/zxing|ocr|\/api\//.test(yol)));
  const manifest = await (await fetch(s.base + '/mobil/manifest.webmanifest')).json();
  for (const ikon of manifest.icons) assert.ok(yollar.includes('/mobil/' + ikon.src), ikon.src);
  for (const codec of ['br', 'gzip']) {
    const yanitlar = await Promise.all(yollar.map((yol) => kodluIstek(s.base, yol, codec)));
    assert.ok(yanitlar.every((yanit) => yanit.durum === 200));
    const baslangicBetigi = await kodluIstek(s.base, '/mobil/baslangic.js', codec);
    assert.equal(baslangicBetigi.basliklar['content-encoding'], codec);
    assert.match(baslangicBetigi.basliklar.vary, /Accept-Encoding/i);
    const boyut = yanitlar.reduce((toplam, yanit) => toplam + yanit.boyut, 0);
    assert.ok(boyut <= 500 * 1024, `${codec}: ${boyut} bayt`);
  }
});

test('statik: mobil güncelleme HTML, betik ve servis çalışanını birlikte sürümler', async (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-statik-mobil-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  const kok = path.join(dizin, 'public');
  fs.cpSync(path.join(__dirname, '../public'), kok, { recursive: true });
  const manifestYolu = path.join(dizin, 'manifest.json');
  statikManifestiYaz(manifestYolu, kok);
  let router = statikSunucu({ kok, manifestYolu });
  const app = express();
  app.use((req, res, next) => router(req, res, next));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;

  async function kabuguDogrula() {
    const sayfa = await fetch(base + '/mobil/');
    assert.equal(sayfa.headers.get('cache-control'), 'no-cache');
    assert.match(await sayfa.text(), new RegExp(`src="mobil\\.js\\?v=${router.surum}"`));
    const worker = await fetch(base + '/mobil/sw.js');
    assert.equal(worker.headers.get('cache-control'), 'no-cache');
    const { surum, kabuk } = runInNewContext(await worker.text() + '\n({ surum: SURUM, kabuk: KABUK })', { self: { addEventListener() {} } });
    assert.equal(surum, 'eczanem-mobil-' + router.surum);
    assert.ok(kabuk.includes('/mobil/?v=' + router.surum));
    assert.ok(kabuk.includes('/mobil/mobil.js?v=' + router.surum));
    const betik = await fetch(base + '/mobil/mobil.js?v=' + router.surum);
    assert.match(betik.headers.get('cache-control'), /immutable/);
    await betik.text();
    const baslangic = '/mobil/baslangic.js?v=' + router.surum;
    const kodlu = await kodluIstek(base, baslangic, 'br');
    assert.equal(kodlu.durum, 200);
    assert.match(kodlu.basliklar['cache-control'], /immutable/);
    const ayni = await kodluIstek(base, baslangic, 'br', { 'If-None-Match': kodlu.basliklar.etag });
    assert.equal(ayni.durum, 304);
    assert.equal(ayni.boyut, 0);
    return worker.headers.get('etag');
  }

  const ilkSurum = router.surum;
  const etag = await kabuguDogrula();
  fs.appendFileSync(path.join(kok, 'mobil/mobil.js'), '\n// Deneme güncellemesi\n');
  router = statikSunucu({ kok, manifestYolu });
  assert.notEqual(router.surum, ilkSurum);
  assert.notEqual(await kabuguDogrula(), etag);
  for (const yol of ['/mobil/', '/mobil/mobil.js', '/mobil/vendor/zxing.min.js']) {
    const eski = await fetch(`${base}${yol}?v=${ilkSurum}`);
    assert.equal(eski.status, 409);
    assert.equal(eski.headers.get('cache-control'), 'no-store');
  }
  fs.unlinkSync(path.join(kok, 'mobil/sw.js'));
  router = statikSunucu({ kok, manifestYolu });
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/mobil/')).status, 200);
  assert.equal((await fetch(base + '/mobil/sw.js')).status, 404);
});

test('statik: kamera ve OCR ilk çağrıda yüklenir, bağlantı hatası yeniden denenebilir', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const eklenenler = [];
  const tarayici = {
    document: {
      createElement: () => ({ remove() {} }),
      head: { appendChild: (betik) => eklenenler.push(betik) }
    }
  };
  const baslangic = await fetch(s.base + '/mobil/baslangic.js');
  assert.equal(baslangic.status, 200);
  runInNewContext(await baslangic.text(), tarayici);
  assert.equal(eklenenler.length, 0);

  const { BarcodeFormat, DecodeHintType, BrowserMultiFormatReader } = tarayici.ZXing;
  const ipuclari = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]]]);
  const ilk = new BrowserMultiFormatReader(ipuclari).decodeFromImageUrl('deneme.png');
  assert.match(eklenenler[0].src, /^\/mobil\/vendor\/zxing\.min\.js\?v=[a-f0-9]{10}$/);
  eklenenler[0].onerror();
  await assert.rejects(ilk, /ilk kullanım için bağlantı/);

  const ikinci = new BrowserMultiFormatReader(ipuclari).decodeFromImageUrl('deneme.png');
  tarayici.ZXing = {
    DecodeHintType: { POSSIBLE_FORMATS: 2 },
    BarcodeFormat: { QR_CODE: 11 },
    BrowserMultiFormatReader: class {
      constructor(ipucu) { assert.equal(ipucu.get(2).join(','), '11'); }
      async decodeFromImageUrl(yol) { return yol; }
    }
  };
  eklenenler[1].onload();
  assert.equal(await ikinci, 'deneme.png');

  const okumalar = [tarayici.FaturaOCR.oku(['sayfa1']), tarayici.FaturaOCR.oku(['sayfa2'])];
  assert.equal(eklenenler.length, 3);
  assert.match(eklenenler[2].src, /^\/js\/fatura-ocr\.js\?v=[a-f0-9]{10}$/);
  tarayici.FaturaOCR = { oku: async (sayfalar) => sayfalar[0] };
  eklenenler[2].onload();
  assert.deepEqual(await Promise.all(okumalar), ['sayfa1', 'sayfa2']);
});

test('statik: mobil çevrimdışı kabuk yalnız kendi sürümünün kaynaklarını döndürür', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const yanit = await fetch(s.base + '/mobil/sw.js');
  const olaylar = {};
  const kayitlar = new Map();
  const silinenler = [];
  const kurulumKipleri = new Map();
  let bagli = true;
  let atlandi = false;
  let onbellekAdi;
  const fetchTaklidi = async (istek) => {
    if (!bagli) throw new Error('Çevrimdışı');
    return new Response(istek.url);
  };
  const cache = {
    async addAll(istekler) {
      for (const istek of istekler) {
        const istekNesnesi = typeof istek === 'string' ? new Request(s.base + istek) : istek;
        kurulumKipleri.set(istekNesnesi.url, istekNesnesi.cache);
        kayitlar.set(istekNesnesi.url, await fetchTaklidi(istekNesnesi));
      }
    },
    match: async (istek) => kayitlar.get(typeof istek === 'string' ? s.base + istek : istek.url)?.clone(),
    put: async (istek, cevap) => { kayitlar.set(istek.url, cevap); }
  };
  runInNewContext(await yanit.text(), {
    self: {
      addEventListener: (ad, calistir) => { olaylar[ad] = calistir; },
      clients: { claim: async () => {} },
      skipWaiting: async () => { atlandi = true; }
    },
    location: { origin: s.base },
    Request: class extends Request { constructor(yol, secenek) { super(s.base + yol, secenek); } },
    Response,
    URL,
    caches: {
      open: async (ad) => {
        onbellekAdi ??= ad;
        assert.equal(ad, onbellekAdi);
        return cache;
      },
      keys: async () => [onbellekAdi, 'eczanem-mobil-v80', 'baska-uygulama'],
      delete: async (ad) => { silinenler.push(ad); }
    },
    fetch: fetchTaklidi
  });
  const bitir = (ad) => new Promise((resolve) => olaylar[ad]({ waitUntil: resolve }));
  await bitir('install');
  assert.equal(atlandi, false);
  assert.match(onbellekAdi, /^eczanem-mobil-[a-f0-9]{10}$/);
  const sorgu = '?v=' + onbellekAdi.slice('eczanem-mobil-'.length);
  const anaSayfa = '/mobil/' + sorgu;
  const kamera = '/mobil/vendor/zxing.min.js' + sorgu;
  assert.equal(kurulumKipleri.get(s.base + '/mobil/mobil.js' + sorgu), 'default');
  assert.equal(kurulumKipleri.get(s.base + '/fonts/manrope-latin.woff2'), 'no-cache');
  await bitir('activate');
  assert.deepEqual(silinenler, ['eczanem-mobil-v80']);
  function iste(yol, mode = 'same-origin') {
    let yanit;
    olaylar.fetch({ request: { url: s.base + yol, mode, method: 'GET' }, respondWith: (r) => { yanit = r; } });
    return yanit;
  }
  bagli = false;
  assert.equal(await (await iste('/mobil/index.html', 'navigate')).text(), s.base + anaSayfa);
  assert.equal(await (await iste('/mobil/?kaynak=kisayol', 'navigate')).text(), s.base + anaSayfa);
  assert.equal(iste('/mobil/?v=eski', 'navigate'), undefined);
  assert.equal(iste('/mobil/mobil.js?v=eski'), undefined);
  assert.equal(iste('/api/auth/me'), undefined);
  assert.equal(iste('/ocr/worker.min.js'), undefined);
  await assert.rejects(iste(kamera), /Çevrimdışı/);
  bagli = true;
  assert.equal(await (await iste(kamera)).text(), s.base + kamera);
  bagli = false;
  assert.equal(await (await iste(kamera)).text(), s.base + kamera);
});

test('statik: HTML tazelenir, js/css surumlu ve bir yil onbellekte, sikistirma acik', async () => {
  const s = await sunucuBaslat();
  try {
    const sayfa = await fetch(s.base + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(sayfa.headers.get('cache-control'), 'no-cache');
    assert.equal(sayfa.headers.get('content-encoding'), 'gzip');
    const html = await sayfa.text();
    const m = html.match(/src="js\/app\.js\?v=([0-9a-f]{10})"/);
    assert.ok(m, 'app.js surumlu baglanmali');
    assert.match(html, new RegExp(`href="css/tema-mavi\\.css\\?v=${m[1]}"`));
    const js = await fetch(`${s.base}/js/app.js?v=${m[1]}`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(js.headers.get('content-encoding'), 'gzip');
    assert.equal((await fetch(s.base + '/js/app.js')).headers.get('cache-control'), 'no-cache', 'surumsuz istek dogrulanir');
    assert.equal((await fetch(s.base + '/mobil/sw.js')).headers.get('cache-control'), 'no-cache', 'service worker her zaman taze');
    assert.match((await fetch(s.base + '/fonts/manrope-latin.woff2')).headers.get('cache-control'), /max-age=604800/);
    const login = await (await fetch(s.base + '/login.html')).text();
    assert.match(login, /css\/cam\.css\?v=[0-9a-f]{10}/);
  } finally {
    await s.kapat();
  }
});
