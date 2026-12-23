/* global document, window */
// Alis Faturalari > Ekstre karsilastir: depo ekstresi yuklenir, sistemde olmayan fatura ve ekstrede olmayan fatura gorunur.
const { Buffer } = require('node:buffer');
const { test, expect, girisYap } = require('./yardimcilar');

test('depo ekstresi faturalarla karsilastirilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const ekle = (no, tarih, toplam) => vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Ekstre Ecza Deposu', ?, ?, ?)").run(no, tarih, toplam);
  ekle('EK-1', '2025-06-02', 150);
  ekle('EK-2', '2025-06-04', 80);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('[data-fa-ana="odemeler"]').click();
  await page.locator('[data-fa-sekme="ekstre"]').click();
  await page.locator('#ek-ted').selectOption('Ekstre Ecza Deposu');
  // Turkce basliklar (Açıklama, Borç) ve Turkce sayi bicimi
  const metin = 'Tarih;Belge No;Açıklama;Borç;Alacak\n02.06.2025;EK-1;Satış;150,00;\n05.06.2025;EK-5;Satış;99,90;\n06.06.2025;;Havale;;100,00\n';
  await page.locator('#ek-dosya').setInputFiles({ name: 'ekstre.csv', mimeType: 'text/csv', buffer: Buffer.from(metin, 'utf8') });
  await page.locator('#ek-form button[type=submit]').click();
  const sonuc = page.locator('#ek-sonuc');
  await expect(sonuc).toContainText('1 fatura eşleşti');
  await expect(sonuc).toContainText('1 fatura sistemde yok');
  await expect(sonuc).toContainText('EK-5');
  await expect(sonuc).toContainText('1 fatura ekstrede yok');
  await expect(sonuc).toContainText('EK-2');
  await expect(sonuc).toContainText('1 ödeme');

  // Sistemde olmayan fatura tek tikla elle girise acilir; ust bilgiler ekstreden dolar
  await sonuc.locator('[data-ek-elle]').first().click();
  await expect(page.locator('h3', { hasText: 'EK-5' })).toBeVisible();
  const yeni = vt.prepare("SELECT tedarikci_ad, tarih, toplam, durum FROM faturalar WHERE fatura_no = 'EK-5'").get();
  expect({ ...yeni }).toEqual({ tedarikci_ad: 'Ekstre Ecza Deposu', tarih: '2025-06-05', toplam: 99.9, durum: 'bekliyor' });
  expect(hatalar).toEqual([]);
});

test('ekstre karsilastirma sonucu telefonda kart olur: Elle gir dugmesi ve tutarlar ekranin icinde', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Dar Ekran Deposu', 'DE-1', '2025-06-09', 410)").run();
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('[data-fa-ana="odemeler"]').click();
  await page.locator('[data-fa-sekme="ekstre"]').click();
  await page.locator('#ek-ted').selectOption('Dar Ekran Deposu');
  const metin = 'Tarih;Belge No;Açıklama;Borç;Alacak\n05.06.2025;UZUN-BELGE-NUMARASI-2025-000012777;Satış faturası;999,90;\n09.06.2025;DE-1;Satış faturası;400,00;\n';
  await page.locator('#ek-dosya').setInputFiles({ name: 'ekstre.csv', mimeType: 'text/csv', buffer: Buffer.from(metin, 'utf8') });
  await page.locator('#ek-form button[type=submit]').click();
  const dugme = page.locator('[data-ek-elle]').first();
  await expect(dugme).toBeVisible();
  const kutu = await dugme.boundingBox();
  expect(kutu.x).toBeGreaterThanOrEqual(0);
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(390);
  // Tutar sutunu da gorunur: "Ekstrede" ve "Faturada" degerleri ekran icinde
  const farkli = page.locator('.ek-tablo td[data-et="Ekstrede"]').first();
  await expect(farkli).toBeVisible();
  const f = await farkli.boundingBox();
  expect(f.x + f.width).toBeLessThanOrEqual(390);
});

