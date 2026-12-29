// Fotoğrafta okunamayan mal fazlası (MF) ekranda "?" ile görünür; onay ayrıca işaret ister, Mal Kabul satırında uyarı kalır.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

// Kart belirirken yarı saydamdır; kontrast oturmuş ekranda ölçülür
test.use({ reducedMotion: 'reduce' });

const mfsizYap = (db, f, no) => db.prepare("UPDATE faturalar SET kaynak = 'foto', durum = 'kontrol', uyarilar = ? WHERE id = ?")
  .run(JSON.stringify([`1. satır (Birim ${no}): mal fazlası kesin okunamadı; boş bırakıldı, belgeye bakıp elle girin.`]), f.id);
const kutuYap = (db, f) => db.prepare("UPDATE fatura_kalemleri SET birim = 'KUTU' WHERE fatura_id = ?").run(f.id);

test('PC: okunamayan MF "?" ile görünür, işaretsiz onaylanmaz; Mal Kabul önizlemesi ve formu uyarır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'MFO-5101');
  mfsizYap(db, f, 'MFO-5101');
  kutuYap(db, f);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  const mf = page.locator('#fa-kalemler tbody tr').first().locator('[data-a=mf]');
  await expect(mf).toHaveAttribute('placeholder', '?');
  await expect(mf).toHaveAccessibleName(/belgede okunamadı/);
  await expect(page.locator('#fa-kalemler tbody tr').first()).toContainText('MF?');
  await expect(page.locator('#fa-onayla')).toBeDisabled();
  const madde = page.locator('#fa-kontrol [data-kontrol="mf"]');
  await expect(madde).not.toBeChecked();
  const axe = await new AxeBuilder({ page }).include('#fa-kalemler').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await madde.check();
  await page.locator('#fa-stok-sec').uncheck();
  const yanit = page.waitForResponse((x) => x.url().endsWith(`/api/faturalar/${f.id}`) && x.request().method() === 'PUT');
  await page.locator('#fa-onayla').click();
  expect((await yanit).status()).toBe(200);
  expect(durumu(db, f)).toMatchObject({ durum: 'onaylandi', stok: 0 });

  await page.goto(`${eczam.base}/#mal-kabul?psf=${f.id}`);
  await expect(page.locator('[data-ef-mf="0"]')).toContainText('? MF okunamadı');
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-satirlar .mk-mf-uyari')).toContainText('Bedelsiz kutu geldiyse önce faturaya yazın.');
  await expect(page.locator('#mk-satirlar [data-alan="mf"]')).toHaveAccessibleDescription(/MF okunamadı/);
});

test('PC: MF yazılıp kaydedilince soru ve madde kapanır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'MFO-5102');
  mfsizYap(db, f, 'MFO-5102');
  kutuYap(db, f);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  const mf = page.locator('#fa-kalemler tbody tr').first().locator('[data-a=mf]');
  // MF'ye dokunmadan kaydetmek soruyu kapatmaz
  await page.locator('#fa-kalemler tbody tr').first().locator('[data-a=parti_no], [data-a=urun_adi]').first().fill('Birim Yeni Ad');
  const kaydet = async () => {
    const yanit = page.waitForResponse((x) => x.url().endsWith(`/api/faturalar/${f.id}`) && x.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
    expect((await yanit).status()).toBe(200);
  };
  await kaydet();
  await expect(mf).toHaveAttribute('placeholder', '?');
  await expect(page.locator('#fa-kontrol [data-kontrol="mf"]')).toBeEnabled();
  await mf.fill('1');
  await kaydet();
  await expect(mf).not.toHaveAttribute('placeholder', '?');
  await expect(page.locator('#fa-kontrol [data-kontrol="mf"]:not(:disabled)')).toHaveCount(0);
});
