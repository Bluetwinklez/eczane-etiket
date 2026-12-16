/* global requestAnimationFrame, document, window, MutationObserver, getComputedStyle */
// Hiz butcesi (Paket 07): Ana sayfada ilk KPI yalnizca satis/ilac ozetleriyle cizilir;
// geciken destek kartlari ilk KPI'yi bekletmez, yerlesim kaymasi yapmaz ve rota degisince eski yanit yoksayilir.
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');
const { istatistik, sentetikVeriDoldur } = require('../tests/hiz-fiksturu');

const DESTEK_DESEN = /\/api\/(emanetler|recete-kontrol\/ozet|satislar\?limit=|gorevler|nobetler|faturalar|hedefler\/aktif|stok-analizi\/ozet|satislar\/sgk-gruplari)/;

function kapiOlustur() {
  let ac;
  const soz = new Promise((resolve) => { ac = resolve; });
  return { soz, ac };
}

test('POS bütçesi: 20 farklı barkod ve 20 son arama sonucu', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const buyukOlcum = Boolean(process.env.ECZAM_POS_OLCUM);
  const urunSayisi = buyukOlcum ? 20000 : 500;
  sentetikVeriDoldur(eczam.veritabani, {
    urun: urunSayisi, musteri: 0, satis: 0, satisKalemi: 0, fatura: 0, faturaKalemi: 0
  });
  if (buyukOlcum) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.waitForLoadState('networkidle');
  const arama = page.locator('#pos-arama');
  const barkodSureleri = [];
  const aramaSureleri = [];

  async function gozle(olay, secici, ad) {
    await arama.evaluate((input, { olay, secici, ad }) => {
      window.posOlcum = new Promise((resolve, reject) => {
        let baslangic;
        input.addEventListener(olay, (e) => { baslangic = e.timeStamp; }, { capture: true, once: true });
        const gozlem = new MutationObserver(() => {
          if (baslangic === undefined || !Array.from(document.querySelectorAll(secici)).some((el) =>
            el.firstChild?.textContent === ad)) return;
          clearTimeout(zamanAsimi);
          gozlem.disconnect();
          resolve(performance.now() - baslangic);
        });
        gozlem.observe(document.querySelector(olay === 'input' ? '#arama-tbody' : '#sepet-liste'), { childList: true, subtree: true });
        const zamanAsimi = setTimeout(() => {
          gozlem.disconnect();
          reject(new Error('Beklenen POS güncellemesi gelmedi: ' + ad));
        }, 5000);
      });
    }, { olay, secici, ad });
  }

  for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
    const ad = `Deneme Urun ${i}`;
    const barkod = `86999${String(i).padStart(8, '0')}`;
    await arama.fill(barkod);
    await gozle('keydown', '#sepet-liste .cart-item .name', ad);
    await arama.press('Enter');
    barkodSureleri.push(await page.evaluate(() => window.posOlcum));
    await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(i - urunSayisi + 20);
    await expect(page.getByRole('spinbutton', { name: `Adet · ${ad}`, exact: true })).toHaveValue('1');
    await expect(arama).toBeFocused();
    const isaretler = await page.evaluate(() => [
      performance.getEntriesByName('pos-enter', 'mark').length,
      performance.getEntriesByName('pos-sepet-mutasyonu', 'mark').length,
      performance.getEntriesByName('pos-enter-sepet', 'measure').length
    ]);
    expect(isaretler).toEqual([1, 1, 1]);
  }

  for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
    const ad = `Deneme Urun ${i}`;
    await gozle('input', '#arama-tbody .pos-urun-sec', ad);
    await arama.fill(ad);
    aramaSureleri.push(await page.evaluate(() => window.posOlcum));
  }

  const barkod = istatistik(barkodSureleri);
  const aramaSonucu = istatistik(aramaSureleri);
  console.log('POS ölçümü (ms)', { barkod, arama: aramaSonucu });
  if (!buyukOlcum) {
    expect(barkod.p95, 'Barkod Enter → gerçek sepet satırı (ms)').toBeLessThanOrEqual(100);
    expect(aramaSonucu.p95, 'Son input → doğru sonuç (ms)').toBeLessThanOrEqual(300);
  }
});