test('depo ekstresi Excel (.xlsx) dosyasi olarak yuklenir ve karsilastirilir', async ({ page, eczam }) => {
  const { xlsxYaz } = require('../server/xlsxYaz');
  const vt = eczam.veritabani;
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Excel Ecza Deposu', 'XL-1', '2025-06-02', 150)").run();
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('[data-fa-ana="odemeler"]').click();
  await page.locator('[data-fa-sekme="ekstre"]').click();
  await page.locator('#ek-ted').selectOption('Excel Ecza Deposu');
  const xlsx = xlsxYaz([{ ad: 'Ekstre', satirlar: [['Tarih', 'Evrak No', 'Açıklama', 'Borç', 'Alacak'], [45810, 'XL-1', 'Satış', 150, null], [45812, 'XL-7', 'Satış', 70, null]] }]);
  await page.locator('#ek-dosya').setInputFiles({ name: 'ekstre.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(xlsx) });
  await page.locator('#ek-form button[type=submit]').click();
  const sonuc = page.locator('#ek-sonuc');
  await expect(sonuc).toContainText('1 fatura eşleşti');
  await expect(sonuc).toContainText('1 fatura sistemde yok');
  await expect(sonuc).toContainText('XL-7');
});

test('depo karsilastirma sekmesi filtreleri uygular ve Excel dosyasini indirir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const bugun = new Date().toISOString().slice(0, 10);
  const ilac1 = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod) VALUES ('Deneme Urun Kiyas A', '8699900001001')").run().lastInsertRowid);
  const ilac2 = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod) VALUES ('Deneme Urun Tek B', '8699900001002')").run().lastInsertRowid);
  const f1 = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, para_birimi) VALUES (1, 'elle', 'onaylandi', 'Deneme Ucuz Depo', 'DK-1', ?, 100, 'TRY')").run(bugun).lastInsertRowid);
  const f2 = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, para_birimi) VALUES (1, 'elle', 'onaylandi', 'Deneme Pahali Depo', 'DK-2', ?, 200, 'TRY')").run(bugun).lastInsertRowid);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, 1, 'Deneme Urun Kiyas A', ?, 10, 0, 10, 0, 0, 100)").run(f1, ilac1);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, 1, 'Deneme Urun Kiyas A', ?, 10, 0, 15, 0, 0, 150)").run(f2, ilac1);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, 2, 'Deneme Urun Tek B', ?, 5, 0, 10, 0, 0, 50)").run(f2, ilac2);

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('[data-fa-ana="urunler"]').click();
  await page.locator('[data-fa-sekme="depo"]').click();

  await expect(page.locator('#fa-govde')).toContainText('Deneme Urun Kiyas A');
  await expect(page.locator('#fa-govde')).toContainText('Deneme Urun Tek B');
  await expect(page.locator('#fa-govde')).toContainText('Deneme Ucuz Depo');
  await expect(page.locator('#fa-govde')).toContainText('En ucuz');

  // Yalnizca coklu depo filtresi tek depolu urunu gizler
  await page.locator('#dk-coklu').check();
  await expect(page.locator('#fa-govde')).toContainText('Deneme Urun Kiyas A');
  await expect(page.locator('#fa-govde')).not.toContainText('Deneme Urun Tek B');

  const arama = page.getByRole('searchbox', { name: 'Ürün ara' });
  await arama.fill('  kiyas ');
  await arama.press('Home');
  await arama.press('ArrowRight');
  const oncekiArama = await arama.elementHandle();
  const aramaYaniti = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q')?.trim() === 'kiyas');
  await arama.press('Enter');
  await aramaYaniti;
  await expect.poll(() => oncekiArama.evaluate((el) => el.isConnected)).toBe(false);
  await expect(arama).toHaveValue('  kiyas ');
  await expect(arama).toBeFocused();
  await expect.poll(() => arama.evaluate((el) => el.selectionStart)).toBe(1);
  await expect(page.locator('#fa-govde')).toContainText('Deneme Urun Kiyas A');

  // Excel indirme dugmesi gecerli xlsx dosyasi indirir
  const [indirme] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#dk-excel').click()
  ]);
  expect(indirme.suggestedFilename()).toBe('depo-karsilastirma.xlsx');
  const dosya = await indirme.path();
  expect(dosya).toBeTruthy();
  const icerik = require('node:fs').readFileSync(dosya);
  const urunler = require('../server/xlsxOku').xlsxOku(icerik).find((s) => s.ad === 'Ürün-Depo').satirlar;
  expect(urunler.slice(1).map((s) => s[0])).toEqual(['Deneme Urun Kiyas A', 'Deneme Urun Kiyas A']);

  await page.getByLabel('Depo', { exact: true }).selectOption('Deneme Ucuz Depo');
  await page.locator('#dk-bit').fill('2000-01-01');
  await expect(page.locator('#fa-govde')).not.toContainText('Deneme Urun Kiyas A');
  await expect(page.getByLabel('Depo', { exact: true })).toHaveValue('Deneme Ucuz Depo');
  expect(hatalar).toEqual([]);
});

