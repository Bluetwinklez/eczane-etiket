/* global SAKLI_SAYFALAR, NAV, menuIcinRolUygunMu, aktifSayfa, document, window, location */
const { readFile } = require('node:fs/promises');
const { test, expect, girisYap } = require('./yardimcilar');
const app = require('../server/app');

test.use({
  launchOptions: {
    executablePath: process.env.ECZAM_CHROMIUM_PATH || undefined,
    args: ['--enable-precise-memory-info', '--js-flags=--expose-gc']
  }
});

async function sayfaAc(page, anahtar) {
  await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
  await page.waitForFunction((k) => aktifSayfa?.key === k && aktifSayfa.mesgul === 0 &&
    document.querySelector('#content').childElementCount > 0, anahtar);
  await expect(page.locator('#content > .empty-state.hata')).toHaveCount(0);
  if (anahtar === 'anasayfa') await expect(page.locator('#content .operasyon-kpiler')).toBeVisible();
}

async function bellekOlc(page) {
  // İstek bitişinden sonra sıradaki DOM güncellemeleri de tamamlansın.
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    window.gc?.();
    return {
      heapBayt: performance.memory?.usedJSHeapSize ?? null,
      dom: document.querySelectorAll('*').length,
      script: document.scripts.length,
      style: document.querySelectorAll('style').length,
      stilDosyasi: document.querySelectorAll('link[rel="stylesheet"]').length
    };
  });
}

test('yönetici menüsünde 150 geçişte DOM, betik ve stiller birikmez', async ({ page, eczam }) => {
  test.setTimeout(150000);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await sayfaAc(page, 'anasayfa');
  const menu = await page.evaluate(() => NAV.filter(menuIcinRolUygunMu).map((n) => n.key));
  expect(menu.length).toBeGreaterThan(20);
  const bas = await bellekOlc(page);
  const diger = menu.filter((k) => k !== 'anasayfa');
  const tur = [...diger, 'anasayfa'];
  const gecisler = [...tur];
  while (gecisler.length + tur.length <= 150) gecisler.push(...tur);
  const kalan = 150 - gecisler.length;
  if (kalan === 1) gecisler.splice(-1, 0, diger[0]);
  if (kalan > 1) gecisler.push(...diger.slice(0, kalan - 1), 'anasayfa');

  let ilkTur;
  const gezilen = new Set();
  for (const [i, anahtar] of gecisler.entries()) {
    expect(new URL(page.url()).hash).not.toBe('#' + anahtar);
    await sayfaAc(page, anahtar);
    gezilen.add(anahtar);
    if (i + 1 === tur.length) ilkTur = await bellekOlc(page);
  }
  const son = await bellekOlc(page);
  const sonuc = { gecis: gecisler.length, sayfa: gezilen.size, bas, ilkTur, son };
  console.log('Bellek ölçümü', JSON.stringify(sonuc));
  await test.info().attach('bellek-olcumu', { body: JSON.stringify(sonuc, null, 2), contentType: 'application/json' });
  expect(gecisler).toHaveLength(150);
  expect([...gezilen].sort()).toEqual([...menu].sort());
  for (const olcum of [bas, ilkTur, son]) expect(olcum.heapBayt).toBeGreaterThan(0);
  for (const alan of ['dom', 'script', 'style', 'stilDosyasi']) {
    expect(son[alan], alan).toBeLessThanOrEqual(ilkTur[alan] * 1.5);
  }
});

// Hız bütçesi (Paket 19): 5 ekranda 200 geçiş. Her 10 geçişte (hep ana sayfaya dönülmüş olur) GC ve
// CDP sayaçları alınır. Eski ana sayfanın Escape ve "/" kapanışları paneli tutunca her dönüşte düğüm birikirdi.
test('5 ekranda 200 geçişte ana sayfaya dönüşte düğüm, dinleyici ve heap birikmez', async ({ page, eczam }) => {
  test.setTimeout(240000);
  const EKRANLAR = ['anasayfa', 'satis', 'ilaclar', 'giderler', 'musteriler'];
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await sayfaAc(page, 'anasayfa');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const sayac = async () => {
    await page.waitForTimeout(150);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    return { dugum: m.Nodes, dinleyici: m.JSEventListeners, heap: m.JSHeapUsedSize };
  };
  const bas = await sayac();
  const seri = [];
  for (let i = 1; i <= 200; i++) {
    await sayfaAc(page, EKRANLAR[i % EKRANLAR.length]);
    if (i % 10 === 0) {
      seri.push(await sayac());
      // Hızlı gezinme dakikalık okuma bütçesini doldurmasın; ölçülen şey bellek
      app.locals.apiSinirlayici.sifirla();
    }
  }
  // Ilk donus (5 ekran bir kez acilmis, gorunum betikleri yuklenmis) karsilastirma tabanidir.
  const [ilk] = seri;
  const son = seri.at(-1);
  const sonuc = { bas, ilk, son, enCokDugum: Math.max(...seri.map((s) => s.dugum)) };
  console.log('200 geçiş ölçümü', JSON.stringify(sonuc));
  await test.info().attach('bellek-200-gecis', { body: JSON.stringify({ ...sonuc, seri }, null, 2), contentType: 'application/json' });
  for (const s of seri) {
    expect(s.dugum, 'ana sayfaya dönüşte düğüm').toBeLessThanOrEqual(ilk.dugum * 1.1);
    expect(s.dinleyici, 'ana sayfaya dönüşte dinleyici').toBeLessThanOrEqual(ilk.dinleyici * 1.1);
  }
  expect(son.heap - bas.heap, 'heap artışı').toBeLessThanOrEqual(10 * 1024 * 1024);
});

