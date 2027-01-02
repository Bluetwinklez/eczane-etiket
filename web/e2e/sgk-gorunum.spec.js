// SGK donem sayfalari: ay secici butun satiri kaplamaz (240 px), durum rozeti var olan bir rozet rengini kullanir.
const { test, expect, girisYap } = require('./yardimcilar');

for (const [sayfa, secici] of [['sgk-donem', '#sgk-ay'], ['sgk-mali', '#sgk-mali-ay']]) {
  test(`${sayfa}: ay secici dar`, async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(eczam.base + '/#' + sayfa);
    const kutu = page.locator(secici);
    await expect(kutu).toBeVisible();
    const genislik = (await kutu.boundingBox()).width;
    expect(genislik).toBeLessThanOrEqual(240);
  });
}

test('sgk-donem: durum rozeti tanimli bir renk sinifi kullanir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sgk-donem');
  const rozet = page.locator('#sgk-durum-alani .badge').first();
  await expect(rozet).toBeVisible();
  const sinif = await rozet.getAttribute('class');
  expect(sinif).toMatch(/\b(ok|warn|danger|muted)\b/);
  expect(sinif).not.toMatch(/\binfo\b/);
});
