/* global document, window -- page.evaluate içindeki kod tarayıcıda çalışır */
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

function urunleriOlustur(vt, adet) {
  vt.prepare(`
    WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ?)
    INSERT INTO ilaclar (ad, barkod, kategori, kritik_stok, alis_fiyati, satis_fiyati)
    SELECT 'Deneme Urun ' || printf('%04d', x), '988' || printf('%010d', x),
           'Deneme Kategori ' || printf('%04d', x), 5, 2, 4 FROM n
  `).run(adet);
}

test('ürün eklenip silindiğinde devam düğmesi güncel listeyi baştan yükler', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  urunleriOlustur(vt, 101);
  await girisYap(page.request, eczam);
  await page.addInitScript(() => sessionStorage.setItem('eczanem-arama-seed', 'Deneme Urun'));
  await page.goto(eczam.base + '/#ilaclar');
  const satirlar = page.locator('#ilac-tbody tr');
  const devam = page.locator('#ilac-sonra');
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  vt.prepare('INSERT INTO ilaclar (ad) VALUES (?)').run('Deneme Urun 0000');
  await devam.click();
  await expect(satirlar.first()).toContainText('Deneme Urun 0000');
  await expect(satirlar).toHaveCount(100);
  vt.prepare('DELETE FROM ilaclar WHERE ad = ?').run('Deneme Urun 0000');
  await devam.click();
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  await devam.click();
  await expect(satirlar).toHaveCount(101);
  await expect(satirlar.last()).toContainText('Deneme Urun 0101');
});

test('satış araması değişince Enter önceki ürün yerine güncel sonucu ekler', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 2);
  eczam.veritabani.exec("INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 5 FROM ilaclar WHERE barkod LIKE '988%'");
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const ara = page.locator('#pos-arama');
  await ara.fill('Deneme Urun 0001');
  await expect(page.locator('#arama-tbody')).toContainText('Deneme Urun 0001');
  await ara.fill('Deneme Urun 0002');
  await ara.press('Enter');
  await expect(page.locator('#sepet-liste')).toContainText('Deneme Urun 0002');
  await expect(page.locator('#sepet-liste')).not.toContainText('Deneme Urun 0001');
});

test('hızlı satışın Enter tuşu güncel aramadaki ürünü ekler', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 2);
  eczam.veritabani.exec("INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 5 FROM ilaclar WHERE barkod LIKE '988%'");
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').waitFor();
  await page.keyboard.press('F9');
  const ara = page.locator('#hs-ara');
  await ara.fill('Deneme Urun 0001');
  await expect(page.locator('#hs-sonuc button').first()).toContainText('Deneme Urun 0001');
  await ara.fill('Deneme Urun 0002');
  await ara.press('Enter');
  await expect(page.locator('#hs-sepet')).toContainText('Deneme Urun 0002');
  await expect(page.locator('#hs-sepet')).not.toContainText('Deneme Urun 0001');
});

