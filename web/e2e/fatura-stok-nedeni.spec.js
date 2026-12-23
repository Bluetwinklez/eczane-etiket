// Stoğa girmeyen fatura nedenini satırında ve ayrıntısında söyler; tedarikçi orada seçilir, stok ve borç birlikte yazılır.
const { test, expect, girisYap } = require('./yardimcilar');

const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
// Okunan faturada satırın kataloğa bağlı sayılması için barkodun son hanesi (GTIN) doğru olmalı
const gtin = (ilk12) => ilk12 + ((10 - ([...ilk12].reduce((t, r, i) => t + Number(r) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
function hazirla(db, no, { durum = 'okundu', vkn = '7700000001', ad = 'Adsız Kart Deposu' } = {}) {
  const barkod = gtin(`86900${no.replace(/\D/g, '').padStart(7, '0')}`);
  const urun = ekle(db, "INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 110, 150)", `Neden ${no}`, barkod);
  const id = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', ?, ?, ?, ?, date('now', '-1 day'), 'TRY', 300, 30, ?)`, durum, ad, vkn, no, 330);
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, ?, ?, ?, 3, 'KUTU', 100, 300, 10, 30)`, id, `Neden ${no}`, barkod, urun);
  return { id, urun };
}
const stok = (db, urun) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const borclar = (db, no) => db.prepare('SELECT tutar FROM tedarikci_hareketleri WHERE belge_no = ?').all(no).map((x) => x.tutar);
const yeniKart = async (pencere) => {
  await pencere.getByLabel('Faturadaki bilgilerle yeni tedarikçi aç').check();
  await pencere.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
};

test('liste satırı nedeni yazar; vazgeçince değişmez, tedarikçi seçilince fatura onaylanır, stok ve borç yazılır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const { id, urun } = hazirla(db, 'NDN-1001');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const satir = page.locator(`#fa-liste-kart tr[data-id="${id}"]`);
  await expect(satir).toContainText('Stoğa alınmadı: tedarikçiyi seçin');
  const pencere = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await satir.getByRole('button', { name: 'Tedarikçi seç' }).click();
  await expect(pencere).toContainText('Seçince fatura onaylanır');
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  expect([db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, stok(db, urun), borclar(db, 'NDN-1001')]).toEqual(['okundu', 0, []]);
  await satir.getByRole('button', { name: 'Tedarikçi seç' }).click();
  await yeniKart(pencere);
  await expect(satir).toContainText('Stokta');
  await expect(satir).not.toContainText('Stoğa alınmadı');
  expect([stok(db, urun), borclar(db, 'NDN-1001')]).toEqual([3, [330]]);
});

test('onaylı faturanın ayrıntısı nedeni yazar; kaydedilmemiş değişiklik varken işlem başlamaz', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const { id, urun } = hazirla(db, 'NDN-1002', { durum: 'onaylandi' });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const neden = page.locator('#fa-stok-nedeni');
  await expect(neden).toContainText('Stoğa alınmadı: tedarikçiyi seçin');
  const no = page.locator('#fa-form [name=fatura_no]');
  await no.fill('NDN-1002X');
  await neden.getByRole('button', { name: 'Tedarikçi seç' }).click();
  await expect(page.getByText('Önce yaptığınız değişiklikleri kaydedin.')).toBeVisible();
  await no.fill('NDN-1002');
  await neden.getByRole('button', { name: 'Tedarikçi seç' }).click();
  await yeniKart(page.getByRole('dialog', { name: 'Tedarikçiyi seçin' }));
  await expect(page.getByText('Bu fatura stoğa alındı')).toBeVisible();
  await expect(neden).toHaveCount(0);
  expect([stok(db, urun), borclar(db, 'NDN-1002')]).toEqual([3, [330]]);
});

test('toplu onay sonucunda her fatura için tedarikçi ayrı seçilir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const bir = hazirla(db, 'NDN-1003', { vkn: '7700000003', ad: 'Birinci Depo' });
  const iki = hazirla(db, 'NDN-1004', { vkn: '7700000004', ad: 'İkinci Depo' });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  await page.locator('#fa-sec').click();
  for (const f of [bir, iki]) await page.locator(`[data-toplu="${f.id}"]`).check();
  await page.locator('#fa-secim-stok').check();
  await page.locator('#fa-secim-onayla').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Onayla' }).click();
  const sonuc = page.locator('.fa-secim-sonuc');
  await expect(sonuc.locator('[data-sonuc=bekliyor]')).toHaveCount(2);
  await sonuc.getByRole('button', { name: /Tedarikçi seç: NDN-1003/ }).click();
  await yeniKart(page.getByRole('dialog', { name: 'Tedarikçiyi seçin' }));
  await expect(sonuc.locator('[data-sonuc=stok]')).toContainText('NDN-1003');
  await expect(sonuc.locator('[data-sonuc=bekliyor]')).toContainText('NDN-1004');
  expect([stok(db, bir.urun), borclar(db, 'NDN-1003'), stok(db, iki.urun), borclar(db, 'NDN-1004')]).toEqual([3, [330], 0, []]);
  await sonuc.getByRole('button', { name: /Tedarikçi seç: NDN-1004/ }).click();
  await yeniKart(page.getByRole('dialog', { name: 'Tedarikçiyi seçin' }));
  await expect(sonuc.locator('[data-sonuc=stok]')).toHaveCount(2);
  expect([stok(db, iki.urun), borclar(db, 'NDN-1004')]).toEqual([3, [330]]);
});

test('telefon: satır ve ayrıntı nedeni yazar, tedarikçi ayrıntıda seçilir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const { id, urun } = hazirla(db, 'NDN-1005');
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/fatura-tara`);
  const oge = page.locator('.ft-fatura-oge', { hasText: 'NDN-1005' });
  await expect(oge).toContainText('Stoğa alınmadı: tedarikçiyi seçin');
  await oge.locator(`[data-ft-kalem="${id}"]`).click();
  const not = page.locator('dialog [data-stok-notu]');
  await expect(not).toContainText('Stoğa alınmadı: tedarikçiyi seçin');
  await not.getByRole('button', { name: 'Tedarikçi seç' }).click();
  await page.locator('select[name=kart]').selectOption('yeni');
  await page.locator('dialog form.ft-esle-form button[type=submit]').click();
  await expect(page.getByText('✓ Stoğa alındı')).toBeVisible();
  await expect(not).toHaveCount(0);
  expect([stok(db, urun), borclar(db, 'NDN-1005')]).toEqual([3, [330]]);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
