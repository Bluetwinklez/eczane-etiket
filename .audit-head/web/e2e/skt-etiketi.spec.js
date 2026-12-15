// Raf Etiketleri: "SKT (miad) etiketi" secilince ay/yil ve parti no girilir, secili urunler icin SKT etiketi cizilir.
const { test, expect, girisYap } = require('./yardimcilar');

test('raf etiketleri: SKT etiketi ay/yil ve parti noyla basilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#etiketler');
  await expect(page.locator('#et-tbody .et-sec').first()).toBeVisible();
  await expect(page.locator('#et-skt')).toBeHidden();
  await page.locator('#et-tbody .et-sec').first().check();
  await expect(page.locator('#etiket-sayfa .raf-etiket')).toHaveCount(1);
  await expect(page.locator('#etiket-sayfa .raf-etiket')).toContainText('TL');

  await page.locator('#et-tur').selectOption('skt');
  await expect(page.locator('#et-skt')).toBeVisible();
  await expect(page.locator('#etiket-sayfa .skt-etiket')).toContainText('__/____');
  await page.locator('#et-skt').fill('2027-03');
  await page.locator('#et-parti').fill('P12345');
  const etiket = page.locator('#etiket-sayfa .skt-etiket');
  await expect(etiket).toContainText('03/2027');
  await expect(etiket).toContainText('Parti: P12345');
  await expect(etiket).not.toContainText('TL');
  expect(hatalar).toEqual([]);
});
