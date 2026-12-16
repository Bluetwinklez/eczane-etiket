/* global requestAnimationFrame, document, getComputedStyle */
// Hiz butcesi (Paket 07): Ana sayfada ilk KPI yalnizca satis/ilac ozetleriyle cizilir;
// geciken destek kartlari ilk KPI'yi bekletmez, yerlesim kaymasi yapmaz ve rota degisince eski yanit yoksayilir.
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

const DESTEK_DESEN = /\/api\/(emanetler|recete-kontrol\/ozet|satislar\?limit=|gorevler|nobetler|faturalar|hedefler\/aktif|stok-analizi\/ozet|satislar\/sgk-gruplari)/;

function kapiOlustur() {
  let ac;
  const soz = new Promise((resolve) => { ac = resolve; });
  return { soz, ac };
}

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

test('POS barkod hiz butcesi: 20 farkli barkod ardisik gercek sepet mutasyonu yapar, odak ve isaretler korunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const urunEkle = vt.prepare(
    'INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, ?, 0, 5, 10, 20)'
  );
  const stokEkle = vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 25)');
  const barkodlar = [];
  for (let i = 1; i <= 20; i++) {
    const ad = `Deneme Barkod ${String(i).padStart(2, '0')}`;
    const barkod = `8699988${String(i).padStart(6, '0')}`;
    const id = Number(urunEkle.run(ad, barkod, 'Vitamin', 'Deneme Lab').lastInsertRowid);
    stokEkle.run(id);
    barkodlar.push({ ad, barkod });
  }

  await girisYap(page.request, eczam);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis', { waitUntil: 'networkidle' });

  const arama = page.locator('#pos-arama');
  await expect(arama).toBeVisible();
  await arama.focus();

  for (let i = 0; i < barkodlar.length; i++) {
    const { ad, barkod } = barkodlar[i];
    await arama.fill(barkod);
    await arama.press('Enter');
    await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(i + 1);
    await expect(page.locator('#sepet-liste')).toContainText(ad);
    await expect(arama).toBeFocused();
  }

  const olcumler = await page.evaluate(() =>
    performance.getEntriesByName('eczam:pos-barkod-ekle').map((e) => e.duration)
  );
  expect(olcumler.length).toBe(20);
  const sirali = [...olcumler].sort((a, b) => a - b);
  const p95 = sirali[Math.min(sirali.length - 1, Math.ceil(0.95 * sirali.length) - 1)];
  // PR kapisi (4x CPU): her barkod hizli tamamlanmali ve p95 belirgin regresyon yapmamali
  expect(p95).toBeLessThan(200);
  expect(hatalar).toEqual([]);
});

test('POS arama onceligi: geciken eski arama yaniti son sonucu ezmez ve yanlis urun eklenmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const u1 = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati) VALUES ('Deneme Yavas Urun', '8699977000001', 'Vitamin', 'Deneme Lab', 0, 5, 10, 20)").run().lastInsertRowid);
  const u2 = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati) VALUES ('Deneme Hizli Urun', '8699977000002', 'Vitamin', 'Deneme Lab', 0, 5, 10, 30)").run().lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(u1);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(u2);

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis', { waitUntil: 'networkidle' });

  const eskiKapi = kapiOlustur();
  let eskiIstekGeldi = false;
  await page.route(/\/api\/ilaclar\/ara\?/, async (route) => {
    const url = route.request().url();
    if (url.includes('Deneme+Yavas') || url.includes('Deneme%20Yavas')) {
      eskiIstekGeldi = true;
      await eskiKapi.soz;
    }
    await route.continue();
  });

  const arama = page.locator('#pos-arama');
  await arama.fill('Deneme Yavas');
  await page.waitForTimeout(120);
  expect(eskiIstekGeldi).toBe(true);

  // Eski istek kapida beklerken yeni arama yapilir
  await arama.fill('Deneme Hizli');
  await expect(page.locator('#arama-tbody')).toContainText('Deneme Hizli Urun');

  // Eski istek simdi serbest birakilir; yeni sonucu ezmemeli
  eskiKapi.ac();
  await page.waitForTimeout(150);
  await expect(page.locator('#arama-tbody')).toContainText('Deneme Hizli Urun');
  await expect(page.locator('#arama-tbody')).not.toContainText('Deneme Yavas Urun');

  await arama.press('Enter');
  await expect(page.locator('#sepet-liste')).toContainText('Deneme Hizli Urun');
  await expect(page.locator('#sepet-liste')).not.toContainText('Deneme Yavas Urun');
  expect(hatalar).toEqual([]);
});

test('hafif kip: modal ve cubuk efektleri kapatilir, klavye Esc calisir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.addInitScript(() => localStorage.setItem('eczam_hafif', '1'));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis', { waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');

  const cubukStil = await page.evaluate(() => {
    const yan = getComputedStyle(document.querySelector('.sidebar'));
    const ikon = getComputedStyle(document.querySelector('.topbar .ikon-btn'));
    return {
      yanBlur: yan.backdropFilter,
      yanGolge: yan.boxShadow,
      ikonBlur: ikon.backdropFilter
    };
  });
  expect(cubukStil.yanBlur).toBe('none');
  expect(cubukStil.yanGolge).toBe('none');
  expect(cubukStil.ikonBlur).toBe('none');

  await page.locator('#pos-bekleyenler').click();
  await expect(page.locator('.modal')).toBeVisible();
  const modalStil = await page.evaluate(() => {
    const perde = getComputedStyle(document.querySelector('.modal-backdrop'));
    const pencere = getComputedStyle(document.querySelector('.modal'));
    return {
      perdeBlur: perde.backdropFilter,
      pencereAnim: pencere.animationName,
      pencereGolge: pencere.boxShadow
    };
  });
  expect(modalStil.perdeBlur).toBe('none');
  expect(modalStil.pencereAnim).toBe('none');
  expect(modalStil.pencereGolge).toBe('none');

  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});
