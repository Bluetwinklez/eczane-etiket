const { Buffer } = require('node:buffer');
const { test, expect, girisYap } = require('./yardimcilar');

test('iPhone görünümünde hızlı satış yapılabilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Parol 500');
  await page.locator('#hs-ara button[data-id]').filter({ hasText: /Parol 500mg/ }).click();
  await expect(page.locator('#hs-sepet')).toContainText('Parol 500mg');
  await page.locator('#hs-tamamla').click();
  await expect(page.getByText('Satış tamamlandı', { exact: false })).toBeVisible();
});

test('iPhone görünümünde fatura fotoğrafı sunucuya gönderilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const resim = globalThis.document.createElement('canvas');
    resim.width = 160;
    resim.height = 90;
    const ctx = resim.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#000';
    ctx.fillText('Test Faturasi', 10, 36);
    return resim.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(eczam.veritabani.prepare("SELECT kaynak FROM faturalar WHERE fatura_no = 'E2E-DEMO'").get().kaynak).toBe('foto');
});