test('ekstre 6.000/6.030 farkinda uyusmazlik takibi, gonderimsiz mesaj taslagi ve dar ekranda tasma olmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const ad = 'Deneme Takip Deposu';
  const tedId = Number(vt.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, '2223334445').lastInsertRowid);
  vt.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi) VALUES (?, 1, 'fatura', 6000, 'F-6000', '2026-10-10')").run(tedId);
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu) VALUES (1, 'elle', 'onaylandi', ?, '2223334445', 'F-6000', '2026-10-10', 6000, 'TRY', 'alis', 'alis')").run(ad);

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('[data-fa-ana="odemeler"]').click();
  await page.locator('[data-fa-sekme="ekstre"]').click();
  await page.locator('#ek-ted').selectOption(ad);
  const metin = 'Tarih;Belge No;Açıklama;Borç;Alacak\n10.10.2026;F-6000;Satış Faturası;6.030,00;\n';
  await page.locator('#ek-dosya').setInputFiles({ name: 'ekstre-6030.csv', mimeType: 'text/csv', buffer: Buffer.from(metin, 'utf8') });
  await page.locator('#ek-form button[type=submit]').click();

  const sonuc = page.locator('#ek-sonuc');
  await expect(sonuc).toContainText('Depo ekstresinde 30 TL fazla borç görünüyor.');
  await expect(sonuc).toContainText('Satır 2');

  const takipBtn = sonuc.locator('[data-ek-takip]').first();
  await expect(takipBtn).toBeVisible();
  const kutu = await takipBtn.boundingBox();
  expect(kutu.x).toBeGreaterThanOrEqual(0);
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(390);

  await takipBtn.click();
  await page.locator('#ek-t-durum').selectOption('depoya_bildirilecek');
  await page.locator('#ek-t-not').fill('Depo mutabakat birimine bildirilecek');
  await page.locator('#ek-takip-form button[type=submit]').click();

  const takipKart = page.locator('#ek-takip-kart');
  await expect(takipKart).toContainText('Depoya bildirilecek');
  await expect(takipKart).toContainText('Depo mutabakat birimine bildirilecek');

  await takipKart.locator('[data-ek-taslak-kayit]').first().click();
  const taslakMetin = page.locator('#ek-mesaj-metin');
  await expect(taslakMetin).toBeVisible();
  await expect(taslakMetin).toHaveValue(/6\.000,00 TL/);
  await expect(taslakMetin).toHaveValue(/6\.030,00 TL/);
  await expect(taslakMetin).toHaveValue(/Depo ekstresinde 30 TL fazla borç görünüyor\./);
  await page.locator('.modal [data-kapat]').click();

  // Cari borç ekstre incelemesiyle değişmez
  const borc = vt.prepare("SELECT SUM(CASE WHEN tip='fatura' THEN tutar ELSE -tutar END) AS b FROM tedarikci_hareketleri WHERE tedarikci_id = ?").get(tedId).b;
  expect(borc).toBe(6000);
  expect(hatalar).toEqual([]);
});

test('genel gider faturasi tekil gider baglantisi kurar ve giderler ekraninda dar ekranda gorunur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const bugun = new Date().toISOString().slice(0, 10);
  const fatId = Number(
    vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu, notlar) VALUES (1, 'elle', 'onaylandi', 'Deneme Kira Ltd.', '9876543210', 'KIRA-26', ?, 25000, 'TRY', 'alis', 'genel_gider', 'İşyeri kirası')")
      .run(bugun).lastInsertRowid
  );

  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${eczam.base}/#faturalar?fatura=${fatId}`);

  const giderKart = page.locator('#fa-gider-baglanti');
  await expect(giderKart).toBeVisible();
  await expect(giderKart.locator('#fa-gb-kat')).toHaveValue('kira');
  await giderKart.locator('#fa-gb-btn').click();
  await expect(giderKart).toContainText('İşletme giderine bağlı');
  await expect(giderKart.locator('#fa-gb-btn')).toHaveCount(0);

  await page.goto(eczam.base + '/#giderler');
  await expect(page.locator('#gider-tbody')).toContainText('Kira');
  await expect(page.locator('#gider-tbody')).toContainText('Sabit');
  await expect(page.locator('#gider-tbody')).toContainText(`Fatura #${fatId}`);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(tasma).toBeLessThanOrEqual(2);
  expect(hatalar).toEqual([]);
});
