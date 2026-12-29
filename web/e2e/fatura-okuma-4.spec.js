// Koli/paket/karton sorusunun başlığı, hatırlanan adedin satırda yazması ve kilitli dönemde telefondan onay.
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

const birimYaz = (db, f, birim) => db.prepare('UPDATE fatura_kalemleri SET birim = ? WHERE fatura_id = ?').run(birim, f.id);
const hatirlat = (db, f, tur, adet) => db.prepare(`INSERT INTO urun_koli_carpanlari (sube_id, tedarikci_anahtar, ilac_id, birim, kutu_adedi)
  VALUES (1, ?, ?, ?, ?)`).run(require('../server/faturaEslesme').tedarikciAnahtari({ tedarikci_vkn: '7700000102' }), f.urun, tur, adet);
async function telefondaAc(page, eczam, f, no) {
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-satir', { hasText: no }).locator(`[data-ft-kalem="${f.id}"]`).click();
}

for (const [birim, ad, no] of [['PAKET', 'paket', 'OKU-4101'], ['KARTON', 'karton', 'OKU-4102'], ['KOLİ', 'koli', 'OKU-4103']]) {
  test(`telefon: ${birim} satırında pencere başlığı ve soru birimin adını taşır`, async ({ page, eczam }) => {
    const f = faturaEkle(eczam.veritabani, no, 'onaylandi');
    birimYaz(eczam.veritabani, f, birim);
    await girisYap(page.request, eczam);
    await telefondaAc(page, eczam, f, no);
    await page.locator('dialog .ft-kalem-stoga-al').click();
    const buyuk = ad[0].toUpperCase() + ad.slice(1);
    await expect(page.getByRole('heading', { name: `${buyuk} içinde kaç kutu?` })).toBeVisible();
    await expect(page.getByLabel(`Birim ${no}: 1 ${ad} = kaç kutu?`)).toBeVisible();
  });
}

test('telefon: hatırlanan koli adedi fatura satırında yazar, yazılmamış adet not çıkarmaz', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const bilinen = faturaEkle(db, 'OKU-4201');
  const bilinmeyen = faturaEkle(db, 'OKU-4202');
  for (const f of [bilinen, bilinmeyen]) birimYaz(db, f, 'KOLİ');
  hatirlat(db, bilinen, 'koli', 12);
  await girisYap(page.request, eczam);
  await telefondaAc(page, eczam, bilinen, 'OKU-4201');
  await expect(page.locator('dialog [data-koli-notu]')).toHaveText('1 koli = 12 kutu, önceki kayıttan');
  await page.reload();
  await telefondaAc(page, eczam, bilinmeyen, 'OKU-4202');
  await expect(page.locator('dialog .ft-kalem-onayla')).toBeVisible();
  await expect(page.locator('dialog [data-koli-notu]')).toHaveCount(0);
});

test('PC: hatırlanan koli adedi fatura satırında ve mal kabul önizlemesinde yazar; sayı değişince not kalkar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'OKU-4301', 'onaylandi');
  birimYaz(db, f, 'KOLİ');
  hatirlat(db, f, 'koli', 12);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  await expect(page.locator('[data-koli-notu]').first()).toHaveText('1 koli = 12 kutu, önceki kayıttan');
  await page.goto(`${eczam.base}/#mal-kabul?psf=${f.id}`);
  const alan = page.locator('[data-ef-koli="0"]');
  await expect(alan).toHaveValue('12');
  const not = page.locator('.mk-koli [data-koli-notu]');
  await expect(not).toHaveText('1 koli = 12 kutu, önceki kayıttan');
  await alan.fill('10');
  await expect(not).toHaveCount(0);
});

test('telefon: kilitli dönemdeki faturada "Faturayı onayla" kapalıdır ve nedeni yazar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const alis = faturaEkle(db, 'OKU-4401');
  const iade = faturaEkle(db, 'OKU-4402');
  const acik = faturaEkle(db, 'OKU-4403');
  db.prepare("UPDATE faturalar SET tarih = '2026-10-15' WHERE id IN (?, ?)").run(alis.id, iade.id);
  db.prepare("UPDATE faturalar SET belge_tipi = 'iade', belge_turu = 'iade' WHERE id = ?").run(iade.id);
  db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('donem_kilidi', '2026-10-31') ON CONFLICT (anahtar) DO UPDATE SET deger = excluded.deger").run();
  await girisYap(page.request, eczam);
  for (const [f, no] of [[alis, 'OKU-4401'], [iade, 'OKU-4402']]) {
    await telefondaAc(page, eczam, f, no);
    await expect(page.locator('dialog .ft-kalem-onayla')).toBeDisabled();
    await expect(page.locator('dialog [data-stok-notu]')).toContainText('önem kilitli (31.10.2026)');
    await page.reload();
  }
  await telefondaAc(page, eczam, acik, 'OKU-4403');
  await expect(page.locator('dialog .ft-kalem-onayla')).toBeEnabled();
  expect(durumu(db, alis).durum).toBe('okundu');
});
