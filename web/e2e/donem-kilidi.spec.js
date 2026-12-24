// Muhasebe: yonetici "Donem kilidi" penceresinden kilit tarihi koyar; durum satiri gorunur; kaldirilinca kaybolur.
const { test, expect, girisYap, bolumunuAc, menudenTikla } = require('./yardimcilar');

test('muhasebe: donem kilidi konur ve kaldirilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#muhasebe');
  await expect(await bolumunuAc(page.locator('#mh-kilit'))).toBeVisible();
  await expect(page.locator('#mh-kilit-durum')).toHaveText('');
  await menudenTikla(page.locator('#mh-kilit'));
  const tarih = await page.locator('#mh-kilit-form [name=tarih]').getAttribute('max');
  await page.locator('#mh-kilit-form [name=tarih]').fill(tarih);
  await page.locator('#mh-kilit-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Dönem kilitlendi' })).toBeVisible();
  await expect(page.locator('#mh-kilit-durum')).toContainText('dönem kilitli');
  await menudenTikla(page.locator('#mh-kilit'));
  await page.locator('#mh-kilit-kaldir').click();
  await expect(page.locator('.toast', { hasText: 'Dönem kilidi kaldırıldı' })).toBeVisible();
  await expect(page.locator('#mh-kilit-durum')).toHaveText('');
  expect(hatalar).toEqual([]);
});
