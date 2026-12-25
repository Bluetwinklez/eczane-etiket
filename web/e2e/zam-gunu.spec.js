/* global document, innerWidth -- page.evaluate içinde tarayıcıda çalışır */
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun, yerelGunUtcBaslangic } = require('../server/zaman');

// Kontrast, tema geçişinin ara renginde değil son renginde ölçülür.
test.use({ reducedMotion: 'reduce' });

test('fiyat listesi açılışındaki geç yanıt yüklenen dosyanın farklarını silmez', async ({ page, eczam }) => {
  eczam.veritabani.prepare("INSERT INTO ilaclar(ad,barkod,satis_fiyati) VALUES ('Sentetik erken yükleme','9900000012390',10)").run();
  await girisYap(page.request, eczam);
  let serbestBirak, geldi;
  const bekle = new Promise((resolve) => { serbestBirak = resolve; });
  const ilkIstek = new Promise((resolve) => { geldi = resolve; });
  let ilk = true;
  await page.route('**/api/fiyat-listesi/farklar?*', async (route) => {
    if (!ilk) return route.continue();
    ilk = false;
    const yanit = await route.fetch();
    geldi();
    await bekle;
    await route.fulfill({ response: yanit });
  });
  try {
    await page.goto(eczam.base + '/#etiketler?zam=1');
    await ilkIstek;
    await page.locator('#fl-dosya').setInputFiles({ name: 'sentetik-erken.csv', mimeType: 'text/csv', buffer: Buffer.from('Barkod;PSF\n9900000012390;12\n') });
    await expect(page.locator('#fl-farklar')).toContainText('Sentetik erken yükleme');
    serbestBirak();
    await expect(page.getByRole('link', { name: 'Zam günü hazırlığına dön' })).toBeVisible();
    await expect(page.locator('#fl-farklar')).toContainText('Sentetik erken yükleme');
  } finally { serbestBirak(); }
});

