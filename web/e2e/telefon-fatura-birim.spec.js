// Telefonda birim yazmayan fatura: onayda bir kez sorulur, bekleyen fatura tek dokunuşla stoğa girer.
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

async function ac(page, eczam, f, no) {
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-satir', { hasText: no }).locator(`[data-ft-kalem="${f.id}"]`).click();
}

test('onayda bir kez sorar: vazgeçince değişmez, "Evet" onaylayıp stoğa alır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'BRT-3001');
  await ac(page, eczam, f, 'BRT-3001');
  const onayla = page.locator('dialog .ft-kalem-onayla');
  await page.locator('dialog .ft-stok-sec').check();
  await onayla.click();
  const soru = page.getByText('Faturada birim yazmıyor. Miktarlar kutu mu?');
  await expect(soru).toBeVisible();
  for (const ad of ['Evet, hepsi kutu', 'Hayır, kendim yazacağım']) {
    expect((await page.getByRole('button', { name: ad }).boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Escape');
  await expect(soru).toHaveCount(0);
  expect(durumu(db, f)).toEqual({ durum: 'okundu', birim: null, stok: 0 });
  await onayla.click();
  await page.getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(page.getByText('✓ Stoğa alındı')).toBeVisible();
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});

test('"Hayır" bekletir; ayrıntıdaki düğme tek dokunuşla stoğa alır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const f = faturaEkle(db, 'BRT-3002');
  await ac(page, eczam, f, 'BRT-3002');
  await page.locator('dialog .ft-stok-sec').check();
  await page.locator('dialog .ft-kalem-onayla').click();
  await page.getByRole('button', { name: 'Hayır, kendim yazacağım' }).click();
  const not = page.locator('dialog [data-stok-notu]');
  await expect(not).toContainText('1. satırın birimi boş');
  await expect.poll(() => durumu(db, f)).toEqual({ durum: 'onaylandi', birim: null, stok: 0 });
  await not.getByRole('button', { name: 'Evet, hepsi kutu' }).click();
  await expect(page.getByText('✓ Stoğa alındı')).toBeVisible();
  await expect(not).toHaveCount(0);
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('elle onaydaki stok kutusu işaretli başlar, kaldırılınca sonraki faturada da kaldırılmış gelir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ilk = faturaEkle(db, 'BRT-3101');
  const ikinci = faturaEkle(db, 'BRT-3102');
  await ac(page, eczam, ilk, 'BRT-3101');
  const kutu = page.locator('dialog .ft-stok-sec');
  await expect(kutu).toBeChecked();
  await kutu.uncheck();
  await page.reload();
  await page.locator('.fl-satir', { hasText: 'BRT-3102' }).locator(`[data-ft-kalem="${ikinci.id}"]`).click();
  await expect(kutu).toBeVisible();
  await expect(kutu).not.toBeChecked();
});
