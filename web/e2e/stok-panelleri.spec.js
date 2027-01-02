const { test, expect, girisYap } = require('./yardimcilar');

for (const [sayfa, panel, alan] of [
  ['stok', 'stok-panel', 'stok-karekod'],
  ['sayim', 'sayim-panel', 'sayim-aciklama'],
  ['kalite', 'sic-panel', 'sic-notlar']
]) {
  test(`${sayfa} giriş paneli kapanıp açılınca taslak korunur`, async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(`${eczam.base}/#${sayfa}`);
    const ac = page.locator(`[data-form-ac="${panel}"]`);
    const girdi = page.locator(`#${alan}`);
    await expect(ac).toBeVisible();
    await expect(girdi).toBeHidden();
    if (sayfa === 'kalite') {
      await expect(page.locator('#sensor-form')).toBeHidden();
      await page.locator('details').filter({ has: page.locator('#sensorler') }).locator('summary').click();
      await expect(page.locator('#sensor-form')).toBeVisible();
    }
    await ac.click();
    if (sayfa === 'stok') await expect(girdi).toBeFocused();
    await girdi.fill('Sentetik taslak');
    await page.keyboard.press('Escape');
    await expect(girdi).toBeHidden();
    await ac.click();
    await expect(girdi).toHaveValue('Sentetik taslak');
  });
}

test('Stok analizinde beş ana gösterge ve açılır ayrıntılar vardır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#stok-analizi');
  const kartlar = page.locator('#sa-kartlar');
  await expect(kartlar.locator(':scope > .stat-row > .stat-tile')).toHaveCount(5);
  await expect(kartlar.locator('[data-suz="gecen_yil_yuksek"]')).toBeHidden();
  await kartlar.locator('summary').click();
  await expect(kartlar.locator('[data-suz="gecen_yil_yuksek"]')).toBeVisible();
});