test('ölçüm: cam girişinde ve hafif kipte en uzun görev', async ({ browser, eczam }) => {
  test.skip(!process.env.ECZAM_POS_OLCUM, '20 temiz bağlamlı yerel ölçüm');
  test.setTimeout(300000);
  for (const hafif of [false, true]) {
    const sureler = [];
    for (let i = 0; i < 20; i++) {
      const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
      try {
        const page = await context.newPage();
        await page.addInitScript((hafif) => {
          if (hafif) localStorage.setItem('eczam_hafif', '1');
          window.uzunGorevler = [];
          new PerformanceObserver((liste) => window.uzunGorevler.push(...liste.getEntries().map((gorev) => gorev.duration)))
            .observe({ type: 'longtask', buffered: true });
          document.addEventListener('submit', () => sessionStorage.setItem('posGirisEnUzun', Math.max(0, ...window.uzunGorevler)), { once: true });
        }, hafif);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto(eczam.base + '/login.html');
        await page.fill('#kullanici_adi', 'admin');
        await page.fill('#sifre', eczam.sifre);
        await page.locator('#login-form button[type="submit"]').click();
        await expect(page.locator('.v15-kpi-deger').first()).toBeVisible({ timeout: 20000 });
        sureler.push(await page.evaluate(async () => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return Math.max(Number(sessionStorage.getItem('posGirisEnUzun')), ...window.uzunGorevler);
        }));
      } finally {
        await context.close();
      }
    }
    console.log('Girişte en uzun görev (ms)', { hafif, ...istatistik(sureler) });
  }
});

test('geciken aynı sorgu geri döndüğünde son sonuç kalır ve Enter bekleyen isteği paylaşır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const ilkIstek = kapiOlustur();
  const sonIstek = kapiOlustur();
  const ilkYanit = kapiOlustur();
  const sonYanit = kapiOlustur();
  let istekSayisi = 0;
  await page.route((url) => /^\/api\/ilaclar(?:\/ara)?$/.test(url.pathname) && url.searchParams.get('q') === 'Deneme Urun', async (route) => {
    const ilk = ++istekSayisi === 1;
    (ilk ? ilkIstek : sonIstek).ac();
    await (ilk ? ilkYanit : sonYanit).soz;
    const satirlar = [{ id: ilk ? 1001 : 1002, ad: ilk ? 'Deneme Urun 1' : 'Deneme Urun 2', satis_fiyati: 10, stok: 10 }];
    await route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/ara') ? { satirlar } : satirlar });
  });
  const arama = page.locator('#pos-arama');
  await arama.fill('Deneme Urun');
  await ilkIstek.soz;
  await arama.fill('Başka sorgu');
  await arama.fill('Deneme Urun');
  await sonIstek.soz;
  await arama.press('Enter');
  sonYanit.ac();
  await expect(page.locator('#sepet-liste')).toContainText('Deneme Urun 2');
  const eskisi = page.waitForResponse((r) => r.url().includes('q=Deneme+Urun'));
  ilkYanit.ac();
  await eskisi;
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#arama-tbody .pos-urun-sec')).toHaveText('Deneme Urun 2');
  expect(istekSayisi).toBe(2);
});

test('barkod Enter tam eşleşmeyi ekler, stok sınırında sepet mutasyonu ölçülmez', async ({ page, eczam }) => {
  const barkod = '9900100000005';
  const vt = eczam.veritabani;
  const ekle = vt.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 10)');
  const benzer = ekle.run(`Deneme Urun 1 ${barkod}`, '9900100000012').lastInsertRowid;
  const tam = ekle.run('Deneme Urun 2', barkod).lastInsertRowid;
  const stok = vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)');
  stok.run(benzer);
  stok.run(tam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const arama = page.locator('#pos-arama');
  await arama.fill(barkod);
  await arama.press('Enter');
  const adet = page.getByRole('spinbutton', { name: 'Adet · Deneme Urun 2', exact: true });
  await expect(adet).toHaveValue('1');
  await arama.press('Enter');
  await expect(adet).toHaveValue('1');
  await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(1);
  expect(await page.evaluate(() => performance.getEntriesByName('pos-sepet-mutasyonu', 'mark'))).toHaveLength(0);
  await expect(arama).toBeFocused();
});

test('hafif kip pencere ve görünüm çubuğu geçişlerini keser, klavye ve kayıtlı tercih çalışır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.addInitScript(() => localStorage.setItem('eczam:anasayfa-gorunum', 'klasik'));
  await page.goto(eczam.base + '/#anasayfa');
  const cubuk = page.locator('.gorunum-cubugu button').first();
  const gecis = (el) => getComputedStyle(el).transitionProperty;
  expect(await cubuk.evaluate(gecis)).toContain('background');
  await page.evaluate(() => window.EczamHafifKip.ayarla(true));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');
  await cubuk.focus();
  await expect(cubuk).toBeFocused();
  expect(await cubuk.evaluate(gecis)).toBe('none');
  await page.goto(eczam.base + '/#satis');
  const ac = page.locator('#pos-musteri-ekle');
  await ac.press('Enter');
  const pencere = page.locator('#hizli-musteri-form');
  await expect(pencere.locator('[name="ad_soyad"]')).toBeFocused();
  expect(await pencere.locator('button').first().evaluate(gecis)).toBe('none');
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  await expect(ac).toBeFocused();
});

