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