// Satış ekranının müşteri ekranı bildirimi (gecikmeli POST) sayfa terk edildikten sonra gidince
// sonraki sayfanın bitmiş işi sanılıp o sayfayı bellekte tutardı (düğümler ve sahte "işlem tamamlandı").
test('satıştan çıkınca gecikmiş müşteri ekranı bildirimi yine gider ama sonraki sayfayı saklatmaz', async ({ page, eczam }) => {
  // 150 ms'lik bildirim zamanlayıcısı elle tetiklenir: sayfa terk edildikten sonra ateşlenmiş gibi.
  await page.addInitScript(() => {
    const asil = window.setTimeout;
    window.__tutulan = [];
    window.setTimeout = function (f, d, ...a) {
      if (d === 150 && typeof f === 'function' && String(f).includes('musteriEkraninaGonder')) {
        window.__tutulan.push(f);
        return 0;
      }
      return asil.call(this, f, d, ...a);
    };
  });
  const gonderilen = [];
  await page.route('**/api/musteri-ekrani', async (route) => {
    if (route.request().method() === 'POST') gonderilen.push(route.request().postDataJSON());
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await sayfaAc(page, 'anasayfa');
  await sayfaAc(page, 'satis');
  expect(await page.evaluate(() => window.__tutulan.length)).toBeGreaterThan(0);
  await sayfaAc(page, 'musteriler');
  await page.evaluate(() => window.__tutulan.splice(0).forEach((f) => f()));
  await sayfaAc(page, 'anasayfa');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => SAKLI_SAYFALAR.has('musteriler'))).toBe(false);
  // Müşteri ekranı bayat kalmasın: gecikmiş bildirim yine gitmiş olmalı.
  expect(gonderilen).toHaveLength(1);
  expect(gonderilen[0]).toMatchObject({ durum: 'bos' });
});

test('Sistem ekranı gerçek hız ölçümü yapar ve kişisel verisiz JSON indirir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.request.get(eczam.base + '/api/ilaclar/917831?q=ozel-sorgu-ornek');
  eczam.veritabani.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger')
    .run('son_yedek_hatasi', JSON.stringify({ zaman: '2026-12-11T10:00:00.000Z', mesaj: 'Yedek hatası ozel-kullanici-ornek' }));
  await page.goto(eczam.base + '/#sistem?bolum=bakim');
  const kart = page.locator('#hiz-saglik');
  await expect(kart.getByRole('heading', { name: 'Hız testi ve sağlık' })).toBeVisible();
  await expect(kart).toContainText('ozel-kullanici-ornek');
  const hizTesti = kart.getByRole('button', { name: 'Hız testini başlat' });
  const kaydet = kart.getByRole('button', { name: 'Sonucu kaydet' });
  await hizTesti.click();
  await expect(kaydet).toBeEnabled();
  const indirme = page.waitForEvent('download');
  await kaydet.click();
  const dosya = await indirme;
  expect(dosya.suggestedFilename()).toMatch(/^eczam-hiz-testi-\d{4}-\d{2}-\d{2}\.json$/);
  const json = await readFile(await dosya.path(), 'utf8');
  const veri = JSON.parse(json);
  expect(veri.hizTesti).toHaveLength(9);
  for (const sonuc of veri.hizTesti) {
    expect(sonuc.basarili).toBe(3);
    expect(sonuc.ortancaMs).toBeGreaterThanOrEqual(0);
  }
  expect(veri.sunucu.rotalar).toHaveLength(10);
  expect(veri.sunucu.rotalar.every((r) => r.ortalamaSureMs <= r.enUzunSureMs)).toBe(true);
  expect(veri.saglik.sonYedekHatasi.zamanMs).toBe(Date.parse('2026-12-11T10:00:00.000Z'));
  expect(veri.tarayici.domOgeSayisi).toBeGreaterThan(0);
  expect(json).not.toMatch(/917831|ozel-sorgu-ornek|ozel-kullanici-ornek|kullanici_adi|ad_soyad|musteri_id|hasta_id/);
  console.log('Rota ortancaları (ms)', JSON.stringify(veri.hizTesti.map((r) => [r.rota, r.ortancaMs])));
});