test('bekleyen sepet müşteri okuması başarısızsa saklanır ve tekrar açılabilir', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 1);
  eczam.veritabani.exec("INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 5 FROM ilaclar WHERE barkod LIKE '988%'");
  const ekle = eczam.veritabani.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)');
  for (let i = 0; i < 20; i++) ekle.run(`Deneme A Müşteri ${i}`);
  const musteriId = ekle.run('Deneme Z Müşteri').lastInsertRowid;
  await girisYap(page.request, eczam);
  const { satirlar: [urun] } = await (await page.request.get(eczam.base + '/api/ilaclar/ara?q=Deneme+Urun+0001')).json();
  const bekleyen = await page.request.post(eczam.base + '/api/satislar/bekleyen', {
    data: { etiket: 'Deneme sepeti', veri: { sepet: [{ ...urun, adet: 1 }], musteri_id: musteriId, odeme_tipi: 'veresiye' } }
  });
  expect(bekleyen.status()).toBe(201);
  await page.goto(eczam.base + '/#satis');
  const detayAdresi = `**/api/musteriler/${musteriId}`;
  await page.route(detayAdresi, (route) => route.fulfill({ status: 503, json: { error: 'Deneme müşteri okuma hatası' } }));
  await page.locator('#pos-bekleyenler').click();
  const geri = page.getByRole('button', { name: 'Geri Al', exact: true });
  await geri.click();
  await expect(page.getByText('Deneme müşteri okuma hatası')).toBeVisible();
  await expect(geri).toBeEnabled();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM bekleyen_sepetler').get().n).toBe(1);
  await page.unroute(detayAdresi);
  await geri.click();
  await expect(page.locator('#pos-musteri-ara')).toHaveValue('Deneme Z Müşteri');
  await expect(page.locator('#pos-odeme')).toHaveValue('veresiye');
  await expect(page.locator('#sepet-liste')).toContainText('Deneme Urun 0001');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM bekleyen_sepetler').get().n).toBe(0);
});

test('mobil ürün listesi değişen katalogda devam ederken ilk sayfayı yeniler', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  urunleriOlustur(vt, 81);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/urunler');
  await page.locator('#u-ara').fill('Deneme Urun');
  const satirlar = page.locator('#u-liste [data-id]');
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  vt.prepare('DELETE FROM ilaclar WHERE ad = ?').run('Deneme Urun 0001');
  await page.locator('#u-daha').click();
  await expect(satirlar.first()).toContainText('Deneme Urun 0002');
  await expect(satirlar.last()).toContainText('Deneme Urun 0081');
});

test('ürün karşılaştırma araması değiştiğinde önceki öneriler seçilemez', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 2);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#karsilastir');
  const ara = page.locator('#kr-ara');
  const oneriler = page.locator('#kr-oneriler');
  await ara.fill('Deneme Urun 0001');
  await expect(oneriler).toContainText('Deneme Urun 0001');
  let birak;
  const bekle = new Promise((resolve) => { birak = resolve; });
  await page.route('**/api/ilaclar/ara?*', async (route) => {
    await bekle;
    await route.continue();
  });
  try {
    await ara.fill('Deneme Urun 0002');
    await expect(oneriler).toBeHidden();
  } finally {
    birak();
  }
  await expect(oneriler).toBeVisible();
  await expect(oneriler).toContainText('Deneme Urun 0002');
});

for (const mobil of [false, true]) {
  test(`${mobil ? 'mobil' : 'masaüstü'} hızlı satışta değişen müşteri araması eski seçeneği gizler`, async ({ page, eczam }) => {
    const vt = eczam.veritabani;
    urunleriOlustur(vt, 1);
    vt.exec("INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 5 FROM ilaclar WHERE barkod LIKE '988%'");
    const ekle = vt.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)');
    ekle.run('Deneme Müşteri Bir');
    ekle.run('Deneme Müşteri İki');
    await girisYap(page.request, eczam);
    if (mobil) {
      await page.goto(eczam.base + '/mobil/#/hizli-satis');
      await page.locator('#ua-ara').fill('Deneme Urun 0001');
      await page.locator('#hs-ara button[data-id]').filter({ hasText: 'Deneme Urun 0001' }).click();
      await page.locator('#hs-ek summary').click();
      await page.locator('#hs-musteri').click();
    } else {
      await page.goto(eczam.base + '/#satis');
      await page.locator('#pos-arama').waitFor();
      await page.keyboard.press('F9');
    }
    const ara = page.locator(mobil ? '#ms-ara' : '#hs-musteri');
    const sonuc = page.locator(mobil ? '#ms-liste' : '#hs-musteri-sonuc');
    const eski = sonuc.getByRole('button', { name: 'Deneme Müşteri Bir' });
    await ara.fill('Deneme Müşteri Bir');
    await expect(eski).toBeVisible();
    let birak;
    const bekle = new Promise((resolve) => { birak = resolve; });
    await page.route('**/api/musteriler?*', async (route) => {
      await bekle;
      await route.continue();
    });
    try {
      await ara.fill('Deneme Müşteri İki');
      await expect(eski).toBeHidden();
    } finally {
      birak();
    }
    await expect(sonuc.getByRole('button', { name: 'Deneme Müşteri İki' })).toBeVisible();
  });
}

