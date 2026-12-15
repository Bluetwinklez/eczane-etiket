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