test('390 px ve klavyeyle zam hazırlığı, onaylı sipariş ve fiyat aktarımından etikete geçiş', async ({ page, eczam }) => {
  test.setTimeout(120000);
  const vt = eczam.veritabani;
  const tarih = yerelGun();
  const ad = 'Sentetik <ürün> & deneme';
  const kategori = 'Sentetik <kategori>';
  const urun = Number(vt.prepare('INSERT INTO ilaclar(ad,barkod,kategori,receteli,alis_fiyati,satis_fiyati) VALUES(?,?,?,1,10.01,20.03)')
    .run(ad, '9900000012345', kategori).lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok(ilac_id,sube_id,stok) VALUES(?,1,2)').run(urun);
  const satis = Number(vt.prepare('INSERT INTO satislar(sube_id,tarih) VALUES(1,?)').run(yerelGunUtcBaslangic(tarih)).lastInsertRowid);
  vt.prepare('INSERT INTO satis_kalemleri(satis_id,ilac_id,ilac_adi,adet,birim_fiyat,ara_toplam) VALUES(?,?,?,24,20.03,480.72)').run(satis, urun, ad);
  vt.prepare('INSERT INTO ilac_partileri(ilac_id,sube_id,miktar,giris_miktari,skt) VALUES(?,1,2,2,?)').run(urun, tarih);
  const ted = Number(vt.prepare("INSERT INTO tedarikciler(firma_adi) VALUES('Sentetik deneme deposu')").run().lastInsertRowid);
  const hatalar = [];
  page.on('pageerror', (err) => hatalar.push(err.message));
  await girisYap(page.request, eczam);
  const kategoriler = await page.request.get(eczam.base + '/api/zam-gunu/kategoriler');
  expect(kategoriler.status(), await kategoriler.text()).toBe(200);
  expect(await kategoriler.json()).toContain(kategori);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#zam-gunu');
  const ekran = page.locator('#content');
  await expect(page.locator('#zam-oran')).toHaveValue('');
  await expect(page.locator('#zam-hafta')).toHaveValue('6');
  await page.getByLabel('Beklenen artış (%)', { exact: true }).fill('10');
  await page.getByLabel('Beklenen artış tarihi', { exact: true }).fill(tarih);
  await page.getByLabel('Kapsam', { exact: true }).selectOption('kategori');
  await page.getByLabel('Kategori', { exact: true }).selectOption(kategori);
  await page.getByLabel('Nakit sınırı (TL, isteğe bağlı)').fill('50.05');
  await page.locator('#zam-hesapla').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#zam-durum')).toContainText('tamamlandı');
  await expect(page.locator('#zam-sonuc')).toContainText(ad);
  await expect(page.locator('#zam-sonuc')).toContainText('satılması zor');
  await expect(page.locator('#zam-sonuc')).toContainText('50,05');
  expect(await ekran.locator('ürün').count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Yeni ekranın iki temada AA kontrastı ve erişilebilirliği.
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
    const { violations } = await new AxeBuilder({ page }).include('#content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.map((v) => ({ id: v.id, hedef: v.nodes.map((n) => n.target) }))).toEqual([]);
  }
  const once = vt.prepare('SELECT COUNT(*) AS n FROM siparisler').get().n;
  await page.getByRole('button', { name: 'Sipariş taslağına aktar', exact: true }).focus();
  await page.keyboard.press('Enter');
  const pencere = page.locator('.modal-backdrop').filter({ hasText: 'Otomatik sipariş listesi' });
  await expect(pencere).toBeVisible();
  expect(vt.prepare('SELECT COUNT(*) AS n FROM siparisler').get().n).toBe(once);
  await expect(pencere.locator('.os-adet')).toHaveValue('5');
  await pencere.getByLabel('Sipariş deposu').selectOption(String(ted));
  await pencere.locator('.os-grup').check();
  await pencere.getByRole('button', { name: 'Seçilenleri taslak sipariş yap' }).click();
  await expect(pencere).toHaveCount(0);
  const sip = vt.prepare('SELECT id,sube_id,durum FROM siparisler WHERE tedarikci_id = ?').get(ted);
  expect(sip.sube_id).toBe(1);
  expect(sip.durum).toBe('beklemede');
  expect(vt.prepare('SELECT istenen_adet FROM siparis_kalemleri WHERE siparis_id = ?').get(sip.id).istenen_adet).toBe(5);
  expect(vt.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(urun).stok).toBe(2);
  expect(vt.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(urun).satis_fiyati).toBe(20.03);

  // Mevcut fiyat listesi ekranında sentetik CSV yükle ve uygula.
  await page.goto(eczam.base + '/#etiketler?zam=1');
  await page.locator('#fl-dosya').setInputFiles({ name: 'sentetik-fiyat.csv', mimeType: 'text/csv', buffer: Buffer.from('Barkod;PSF\n9900000012345;22.03\n') });
  await expect(page.locator('#fl-farklar')).toContainText(ad);
  await page.locator('#fl-uygula').click();
  await page.getByRole('button', { name: 'Fiyatları değiştir' }).click();
  await expect.poll(() => vt.prepare('SELECT satis_fiyati FROM ilaclar WHERE id=?').get(urun).satis_fiyati).toBe(22.03);
  await page.getByRole('link', { name: 'Zam günü hazırlığına dön' }).click();
  await page.locator('#zam-tarih').fill(tarih);
  await page.getByRole('button', { name: 'Değişen fiyatları yenile' }).click();
  await expect(page.locator('#zam-degisen')).toContainText(ad);
  await page.getByRole('button', { name: 'Raf etiketlerini bas', exact: true }).click();
  await expect(page.locator('#et-yazdir')).toBeFocused();
  await expect(page.locator('#etiket-sayfa')).toContainText(ad);
  await expect(page.locator('#etiket-sayfa')).toContainText('22');
  expect(hatalar).toEqual([]);
});

test('fiyatı düşen ürün: gün başındaki stok, karekodlar ve Excel 390 px ekranda', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO ilaclar(ad,barkod,satis_fiyati) VALUES ('Sentetik düşen <b>','9900000077001',80)").run().lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok(ilac_id,sube_id,stok) VALUES (?,1,1) ON CONFLICT(ilac_id,sube_id) DO UPDATE SET stok=1').run(id);
  vt.prepare("INSERT INTO stok_hareketleri(ilac_id,sube_id,tip,adet) VALUES (?,1,'cikis',1)").run(id);
  vt.prepare('INSERT INTO fiyat_gecmisi(ilac_id,eski_fiyat,yeni_fiyat) VALUES (?,100,80)').run(id);
  vt.prepare("INSERT INTO karekod_hareketleri(sube_id,tip,ilac_id,gtin,seri_no,skt,tarih) VALUES (1,'giris',?,'09900000077001','SERI77','2027-12-31',datetime('now','-3 days'))").run(id);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#zam-gunu');
  await expect(page.locator('#zam-dusen-tarih')).toHaveValue(yerelGun());
  await page.locator('#zam-dusen-form').getByRole('button', { name: 'Listele' }).click();
  const satir = page.locator('#zam-dusen tbody tr').filter({ hasText: 'Sentetik düşen <b>' });
  await expect(satir.locator('td').nth(3)).toHaveText('2');
  await expect(satir).toContainText('Stokla aynı değil');
  await satir.locator('summary').click();
  await expect(satir).toContainText('SERI77');
  const [indirme] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Karekodlarla Excel indir' }).click()]);
  expect(indirme.suggestedFilename()).toBe('fiyati-dusenler.xlsx');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const sonuc = await new AxeBuilder({ page }).include('#zam-dusen').analyze();
  expect(sonuc.violations).toEqual([]);
});