test('300 ürünün ilk 100 satırı açılır, devamı eklenir ve arama sunucuya gider', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 300);
  await girisYap(page.request, eczam);
  await page.addInitScript(() => sessionStorage.setItem('eczanem-arama-seed', 'Deneme Urun'));
  await page.goto(eczam.base + '/#ilaclar');
  const satirlar = page.locator('#ilac-tbody tr');
  await expect(satirlar).toHaveCount(100);
  await expect(page.locator('#ilac-sayfa')).toHaveText('100 / 300');
  const devam = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/ilaclar/ara' && url.searchParams.get('offset') === '100' && r.ok();
  });
  await page.getByRole('button', { name: 'Daha fazla göster' }).click();
  const ikinci = await (await devam).json();
  expect(ikinci.satirlar).toHaveLength(100);
  await expect(satirlar).toHaveCount(200);
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  await expect(satirlar.nth(100)).toContainText(ikinci.satirlar[0].ad);
  await expect(satirlar.filter({ hasText: 'Deneme Urun 0300' })).toHaveCount(0);
  const arama = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/ilaclar/ara' && url.searchParams.get('q') === 'Deneme Urun 0300' &&
      url.searchParams.get('offset') === '0' && r.ok();
  });
  await page.locator('#ilac-ara').fill('Deneme Urun 0300');
  expect((await (await arama).json()).toplam).toBe(1);
  await expect(satirlar).toHaveCount(1);
  await expect(satirlar.first()).toContainText('Deneme Urun 0300');
  await expect(page.getByRole('button', { name: 'Daha fazla göster' })).toBeDisabled();
});

