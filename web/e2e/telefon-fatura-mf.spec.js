// Fotoğrafta okunamayan mal fazlası (MF) ekranda "?" ile görünür; onay ayrıca işaret ister, Mal Kabul satırında uyarı kalır.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

const mfsizYap = (db, f, no) => db.prepare("UPDATE faturalar SET kaynak = 'foto', durum = 'kontrol', uyarilar = ? WHERE id = ?")
  .run(JSON.stringify([`1. satır (Birim ${no}): mal fazlası kesin okunamadı; boş bırakıldı, belgeye bakıp elle girin.`]), f.id);
const kutuYap = (db, f) => db.prepare("UPDATE fatura_kalemleri SET birim = 'KUTU' WHERE fatura_id = ?").run(f.id);

// Pencere belirirken yarı saydamdır; kontrast oturmuş ekranda ölçülür
test.use({ reducedMotion: 'reduce' });

test('telefon: okunamayan MF kartta yazar; "Faturayı onayla" işaret istemeden stoğa almaz', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'MFT-5201');
  mfsizYap(db, f, 'MFT-5201');
  kutuYap(db, f);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-satir', { hasText: 'MFT-5201' }).locator(`[data-ft-kalem="${f.id}"]`).click();
  const kart = page.locator('dialog [data-mf-belirsiz]');
  await expect(kart).toContainText('Mal fazlası');
  await expect(kart).toContainText('? (okunamadı)');
  await page.locator('dialog .ft-kalem-onayla').click();
  const madde = page.locator('dialog [data-mobil-kontrol="mf"]');
  await expect(madde).toBeVisible();
  await expect(madde).not.toBeChecked();
  const onay = page.locator('dialog .ft-kalem-kontrol-onay');
  await expect(onay).toBeDisabled();
  expect(durumu(db, f)).toMatchObject({ durum: 'kontrol', stok: 0 });
  const axe = await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  for (const kutu of await page.locator('dialog [data-mobil-kontrol]').all()) await kutu.check();
  await onay.click();
  await expect.poll(() => durumu(db, f).durum).toBe('onaylandi');
  await expect(page.locator('dialog [data-mf-belirsiz]')).toHaveCount(0);
});
