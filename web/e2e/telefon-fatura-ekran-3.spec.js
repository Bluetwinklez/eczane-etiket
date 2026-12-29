// Telefon: kilitli dönem nedeni, okunamayan tarih ve koli satırında kutu adedinin sorulması.
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

async function ac(page, eczam, f, no) {
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-satir', { hasText: no }).locator(`[data-ft-kalem="${f.id}"]`).click();
}

test('kilitli dönemdeki fatura listede ve ayrıntıda nedenini söyler, Stoğa al kapalıdır; tarihsiz fatura belli olur', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const kilitli = faturaEkle(db, 'EKR-3101', 'onaylandi');
  db.prepare("UPDATE faturalar SET tarih = '2026-10-15' WHERE id = ?").run(kilitli.id);
  const tarihsiz = faturaEkle(db, 'EKR-3102', 'kontrol');
  db.prepare('UPDATE faturalar SET tarih = NULL WHERE id = ?').run(tarihsiz.id);
  db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('donem_kilidi', '2026-10-31') ON CONFLICT (anahtar) DO UPDATE SET deger = excluded.deger").run();
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await expect(page.locator('.fl-satir', { hasText: 'EKR-3101' })).toContainText('Stoğa alınmadı: dönem kilitli (31.10.2026)');
  await expect(page.locator('.fl-satir', { hasText: 'EKR-3102' })).toContainText('tarih okunamadı');
  await ac(page, eczam, kilitli, 'EKR-3101');
  await expect(page.locator('dialog [data-stok-notu]')).toContainText('dönem kilitli (31.10.2026): bu fatura işlenemez');
  await expect(page.locator('dialog .ft-kalem-stoga-al')).toBeDisabled();
});

test('koli satırında "hepsi kutu" sorulmaz; Stoğa al kutu adedini sorar ve çarparak stoğa alır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'EKR-3103', 'onaylandi');
  db.prepare("UPDATE fatura_kalemleri SET birim = 'KOLİ' WHERE fatura_id = ?").run(f.id);
  await girisYap(page.request, eczam);
  await ac(page, eczam, f, 'EKR-3103');
  await expect(page.locator('dialog [data-stok-notu]')).toContainText('KOLİ');
  await expect(page.getByRole('button', { name: 'Evet, hepsi kutu' })).toHaveCount(0);
  await page.locator('dialog .ft-kalem-stoga-al').click();
  const adet = page.getByLabel('Birim EKR-3103: 1 koli = kaç kutu?');
  await expect(adet).toBeVisible();
  expect(durumu(db, f).stok).toBe(0);
  await adet.fill('12');
  await page.getByRole('button', { name: 'Kaydet ve stoğa al' }).click();
  await expect(page.getByText('✓ Stoğa alındı')).toBeVisible();
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KOLİ', stok: 36 });
});
