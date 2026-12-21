const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const express = require('express');
const { sunucuBaslat } = require('./helpers');
const { statikSunucu, surumHesapla } = require('../server/statik');

test('statik: HTML tazelenir, js/css surumlu ve bir yil onbellekte, sikistirma ve ETag acik', async () => {
  const s = await sunucuBaslat();
  try {
    const sayfa = await fetch(s.base + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(sayfa.headers.get('cache-control'), 'no-cache');
    assert.equal(sayfa.headers.get('content-encoding'), 'gzip');
    const html = await sayfa.text();
    const m = html.match(/src="js\/app\.js\?v=([0-9a-f]{10})"/);
    assert.ok(m, 'app.js surumlu baglanmali');
    const surum = m[1];
    assert.match(html, new RegExp(`href="css/tema-mavi\\.css\\?v=${surum}"`));
    assert.match(html, new RegExp(`href="css/kabuk-font\\.css\\?v=${surum}"`));
    assert.match(html, new RegExp(`src="js/tembel-yukle\\.js\\?v=${surum}"`));

    // gzip ve br codec denetimi
    const jsGz = await fetch(`${s.base}/js/app.js?v=${surum}`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(jsGz.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(jsGz.headers.get('content-encoding'), 'gzip');
    const etag = jsGz.headers.get('etag');
    assert.ok(etag, 'ETag basligi donmeli');
    const tekrarDurum = await new Promise((resolve, reject) => {
      const req = http.get(`${s.base}/js/app.js?v=${surum}`, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': etag } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
    });
    assert.equal(tekrarDurum, 304, 'Ayni ETag ile 304 donmeli');

    const jsBr = await fetch(`${s.base}/js/app.js?v=${surum}`, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(jsBr.headers.get('content-encoding'), 'br', 'Brotli sikistirma desteklenmeli');

    assert.equal((await fetch(s.base + '/js/app.js')).headers.get('cache-control'), 'no-cache', 'surumsuz istek dogrulanir');
    assert.equal((await fetch(`${s.base}/js/tembel-yukle.js?v=${surum}`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal((await fetch(`${s.base}/css/kabuk-font.css?v=${surum}`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match((await fetch(s.base + '/fonts/manrope-latin.woff2')).headers.get('cache-control'), /max-age=604800/);

    const login = await (await fetch(s.base + '/login.html')).text();
    assert.match(login, new RegExp(`css/cam\\.css\\?v=${surum}`));

    // Mobil HTML ve SW surumu ayni icerik ozetiyle eslesir
    const mobilYonlendirme = await fetch(s.base + '/mobil?eslesme=1', { redirect: 'manual' });
    assert.equal(mobilYonlendirme.status, 301);
    assert.equal(mobilYonlendirme.headers.get('location'), '/mobil/?eslesme=1', '/mobil yonlendirmesi sorgu dizisini korumali');

    const mobilSayfa = await fetch(s.base + '/mobil/');
    assert.equal(mobilSayfa.headers.get('cache-control'), 'no-cache');
    const mobilHtml = await mobilSayfa.text();
    assert.match(mobilHtml, new RegExp(`src="mobil\\.js\\?v=${surum}"`));
    assert.match(mobilHtml, new RegExp(`href="mobil\\.css\\?v=${surum}"`));
    assert.match(mobilHtml, new RegExp(`src="/js/tembel-yukle\\.js\\?v=${surum}"`));
    assert.equal((await fetch(`${s.base}/mobil/mobil.js?v=${surum}`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const swYanit = await fetch(s.base + '/mobil/sw.js');
    assert.equal(swYanit.headers.get('cache-control'), 'no-cache', 'service worker her zaman taze');
    const swMetni = await swYanit.text();
    assert.match(swMetni, new RegExp(`const SURUM = 'eczanem-mobil-${surum}';`), 'SW onbellek adi statik surumle eslesmeli');
  } finally {
    await s.kapat();
  }
});

test('statik hiz butcesi: masaustu <=28 kritik betik, ilk ekran font <=100 KiB, SW kabuk <=500 KiB', async () => {
  const s = await sunucuBaslat();
  try {
    const masaustuHtml = await (await fetch(s.base + '/')).text();
    const masaustuBetikler = [...masaustuHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(masaustuBetikler.length <= 28, `Masaustu kritik betik sayisi <=28 olmali (bulunan: ${masaustuBetikler.length})`);
    for (const tembel of ['fatura-ocr.js', 'belgeler.js', 'asistanPenceresi.js']) {
      assert.equal(masaustuBetikler.some((b) => b.includes(tembel)), false, `${tembel} ilk ekranda yuklenmemeli`);
    }

    const mobilHtml = await (await fetch(s.base + '/mobil/')).text();
    const mobilBetikler = [...mobilHtml.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(mobilBetikler.some((b) => b.includes('zxing.min.js')), false, 'zxing.min.js mobilde tembel yuklenmeli');
    assert.equal(mobilBetikler.some((b) => b.includes('fatura-ocr.js')), false, 'fatura-ocr.js mobilde tembel yuklenmeli');

    // SW kabuk listesi ve boyut butcesi
    const swMetni = await (await fetch(s.base + '/mobil/sw.js')).text();
    const kabukBlok = swMetni.match(/const KABUK = \[([\s\S]*?)\];/);
    assert.ok(kabukBlok, 'KABUK dizisi bulunmali');
    const kabukAdresleri = [...kabukBlok[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.equal(kabukAdresleri.includes('/mobil/vendor/zxing.min.js'), false, 'zxing SW on onbelleginde olmamali');
    assert.equal(kabukAdresleri.includes('/js/fatura-ocr.js'), false, 'fatura-ocr SW on onbelleginde olmamali');
    assert.equal(kabukAdresleri.some((u) => u.includes('bricolage-grotesque')), false, 'Bricolage ilk ekran SW onbelleginde olmamali');

    const onbellegeYaz = runInNewContext(swMetni + '\nonbellegeYaz;', {
      self: { addEventListener() {} }, Headers, Response, CompressionStream, DecompressionStream
    });
    let kabukBayt = 0;
    const onbellek = {
      async put(_adres, yanit) { kabukBayt += (await yanit.arrayBuffer()).byteLength; }
    };
    let kabukFontBayt = 0;
    for (const adres of kabukAdresleri) {
      const r = await fetch(s.base + adres);
      assert.equal(r.status, 200, `SW kabuk kaydi 200 donmeli: ${adres}`);
      const font = adres.endsWith('.woff2') ? r.clone() : null;
      await onbellegeYaz(onbellek, adres, r);
      if (font) kabukFontBayt += (await font.arrayBuffer()).byteLength;
    }
    assert.ok(kabukFontBayt > 0 && kabukFontBayt <= 100 * 1024, `Ilk ekran font butcesi <=100 KiB olmali (bulunan: ${(kabukFontBayt / 1024).toFixed(1)} KiB)`);
    assert.ok(kabukBayt <= 500 * 1024, `SW kabuk toplami <=500 KiB olmali (bulunan: ${(kabukBayt / 1024).toFixed(1)} KiB)`);
  } finally {
    await s.kapat();
  }
});

test('mobil önbellek metni sıkıştırır ve çevrimdışı okumada aynı içeriği döndürür', async () => {
  const sw = fs.readFileSync(path.join(__dirname, '../public/mobil/sw.js'), 'utf8');
  const kayitlar = new Map();
  const onbellek = { put: async (adres, yanit) => kayitlar.set(adres, yanit) };
  const { onbellegeYaz, onbellektenOku } = runInNewContext(sw + '\n({ onbellegeYaz, onbellektenOku });', {
    self: { addEventListener() {} },
    caches: { open: async (ad) => {
      assert.match(ad, /^eczanem-mobil-/);
      return { match: async (adres) => kayitlar.get(adres)?.clone() };
    } },
    Headers, Response, CompressionStream, DecompressionStream
  });
  const adres = '/mobil/deneme.js';
  const metin = '/* Deneme içeriği */\n'.repeat(100);
  await onbellegeYaz(onbellek, adres, new Response(metin, {
    headers: { 'Content-Type': 'text/javascript', 'Content-Length': String(Buffer.byteLength(metin)) }
  }));
  assert.ok((await kayitlar.get(adres).clone().arrayBuffer()).byteLength < Buffer.byteLength(metin));
  const yanit = await onbellektenOku(adres);
  assert.equal(yanit.headers.get('Content-Type'), 'text/javascript');
  assert.equal(yanit.headers.get('Content-Length'), null);
  assert.equal(await yanit.text(), metin);
});

test('statik guncelleme: mobil dosya degisince HTML ve SW surumu birlikte degisir', async (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sw-surum-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dizin, 'js'), { recursive: true });
  fs.mkdirSync(path.join(dizin, 'css'), { recursive: true });
  fs.mkdirSync(path.join(dizin, 'mobil'), { recursive: true });
  fs.writeFileSync(path.join(dizin, 'index.html'), '<script src="js/app.js"></script>');
  fs.writeFileSync(path.join(dizin, 'login.html'), '<script src="js/app.js"></script>');
  fs.writeFileSync(path.join(dizin, 'js', 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(dizin, 'css', 'style.css'), 'body{}');
  fs.writeFileSync(path.join(dizin, 'mobil', 'index.html'), '<link rel="stylesheet" href="mobil.css" /><script src="mobil.js"></script>');
  fs.writeFileSync(path.join(dizin, 'mobil', 'mobil.css'), 'body{}');
  fs.writeFileSync(path.join(dizin, 'mobil', 'mobil.js'), 'window.M = 1;');
  fs.writeFileSync(path.join(dizin, 'mobil', 'sw.js'), "const SURUM = 'eczanem-mobil-v81';\n");

  const oku = async () => {
    const app = express();
    const router = statikSunucu({ kok: dizin, manifestYolu: path.join(dizin, 'yok.json') });
    app.use(router);
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const html = await (await fetch(base + '/mobil/')).text();
      const sw = await (await fetch(base + '/mobil/sw.js')).text();
      return { surum: router.surum, html, sw };
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  };

  const ilk = await oku();
  assert.equal(ilk.surum, surumHesapla(dizin));
  assert.match(ilk.html, new RegExp(`mobil\\.js\\?v=${ilk.surum}`));
  assert.match(ilk.sw, new RegExp(`eczanem-mobil-${ilk.surum}`));

  fs.writeFileSync(path.join(dizin, 'mobil', 'mobil.js'), 'window.M = 2;');
  const ikinci = await oku();
  assert.notEqual(ikinci.surum, ilk.surum, 'mobil.js degisince surum artmali');
  assert.match(ikinci.html, new RegExp(`mobil\\.js\\?v=${ikinci.surum}`));
  assert.match(ikinci.sw, new RegExp(`eczanem-mobil-${ikinci.surum}`));
});
