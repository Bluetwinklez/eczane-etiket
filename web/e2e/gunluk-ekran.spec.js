// Gider "Kasadan ödendi", stok ekranındaki düğme adları ve kapanış gününün yazımı (masaüstü).
const { test, expect, girisYap } = require('./yardimcilar');

test.beforeEach(async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
});

test('gider "Kasadan ödendi" işaretiyle kasaya bir çıkış yazar; kutu baştan boştur', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/#giderler?yeni=1');
  const form = page.locator('#gider-form');
  const kutu = form.getByRole('checkbox', { name: 'Kasadan ödendi' });
  await expect(kutu).not.toBeChecked();
  await form.locator('#gider-tarih').fill('2020-01-02');
  await expect(kutu).toBeDisabled();
  await form.locator('#gider-tarih').fill(await page.evaluate('UI.bugun()'));
  await form.locator('#gider-ana-kat').selectOption('diger');
  await form.locator('#gider-tutar').fill('25,50');
  await form.locator('#gider-aciklama').fill('Kargo ödemesi');
  await kutu.check();
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.locator('#gider-tbody tr', { hasText: 'Kargo ödemesi' })).toContainText('Kasadan ödendi');
  expect(eczam.veritabani.prepare('SELECT tip, tutar FROM kasa_hareketleri WHERE gider_id IS NOT NULL').all().map((h) => ({ ...h })))
    .toEqual([{ tip: 'cikis', tutar: 25.5 }]);
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-gun')).toHaveText(/^Kapatılacak kasa: \d\d\.\d\d\.\d{4}$/);
});

test('stok ekranındaki menüler açtıkları şeyin adını taşır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(eczam.base + '/#ilaclar');
  await expect(page.locator('#stok-diger > summary')).toHaveText('Liste işlemleri');
  await expect(page.locator('#sayfa-diger > summary')).toHaveText('Sayfa işlemleri');
  await expect(page.locator('#ilac-tbody .satir-menu > summary').first()).toHaveText('Ürün işlemleri ▾');
  await expect(page.locator('#nav-diger > summary')).not.toHaveText(/^Diğer▾$/);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
});