test('5.000 ürünle açılış ve ana listeler 1 MB altında JSON alır', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  urunleriOlustur(vt, 5000);
  const satis = vt.prepare('INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar) VALUES (1, 20000, 20000)').run().lastInsertRowid;
  vt.exec(`
    INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 1 FROM ilaclar WHERE barkod LIKE '988%';
    INSERT INTO musteriler (ad_soyad, saglik_notu)
      SELECT replace(ad, 'Urun', 'Musteri'), 'Deneme notu' FROM ilaclar WHERE barkod LIKE '988%';
  `);
  vt.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar)
    SELECT id, 1, 'Deneme Parti', ?, 1, 1 FROM ilaclar WHERE barkod LIKE '988%'`).run(yerelGun(10));
  vt.prepare(`INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam)
    SELECT ?, id, ad, 1, 4, 4 FROM ilaclar WHERE barkod LIKE '988%'`).run(satis);
  await girisYap(page.request, eczam);

  const yanitlar = [];
  page.on('response', (r) => {
    if (r.headers()['content-type']?.includes('application/json')) {
      yanitlar.push(r.body().then((body) => ({ url: r.url(), bayt: body.length }), (err) => ({ url: r.url(), hata: err.message })));
    }
  });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('.gst-stok')).toBeVisible();
  for (const [sayfa, secici] of [
    ['ilaclar', '#ilac-tbody tr:nth-child(100)'],
    ['stok', '#stok-uyarilar tbody tr:nth-child(100)'],
    // Uzun liste sanal çizilir: 100 satırın yüklendiğini tablo satır sayısı bildirir.
    ['stok-analizi', '#sa-icerik table[aria-rowcount="101"]'],
    ['musteriler', '#musteri-tbody tr:nth-child(100)'],
    ['raporlar', '#rapor-tip'],
    ['satis', '#pos-musteri-ara'],
    ['istekler', '#ist-form [name="musteri_id"]'],
    ['bildirimler', '#bildirim-form [name="musteri_id"]'],
    ['hasta-takip', '#ht-musteri-ara']
  ]) {
    await page.goto(eczam.base + '/#' + sayfa);
    await expect(page.locator(secici).first()).toBeAttached();
    if (sayfa === 'stok-analizi') {
      await page.locator('[data-sekme="skt"]').click();
      await expect(page.locator('#sa-icerik')).toContainText('Deneme Parti');
      await page.locator('[data-sekme="grup"]').click();
      await expect(page.locator('#sa-icerik')).toContainText('Kategoriye göre');
    }
    if (sayfa === 'raporlar') {
      await page.locator('#rapor-tip').selectOption('abc');
      await expect(page.locator('#rapor-tbody tr')).toHaveCount(100);
      await page.locator('#abc-devam').click();
      await expect(page.locator('#rapor-tbody tr')).toHaveCount(200);
    }
    if (sayfa === 'musteriler') {
      await page.locator('#musteri-sonraki').click();
      await expect(page.locator('#musteri-tbody tr')).toHaveCount(200);
    }
    if (sayfa === 'satis') {
      await page.locator('#pos-musteri-ara').fill('Deneme Musteri 5000');
      await page.getByRole('option', { name: 'Deneme Musteri 5000' }).click();
      await expect(page.locator('#pos-musteri')).not.toHaveValue('');
      await expect(page.locator('#pos-saglik-uyarisi')).toContainText('Deneme notu');
    }
    if (sayfa === 'hasta-takip') {
      await page.locator('#ht-musteri-ara').fill('Deneme Musteri 5000');
      await page.getByRole('option', { name: 'Deneme Musteri 5000' }).click();
      await expect(page.locator('#ht-veri')).toContainText('Henüz ölçüm yok.');
      await page.locator('#ht-musteri-ara').clear();
      await expect(page.locator('#ht-form')).toHaveCount(0);
    }
  }
  await page.waitForLoadState('networkidle');
  const sonuclar = await Promise.all(yanitlar);
  const beklenen = new Map([
    ['/api/ilaclar/ara', 'limit'], ['/api/ilaclar/uyarilar', 'limit'], ['/api/stok-analizi', 'limit'],
    ['/api/musteriler', 'limit'], ['/api/musteriler/segmentler', 'ozet'], ['/api/raporlar/abc', 'limit']
  ]);
  for (const yol of beklenen.keys()) expect(sonuclar.some(({ url }) => new URL(url).pathname === yol), yol).toBe(true);
  for (const { url, bayt, hata } of sonuclar) {
    expect(hata, url).toBeUndefined();
    expect(bayt, url).toBeLessThan(1_000_000);
    const adres = new URL(url);
    const sinir = beklenen.get(adres.pathname);
    if (sinir) expect(adres.searchParams.has(sinir), url).toBe(true);
  }
});

test('mobil müşteri listesi ve satış seçicisi sonuçları sunucudan sınırlı alır', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 1);
  eczam.veritabani.exec(`
    WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 300)
    INSERT INTO musteriler (ad_soyad) SELECT 'Deneme Musteri ' || printf('%03d', x) FROM n
  `);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/musteriler');
  const satirlar = page.locator('#m-liste [data-id]');
  await expect(satirlar).toHaveCount(100);
  await page.locator('#m-devam').click();
  await expect(satirlar).toHaveCount(200);
  await page.locator('#m-sirala').selectOption('ad_ters');
  await expect(satirlar).toHaveCount(100);
  await expect(satirlar.filter({ hasText: 'Deneme Musteri 300' })).toHaveCount(1);
  await page.locator('#m-ara').fill('Deneme Musteri 300');
  await expect(satirlar).toHaveCount(1);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Deneme Urun 0001');
  await page.locator('#hs-ara button[data-id]').filter({ hasText: 'Deneme Urun 0001' }).click();
  await page.locator('#hs-ek summary').click();
  await page.locator('#hs-musteri').click();
  await expect(page.locator('#ms-liste [data-id]')).toHaveCount(8);
  const arama = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/musteriler' && url.searchParams.get('limit') === '8' &&
      url.searchParams.get('q') === 'Deneme Musteri 300' && r.ok();
  });
  await page.locator('#ms-ara').fill('Deneme Musteri 300');
  expect(await (await arama).json()).toHaveLength(1);
  await page.getByRole('button', { name: /Deneme Musteri 300/ }).click();
  await expect(page.locator('#hs-musteri')).toHaveText('Değiştir');
});

test('ürün listesi ilk sayfadan son sayfaya kadar sayfalı gider ve ilk sayfa 100 KiB altında kalır', async ({ page, eczam }) => {
  urunleriOlustur(eczam.veritabani, 250);
  await girisYap(page.request, eczam);
  await page.addInitScript(() => sessionStorage.setItem('eczanem-arama-seed', 'Deneme Urun'));
  const katalogIstekleri = [];
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/api/ilaclar' || url.pathname === '/api/ilaclar/ara') {
      katalogIstekleri.push(r.body().then((b) => ({ pathname: url.pathname, offset: url.searchParams.get('offset'), bayt: b.length })));
    }
  });
  await page.goto(eczam.base + '/#ilaclar');
  const satirlar = page.locator('#ilac-tbody tr');
  const devam = page.locator('#ilac-sonra');
  await expect(satirlar).toHaveCount(100);
  await expect(page.locator('#ilac-sayfa')).toHaveText('100 / 250');
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  await expect(devam).toBeEnabled();

  await devam.click();
  await expect(satirlar).toHaveCount(200);
  await expect(page.locator('#ilac-sayfa')).toHaveText('200 / 250');

  await devam.click();
  await expect(satirlar).toHaveCount(250);
  await expect(page.locator('#ilac-sayfa')).toHaveText('250 / 250');
  await expect(satirlar.last()).toContainText('Deneme Urun 0250');
  await expect(devam).toBeDisabled();

  const olculen = await Promise.all(katalogIstekleri);
  expect(olculen.map((x) => [x.pathname, x.offset])).toEqual([
    ['/api/ilaclar/ara', '0'],
    ['/api/ilaclar/ara', '100'],
    ['/api/ilaclar/ara', '200']
  ]);
  expect(olculen[0].bayt).toBeLessThanOrEqual(100 * 1024);

  // UrunSecici de /api/ilaclar/ara ile sayfali calisir
  await page.goto(eczam.base + '/#stok');
  const seciciIstek = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/ilaclar/ara' && url.searchParams.get('limit') === '20' && r.ok();
  });
  await page.locator('[data-form-ac="stok-panel"]').click();
  await page.locator('[data-urun-secici] input[type="search"]').first().fill('Deneme Urun 0250');
  const seciciYanit = await seciciIstek;
  const params = new URL(seciciYanit.url()).searchParams;
  expect(params.get('offset')).toBe('0');
  expect(params.has('filtre')).toBe(false);
  expect((await seciciYanit.body()).length).toBeLessThanOrEqual(100 * 1024);
  await expect(page.getByRole('option', { name: /Deneme Urun 0250/ })).toBeVisible();
});

test('stok analizi uzun listede görünen satırları tutar; seçim, klavye, filtre ve ekran okuyucu sırası korunur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  urunleriOlustur(vt, 300);
  vt.exec(`UPDATE ilac_stok SET stok = 0;
    INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, 1, 5 FROM ilaclar WHERE barkod LIKE '988%'`);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#stok-analizi');
  const tablo = page.locator('#sa-icerik table');
  const satirlar = page.locator('#sa-icerik tbody tr[data-sanal]');
  await expect(page.locator('#sa-sayi')).toHaveText('100 / 300');
  await expect(tablo).toHaveAttribute('aria-rowcount', '101');
  await expect(satirlar.first()).toHaveAttribute('aria-rowindex', '2');
  await expect(satirlar.first()).toContainText('Deneme Urun 0001');
  expect(await satirlar.count()).toBeLessThan(60);

  const devam = page.getByRole('button', { name: 'Daha fazla göster' });
  await devam.click();
  await expect(page.locator('#sa-sayi')).toHaveText('200 / 300');
  await devam.click();
  await expect(page.locator('#sa-sayi')).toHaveText('300 / 300');
  await expect(tablo).toHaveAttribute('aria-rowcount', '301');
  const dugum = () => page.evaluate(() => document.getElementsByTagName('*').length);
  expect(await satirlar.count()).toBeLessThan(60);
  expect(await dugum()).toBeLessThanOrEqual(1500);

  // Kaydırınca pencere kayar; son satır gerçek sırasıyla görünür, düğüm sayısı artmaz.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const son = page.locator('#sa-icerik tbody tr[aria-rowindex="301"]');
  await expect(son).toContainText('Deneme Urun 0300');
  await expect(son).toBeInViewport();
  await expect(page.locator('#sa-icerik tbody tr[aria-rowindex="2"]')).toHaveCount(0);
  expect(await dugum()).toBeLessThanOrEqual(1500);

  // Seçim: kaydırılan penceredeki düğme doğru ürünün kartını açar.
  const beklenenId = vt.prepare("SELECT id FROM ilaclar WHERE ad = 'Deneme Urun 0290'").get().id;
  await page.evaluate(() => {
    const asil = Storage.prototype.setItem;
    window.kartSecimi = [];
    Storage.prototype.setItem = function (k, v) {
      if (k === 'eczam:kart-id') window.kartSecimi.push(v);
      return asil.call(this, k, v);
    };
  });
  await page.locator('#sa-icerik [data-kart]', { hasText: 'Deneme Urun 0290' }).click();
  await expect(page).toHaveURL(/#ilac-karti/);
  expect(await page.evaluate(() => window.kartSecimi)).toEqual([String(beklenenId)]);

  // Klavye: Tab satır satır ilerler; pencere odağı izler ve düğüm sayısı sınırda kalır.
  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-sayi')).toHaveText('100 / 300');
  await page.locator('#sa-icerik [data-kart]', { hasText: 'Deneme Urun 0001' }).focus();
  // Kaydırma güncellemesi hiç çalışmasa da (yavaş makinede geciken kare) Tab sıradaki satıra gider.
  await page.evaluate(() => {
    window.asilKare = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
  });
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Deneme Urun 0041');
  await page.evaluate(() => { window.requestAnimationFrame = window.asilKare; });
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Deneme Urun 0081');
  await expect(page.locator(':focus')).toBeInViewport();
  await expect(page.locator(':focus').locator('xpath=ancestor::tr')).toHaveAttribute('aria-rowindex', '82');
  expect(await dugum()).toBeLessThanOrEqual(1500);
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator(':focus')).toHaveText('Deneme Urun 0080');

  // Filtre: kısa sonuçta sanal pencere kapanır, satırlar düz çizilir.
  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-sayi')).toHaveText('100 / 300');
  await page.locator('#sa-ara').fill('deneme urun 029');
  await expect(page.locator('#sa-sayi')).toHaveText('10 / 10');
  await expect(page.locator('#sa-icerik tbody tr')).toHaveCount(10);
  await expect(page.locator('#sa-icerik table')).not.toHaveAttribute('aria-rowcount', /.*/);
  await expect(page.locator('#sa-icerik tbody tr[data-sanal]')).toHaveCount(0);
  await page.locator('#sa-ara').fill('');
  await expect(page.locator('#sa-sayi')).toHaveText('100 / 300');
  await expect(tablo).toHaveAttribute('aria-rowcount', '101');
  expect(hatalar).toEqual([]);
});
