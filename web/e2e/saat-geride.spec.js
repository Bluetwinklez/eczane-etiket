const { test, expect, girisYap } = require('./yardimcilar');

test('bilgisayar tarihi geride görününce satış ve kasa kapanışı ekranı uyarır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#barkod-input, #pos-tamamla').first()).toBeVisible();
  await expect(page.locator('#pos-saat-uyari')).toBeHidden();

  eczam.veritabani.prepare("INSERT INTO satislar (sube_id, tarih) VALUES (1, datetime('now', '+30 days'))").run();
  await page.reload();
  await expect(page.locator('#pos-saat-uyari')).toContainText('Bilgisayarın tarihi geride görünüyor');
  await expect(page.locator('#pos-tamamla')).toBeVisible();
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-saat-uyari')).toContainText('Bilgisayarın tarihi geride görünüyor');
  await expect(page.locator('#zr-nakit-sayilan')).toBeEditable();
});
