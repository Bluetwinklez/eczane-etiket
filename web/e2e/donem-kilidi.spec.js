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

test('muhasebe: gecen ayin tek sayfalik ozeti PDF olarak iner', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#muhasebe');
  await expect(await bolumunuAc(page.locator('#mh-ozet-pdf'))).toBeVisible();
  await expect(page.locator('#mh-ozet-pdf')).toHaveAttribute('href', /tur=ozet&ay=\d{4}-\d{2}/);
  const [indirme] = await Promise.all([page.waitForEvent('download'), menudenTikla(page.locator('#mh-ozet-pdf'))]);
  expect(indirme.suggestedFilename()).toMatch(/^eczam-aylik-ozet-\d{4}-\d{2}\.pdf$/);
  expect(hatalar).toEqual([]);
});
