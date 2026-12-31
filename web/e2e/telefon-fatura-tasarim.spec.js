/* global document, innerWidth -- page.evaluate tarayıcıda çalışır */
// iPhone 13: uzun faturada sütun başlığı, onayı bekleten konu, geri alınmış mal kabul ve hızlı satış düğmesindeki ödeme türü. Veriler sentetik.
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });
const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const tasma = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

function uzunFatura(db) {
  const id = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', 'okundu', 'Ekran Deposu', '7700000001', 'TSR-TEL', '2026-12-01', 'TRY', 1000, 100, 1100)`);
  for (let i = 1; i <= 50; i++) ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, 2, ?, 10, 20, 10, 2)`, id, i, `SENTETİK ${i}`, i === 1 ? 'KOLİ' : 'KUTU');
  return id;
}

test('uzun fatura: son satırda sütun başlığı görünür, onayı bekleten konu çubukta yazar', async ({ page, eczam }) => {
  const id = uzunFatura(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-onay-bekleyen')).toContainText(/Onay için \d+ konu kaldı/);
  const ad = page.locator('#fa-kalemler tbody tr').nth(47).locator('[data-a=urun_adi]');
  await ad.scrollIntoViewIfNeeded();
  await ad.tap();
  expect(await ad.evaluate((el) => {
    const th = document.querySelector('#fa-kalemler thead th');
    const [b, h] = [th.getBoundingClientRect(), el.getBoundingClientRect()];
    return [th.contains(document.elementFromPoint(b.left + 20, b.top + b.height / 2)), h.top >= b.bottom - 1];
  })).toEqual([true, true]);
  expect(await tasma(page)).toBeLessThanOrEqual(1);
});

test('telefon uygulaması: koli satırında birim yazar, kutu satırında yazı eklenmez', async ({ page, eczam }) => {
  const id = uzunFatura(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${id}"]`).tap();
  const kart = page.locator('.ft-kalem-kart');
  await expect(kart).toHaveCount(50);
  await expect(kart.nth(0).locator('dd').first()).toHaveText('2 KOLİ');
  await expect(kart.nth(1).locator('dd').first()).toHaveText('2');
});

test('geri alınmış mal kabul ve hızlı satış düğmesi telefonda okunur', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ilac = ekle(db, "INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES ('ODEME DENEME', 5, 50)");
  ekle(db, 'INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20)', ilac);
  ekle(db, "INSERT INTO mal_kabulleri (sube_id, fatura_no, toplam_tutar, kullanici_id, geri_alma_tarihi, geri_alma_nedeni) VALUES (1, 'TSR-GERI', 622, 1, '2026-12-30 09:15:00', 'Yanlış fatura')");
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#mal-kabul');
  const rozet = page.locator('.mk-geri .badge');
  await rozet.scrollIntoViewIfNeeded();
  await expect(rozet).toHaveText('Geri alındı');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  await page.keyboard.press('F9');
  await page.locator('#hs-ara').fill('ODEME DENEME');
  await page.locator('#hs-sonuc .hs-oneri').first().tap();
  await page.locator('[data-odeme="kredi_karti"]').tap();
  await expect(page.locator('#hs-tamamla')).toHaveText('Tamamla · Kart · 50,00 TL');
  await expect(page.locator('#hs-tamamla')).toBeInViewport({ ratio: 1 });
});
