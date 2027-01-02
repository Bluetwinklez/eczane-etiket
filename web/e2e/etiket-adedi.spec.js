const { test, expect, girisYap } = require('./yardimcilar');

test('etiket adedi sınıra çekilince kutuda da görünür; seçim varken açılmayan bağlantı nedenini söyler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#etiketler');
  await expect(page.locator('#fl-kart > summary')).toBeVisible();
  await expect(page.locator('#fl-otomatik')).toBeHidden();
  await page.locator('#fl-kart > summary').click();
  await expect(page.locator('#fl-otomatik')).toBeVisible();
  await page.locator('#fl-kart > summary').click();
  const adet = page.locator('.et-adet').first();
  await page.locator('.et-sec').first().check();
  for (const [yazilan, beklenen] of [['150', '99'], ['0', '1'], ['', '1'], ['-3', '1'], ['7', '7']]) {
    await adet.fill(yazilan);
    await adet.press('Tab');
    await expect(adet).toHaveValue(beklenen);
  }
  await page.locator('#et-akilli-raf a').click();
  await expect(page.getByText('bağlantı açılmadı')).toBeVisible();
  await expect(page.locator('.et-sec').first()).toBeChecked();
});
