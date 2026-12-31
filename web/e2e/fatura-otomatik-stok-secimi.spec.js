// Okunan faturayı kimse bakmadan stoğa ekleme seçimi: ilk açılışta kapalı, seçilince bu bilgisayarda hatırlanır.
// Elle onaydaki "stoğa ekle" kutusu ayrıdır: işaretli başlar, kapatılırsa kapalı kalır.
const { test, expect, girisYap } = require('./yardimcilar');
const { faturaEkle } = require('./birim-yardimci');

test('otomatik stok seçimi kapalı başlar, sayfa yenilenince hatırlanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const kutu = page.locator('#fa-otomatik-stok');
  const menu = page.locator('#fa-ekle > summary');
  await menu.click();
  await expect(kutu).not.toBeChecked();
  await expect(page.getByText('Seçiminiz bu bilgisayarda hatırlanır.')).toBeVisible();
  await kutu.check();
  await page.reload();
  await menu.click();
  await expect(kutu).toBeChecked();
  await kutu.uncheck();
  await page.reload();
  await menu.click();
  await expect(kutu).not.toBeChecked();
});

test('elle onay kutusu işaretli başlar, kapatılınca sonraki faturada da kapalı gelir', async ({ page, eczam }) => {
  const ilk = faturaEkle(eczam.veritabani, 'OSS-3001');
  const ikinci = faturaEkle(eczam.veritabani, 'OSS-3002');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${ilk.id}`);
  const kutu = page.locator('#fa-stok-sec');
  await expect(kutu).toBeChecked();
  await kutu.uncheck();
  await page.goto('about:blank');
  await page.goto(`${eczam.base}/#faturalar?fatura=${ikinci.id}`);
  await expect(kutu).toBeVisible();
  await expect(kutu).not.toBeChecked();
});