test('geciken destek kartlari ilk KPI yi bekletmez; fatura karti ve rozeti sonradan bagimsiz dolar', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_ad, tarih, toplam) VALUES (1, 'elle', 'okundu', 'HIZ-F1', 'Deneme Depo 1', '2025-04-10', 240)").run();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.setViewportSize({ width: 1366, height: 768 });

  const destekKapi = kapiOlustur();
  let bekleyenDestek = 0;
  await page.route(DESTEK_DESEN, async (route) => {
    bekleyenDestek += 1;
    await destekKapi.soz;
    await route.continue();
  });

  await page.goto(eczam.base + '/login.html', { waitUntil: 'load' });
  await page.fill('#kullanici_adi', 'admin');
  await page.fill('#sifre', eczam.sifre);
  await page.click('#login-form button[type="submit"]');

  // Tum destek karti istekleri kapida beklerken ilk KPI cizilir.
  const kpiDeger = page.locator('.v15-kpiler .v15-kpi-deger').first();
  await kpiDeger.waitFor({ state: 'visible', timeout: 20000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  expect(bekleyenDestek).toBeGreaterThan(0);
  await expect(page.locator('.v15-kpiler')).toContainText('Bugünkü ciro');
  await expect(page.locator('.v15-kpiler')).toContainText('Stok uyarıları');
  await expect(page.locator('.v15-card', { hasText: 'Deneme Depo 1' })).toHaveCount(0);
  const ilkKutu = await page.locator('.v15-kpi[data-kpi="hedef"]').boundingBox();

  // Destek karti kapisi acilinca fatura karti ve ust serit rozeti bagimsiz olarak gelir.
  destekKapi.ac();
  await expect(page.locator('.v15-card', { hasText: 'Deneme Depo 1' })).toBeVisible({ timeout: 10000 });
  const faturaLink = page.locator('a.v15-tool[data-ribbon="faturalar"]');
  await expect(faturaLink).toHaveAttribute('href', '#faturalar?durum=onay_bekleyen');
  await expect(faturaLink.locator('.v15-cnt')).toHaveText('1');

  // Destek kartlari geldikten sonra hedef KPI kartinin yuksekligi kaymaz.
  const sonKutu = await page.locator('.v15-kpi[data-kpi="hedef"]').boundingBox();
  expect(Math.abs(sonKutu.height - ilkKutu.height)).toBeLessThanOrEqual(8);
  expect(hatalar).toEqual([]);
});

test('yeni rotaya gecildiginde geciken ana sayfa destek karti yaniti yeni sayfayi bozmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });

  const destekKapi = kapiOlustur();
  await page.route(DESTEK_DESEN, async (route) => {
    await destekKapi.soz;
    await route.continue();
  });

  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('.v15-kpiler .v15-kpi-deger').first().waitFor({ state: 'visible', timeout: 20000 });

  // Destek kartlari donmeden baska bir rotaya gec.
  await page.locator('.v15-tool[href="#ilaclar"]').click();
  await expect(page).toHaveURL(/#ilaclar$/);

  // Eski destek karti yanitlari simdi doner; yeni sayfayi bozmamali.
  destekKapi.ac();
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/#ilaclar$/);
  await expect(page.locator('.v15-board')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('kasiyer rolunde fatura ve yonetici destek kartlari istenmez, ilk KPI hemen cizilir', async ({ page, eczam }) => {
  const istekler = [];
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('request', (r) => {
    if (r.url().includes('/api/')) istekler.push(r.url());
  });

  const sifre = 'HizButce-kasiyer-7x!';
  const { hash, salt } = hashPassword(sifre);
  eczam.veritabani.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'").run(hash, salt);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'kasiyer', sifre } });
  expect(yanit.status()).toBe(200);

  const destekKapi = kapiOlustur();
  let bekleyenDestek = 0;
  await page.route(DESTEK_DESEN, async (route) => {
    bekleyenDestek += 1;
    await destekKapi.soz;
    await route.continue();
  });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('.v15-kpiler .v15-kpi-deger').first()).toBeVisible({ timeout: 20000 });
  expect(bekleyenDestek).toBeGreaterThan(0);

  destekKapi.ac();
  await page.waitForLoadState('networkidle');

  expect(istekler.filter((u) => /\/api\/(faturalar|emanetler|stok-analizi|satislar\/sgk-gruplari|kamu)/.test(u))).toEqual([]);
  await expect(page.locator('.v15-fpill[data-filtre="emanet"]')).toHaveCount(0);
  await expect(page.locator('a.v15-tool[data-ribbon="faturalar"]')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});
